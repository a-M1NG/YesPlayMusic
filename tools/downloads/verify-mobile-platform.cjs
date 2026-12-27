// node scripts/build-mobile-downloads.cjs && node --test tools/downloads/verify-mobile-platform.cjs
// 在本机回环地址串联 Vue 队列、Android 传输层、打包后的 Node 服务和标签工作线程。
// 模拟原生文件选择器与媒体库，公开文件只保存到内存，私有临时目录放在 .dev 下。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { webcrypto } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const fs = require('node:fs');
const path = require('node:path');
const { transformSync } = require('esbuild');
const express = require('express');
const {
  registerDownloads,
} = require('../../android/app/src/main/assets/nodejs/downloads/service.cjs');

const repo = path.resolve(__dirname, '../..');
const origin = 'https://localhost';
const folder = 'content://fixture/tree/primary%3AMusic%2FTest';
const track = {
  id: 33,
  name: '静音样本',
  ar: [{ name: '演唱者' }],
  al: { id: 45, name: '离线专辑' },
  dt: 6687,
};
const frame = Buffer.alloc(417);
frame.set([0xff, 0xfb, 0x90, 0]);
const silence = Buffer.concat(Array(256).fill(frame));

async function waitFor(predicate, reason) {
  const deadline = Date.now() + 4500;
  while (!predicate()) {
    if (Date.now() >= deadline) throw Error(reason);
    await delay(10);
  }
}

async function fixture(t) {
  const base = path.join(repo, '.dev/download-tests');
  fs.mkdirSync(base, { recursive: true });
  const root = fs.mkdtempSync(path.join(base, 'platform-'));
  const token = 'local-fixture-token';
  const app = express();
  const env = { YPM_DOWNLOAD_TOKEN: token, YPM_DOWNLOAD_ROOT: root };
  const original = { ...process.env };
  try {
    Object.assign(process.env, env);
    registerDownloads(app, express);
  } finally {
    for (const key of Object.keys(env)) {
      if (original[key] === undefined) delete process.env[key];
      else process.env[key] = original[key];
    }
  }

  const network = [],
    calls = [],
    published = [],
    media = new Map(),
    labels = new Map();
  const rows = new Map(),
    files = new Map(),
    writes = [];
  const settings = {
    musicQuality: '128000',
    downloadPath: '',
    downloadConcurrency: 1,
    downloadNotify: false,
    downloadResume: true,
    downloadRetries: 0,
    downloadLyrics: 'original',
    downloadLyricsMode: 'both',
  };
  const controls = { slow: false, requiresPicker: false, cancelPicker: false };
  app.get('/fixture/:id', (req, res) => {
    const offset = Number(req.headers.range?.match(/(\d+)/)?.[1] || 0);
    network.push({ id: req.params.id, offset });
    res.setHeader('ETag', '"silent"');
    res.setHeader('Content-Length', silence.length - offset);
    if (offset) {
      res.status(206);
      res.setHeader(
        'Content-Range',
        'bytes ' + offset + '-' + (silence.length - 1) + '/' + silence.length
      );
    }
    if (controls.slow && !offset) res.write(silence.subarray(0, 50000));
    else res.end(silence.subarray(offset));
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  server.setTimeout(6000);
  t.after(() => server.close());
  const loopback = 'http://127.0.0.1:' + server.address().port;
  const browserFetch = (url, options) => {
    const parsed = new URL(url);
    assert.equal(parsed.origin, 'http://127.0.0.1:3000');
    assert.match(
      parsed.pathname,
      /^\/ypm-download\/(start|progress|stop|release)$/
    );
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    const body = JSON.parse(options.body);
    if (parsed.pathname.endsWith('/start')) {
      assert.equal(body.options.dir, '');
      assert.equal(body.known, null);
    }
    calls.push([parsed.pathname, body]);
    return fetch(loopback + parsed.pathname, {
      ...options,
      headers: { ...options.headers, Origin: origin },
    });
  };
  const api = async ({ url, params }) => {
    if (url === '/lyric/new')
      return {
        code: 200,
        lrc: { lyric: '[00:00.00]Audio test\n[00:03.00]Silence' },
      };
    assert.equal(url, '/song/download/url/v1');
    assert.equal(params.cookie, '');
    return {
      code: 200,
      data: {
        id: params.id,
        br: 128000,
        type: 'mp3',
        url: loopback + '/fixture/' + params.id,
        size: silence.length,
      },
    };
  };
  const store = {
    state: { settings },
    subscribe() {},
    dispatch() {},
    commit(type, { key, value }) {
      assert.equal(type, 'updateSettings');
      settings[key] = value;
    },
  };
  class MemoryDB {
    version() {
      return { stores() {} };
    }
    tasks = {
      orderBy: () => ({
        toArray: async () => global.structuredClone([...rows.values()]),
      }),
      bulkPut: async tasks => {
        for (const task of tasks) {
          const data = global.structuredClone(task);
          rows.set(task.id, data);
          writes.push(data);
        }
      },
      bulkDelete: async ids => ids.forEach(id => rows.delete(id)),
    };
    files = {
      get: async key => global.structuredClone(files.get(key)),
      put: async file => files.set(file.key, global.structuredClone(file)),
    };
  }

  function checkPrivate(file) {
    assert.equal(path.dirname(path.dirname(file)), root);
    assert.match(path.basename(path.dirname(file)), /^[0-9a-f]{32}$/);
  }
  const storage = {
    async getSession() {
      if (controls.sessionGate) {
        controls.waitingSession = true;
        await controls.sessionGate;
      }
      return { root, token };
    },
    async getDefaultDirectory() {
      return {
        name: 'Music/YesPlayMusic',
        dir: '',
        requiresPicker: controls.requiresPicker,
      };
    },
    async chooseDirectory({ dir }) {
      calls.push(['choose', dir]);
      if (controls.cancelPicker) return { cancelled: true };
      return { dir: folder, name: 'Music/Test' };
    },
    async exists({ path, mtime, bytes }) {
      const saved = media.get(path);
      return {
        exists:
          !!saved &&
          (mtime === undefined || saved.mtime === mtime) &&
          (bytes === undefined || saved.bytes === bytes),
      };
    },
    async locate({ path }) {
      calls.push(['locate', path]);
    },
    async openDirectory({ dir }) {
      calls.push(['open', dir]);
    },
    async stage({ path: uri, source }) {
      checkPrivate(source);
      const saved = media.get(uri);
      assert.ok(saved);
      fs.mkdirSync(path.dirname(source), { recursive: true });
      fs.writeFileSync(source, saved.audio, { flag: 'wx' });
      if (controls.stageGate) await controls.stageGate;
      return {
        source,
        bytes: saved.bytes,
        mtime: Math.trunc(fs.statSync(source).mtimeMs),
      };
    },
    async publish(input) {
      checkPrivate(input.source);
      assert.equal(fs.statSync(input.source).nlink, 1);
      if (input.lyricsSource) checkPrivate(input.lyricsSource);
      published.push(input);
      if (controls.block) await controls.block;
      if (controls.denied)
        throw Object.assign(Error('permission'), { code: 'permission' });
      const uri = 'content://fixture/audio/' + published.length;
      const audio = fs.readFileSync(input.source);
      const result = {
        path: uri,
        bytes: audio.length,
        mtime: 1000 + published.length,
        status: 'done',
        warnings: [],
      };
      const lyrics = input.lyricsSource
        ? fs.readFileSync(input.lyricsSource, 'utf8')
        : null;
      media.set(uri, { ...result, audio, lyrics });
      return result;
    },
  };
  const capacitor = {
    Capacitor: {
      getPlatform: () => 'android',
      isPluginAvailable: name => name === 'DownloadStorage',
      convertFileSrc: uri =>
        origin + '/_capacitor_content_/' + uri.slice('content://'.length),
    },
    registerPlugin(name) {
      assert.equal(name, 'DownloadStorage');
      return storage;
    },
  };
  const localStorage = {
    getItem: key => labels.get(key),
    setItem: (key, value) => labels.set(key, value),
  };
  const mocks = {
    '@capacitor/core': capacitor,
    dexie: MemoryDB,
    '@/store': store,
    '@/locale': { t: key => key },
    '@/utils/request': api,
    './auth': { isAccountLoggedIn: () => false },
    '@/utils/auth': {},
    '@/utils/db': {},
    '@/utils/platform': {},
    '@/utils/base64': {},
    howler: {},
  };
  function reload() {
    // 每次载入一个独立模块实例，跨刷新仅保留模拟数据库、媒体库、设置和 Node 服务。
    const modules = new Map();
    function load(file) {
      if (modules.has(file)) return modules.get(file);
      const { code } = transformSync(fs.readFileSync(file, 'utf8'), {
        format: 'cjs',
        define: { 'process.env.IS_ELECTRON': 'false' },
      });
      const module = { exports: {} };
      function localRequire(name) {
        if (Object.hasOwn(mocks, name)) return mocks[name];
        if (name.startsWith('@/api/') && name !== '@/api/download') return {};
        if (name.startsWith('@/'))
          return load(path.resolve(repo, 'src', name.slice(2) + '.js'));
        if (name.startsWith('.'))
          return load(path.resolve(path.dirname(file), name + '.js'));
        return require(name);
      }
      Function(
        'module',
        'require',
        'window',
        'fetch',
        'localStorage',
        code
      )(
        module,
        localRequire,
        { crypto: webcrypto },
        browserFetch,
        localStorage
      );
      modules.set(file, module.exports);
      return module.exports;
    }
    const appModule = name =>
      load(path.resolve(repo, 'src/utils', name + '.js'));
    const queue = appModule('downloadManager');
    return {
      queue,
      platform: appModule('downloadPlatform'),
      Player: appModule('Player').default,
    };
  }
  return {
    root,
    network,
    calls,
    published,
    media,
    rows,
    files,
    writes,
    settings,
    controls,
    reload,
    token,
  };
}

function waitStatus(task, status) {
  return waitFor(() => task.status === status, '任务未进入 ' + status);
}

test('发布前不保存临时文件路径，发布后使用媒体 URI 恢复、定位、播放和识别重复歌曲', async t => {
  const f = await fixture(t);
  const { queue, platform } = f.reload();
  assert.equal(platform.supportsDownloads, true);
  assert.equal(await queue.getDefaultDirectory(), 'Music/YesPlayMusic');
  const gate = Promise.withResolvers();
  f.controls.block = gate.promise;
  await queue.enqueue([track, track]);
  assert.equal(queue.downloads.tasks.length, 1);
  const [task] = queue.downloads.tasks;
  try {
    await waitStatus(task, 'saving');
    assert.equal(task.path, '');
    assert.equal(f.files.size, 0);
    assert.ok(!f.rows.get(task.id).path);
    assert.equal(f.published[0].relativePath, '演唱者 - 静音样本.mp3');
    assert.equal(f.published[0].dir, '');
  } finally {
    gate.resolve();
  }
  await waitStatus(task, 'done');
  const uri = task.path;
  assert.ok(uri.startsWith('content://'));
  assert.equal(f.rows.get(task.id).path, uri);
  assert.equal([...f.files.values()][0].path, uri);
  assert.equal(
    f.media.get(uri).lyrics,
    '[00:00.000]Audio test\n[00:03.000]Silence'
  );
  assert.equal(fs.existsSync(f.published[0].source), false);
  for (const secret of [f.root, f.token, 'http://127.0.0.1:'])
    assert.equal(JSON.stringify(f.writes).includes(secret), false);

  const next = f.reload();
  await next.queue.startDownloads();
  const [restored] = next.queue.downloads.tasks;
  assert.equal(restored.path, uri);
  await next.queue.openDirectory(restored);
  await next.queue.openDirectory();
  assert.deepEqual(f.calls.slice(-2), [
    ['locate', uri],
    ['open', ''],
  ]);

  // 使用真实 Player 的本地音源选择和曲目替换代码，替代最终音响输出。
  const player = Object.create(next.Player.prototype);
  let source;
  Object.assign(player, {
    _currentTrack: {},
    _updateMediaSessionMetaData() {},
    _playAudioSource(url) {
      source = url;
    },
  });
  assert.equal(await player.playDownload(restored), true);
  assert.equal(source, origin + '/_capacitor_content_/fixture/audio/1');
  assert.equal(
    await next.platform.nativeAudioSource('content://fixture/missing'),
    null
  );
  assert.equal(await next.platform.nativeAudioSource('/somewhere.mp3'), null);

  await next.queue.enqueue([track]);
  await waitStatus(next.queue.downloads.tasks[1], 'exists');
  assert.equal(f.network.length, 1);
  assert.equal(f.published.length, 1);
  next.queue.clearRecords('all');
  assert.equal(f.rows.size, 0);
  assert.equal(f.media.has(uri), true);
});

test('旧版 Android 首次授权、用户取消选择、重用目录名称和公开目录', async t => {
  const f = await fixture(t);
  const { queue, platform } = f.reload();
  f.controls.requiresPicker = true;
  f.controls.cancelPicker = true;
  await queue.enqueue([track]);
  assert.equal(queue.downloads.tasks.length, 0);
  assert.equal(f.network.length, 0);
  f.controls.cancelPicker = false;
  await Promise.all([queue.enqueue([track]), queue.enqueue([track])]);
  assert.equal(f.calls.filter(([name]) => name === 'choose').length, 2);
  assert.equal(queue.downloads.tasks.length, 1);
  const [task] = queue.downloads.tasks;
  await waitStatus(task, 'done');
  assert.equal(f.settings.downloadPath, folder);
  assert.equal(platform.displayDirectory(folder), 'Music/Test');
  assert.equal(f.published[0].dir, folder);
  await queue.openDirectory();
  assert.deepEqual(f.calls.at(-1), ['open', folder]);
});

test('真实传输暂停后恢复队列，使用临时文件长度续传', async t => {
  const f = await fixture(t);
  f.controls.slow = true;
  const { queue } = f.reload();
  await queue.enqueue([track]);
  const [task] = queue.downloads.tasks;
  await waitFor(() => task.received > 0, '等待传输数据');
  queue.pauseTask(task.id);
  await waitStatus(task, 'paused');
  assert.equal(f.published.length, 0);
  assert.equal(f.rows.get(task.id).status, 'paused');
  const next = f.reload().queue;
  await next.startDownloads();
  assert.equal(next.downloads.tasks[0].status, 'paused');
  next.resumeAll();
  await waitStatus(next.downloads.tasks[0], 'done');
  assert.deepEqual(
    f.network.map(call => call.offset),
    [0, 50000]
  );
  assert.equal(f.published.length, 1);
});

test('取消正在传输的歌曲，不向媒体库提交文件', async t => {
  const f = await fixture(t);
  f.controls.slow = true;
  const { queue } = f.reload();
  await queue.enqueue([track]);
  const [task] = queue.downloads.tasks;
  await waitFor(() => task.received > 0, '等待传输数据');
  queue.cancelTask(task.id);
  await waitStatus(task, 'cancelled');
  assert.equal(f.published.length, 0);
  assert.equal(f.files.size, 0);
  assert.equal(fs.existsSync(path.join(f.root, task.id)), false);
});

test('恢复同一目录的授权后复用未发布的文件，修复标签时只读取原生副本', async t => {
  const f = await fixture(t);
  f.settings.downloadPath = folder;
  f.controls.denied = true;
  const { queue } = f.reload();
  await queue.enqueue([track]);
  const [task] = queue.downloads.tasks;
  await waitStatus(task, 'failed');
  assert.equal(task.reason, 'permission');
  assert.equal(task.path, '');
  assert.equal(f.files.size, 0);
  f.controls.denied = false;
  await queue.changeDirectory(task.id);
  await waitStatus(task, 'done');
  assert.equal(f.network.length, 1);
  const previous = task.path;
  queue.repairTask(task.id);
  await waitStatus(task, 'done');
  assert.notEqual(previous, task.path);
  assert.equal(f.media.has(previous), true);
  assert.equal(f.published.at(-1).repair, true);
  assert.equal(f.published.at(-1).path, previous);
  assert.equal(f.network.length, 1);
});

test('创建修复副本期间取消，保留原来的媒体 URI 并释放私有副本', async t => {
  const f = await fixture(t);
  const { queue } = f.reload();
  await queue.enqueue([track]);
  const [task] = queue.downloads.tasks;
  await waitStatus(task, 'done');
  const saved = task.path;
  const gate = Promise.withResolvers();
  f.controls.stageGate = gate.promise;
  const privateCopy = path.join(f.root, task.id, 'repair.mp3');
  queue.repairTask(task.id);
  try {
    await waitFor(
      () => fs.existsSync(privateCopy),
      '等待原生层创建标签修复副本'
    );
    queue.cancelTask(task.id);
  } finally {
    gate.resolve();
  }
  await waitStatus(task, 'cancelled');
  assert.equal(f.published.length, 1);
  assert.equal(f.media.has(saved), true);
  assert.equal(fs.existsSync(privateCopy), false);
});

test('首次进度轮询前暂停再取消，释放尚未上报字节数的断点', async t => {
  const f = await fixture(t);
  f.controls.slow = true;
  const { queue } = f.reload();
  await queue.enqueue([track]);
  const [task] = queue.downloads.tasks;
  const folder = path.join(f.root, task.id);
  const part = path.join(folder, '.ypm-' + task.id, 'audio.part');
  await waitFor(
    () => fs.statSync(part, { throwIfNoEntry: false })?.size === 50000,
    '等待暂存文件接收数据'
  );
  queue.pauseTask(task.id);
  await waitStatus(task, 'paused');
  assert.equal(fs.existsSync(part), true);
  queue.cancelTask(task.id);
  await waitStatus(task, 'cancelled');
  await waitFor(() => !fs.existsSync(folder), '取消后断点仍占用私有目录');
  assert.equal(f.published.length, 0);
});

test('恢复下载时在会话初始化期间取消，清理已有断点且不重复发起传输', async t => {
  const f = await fixture(t);
  f.controls.slow = true;
  const { queue } = f.reload();
  await queue.enqueue([track]);
  const [task] = queue.downloads.tasks;
  await waitFor(() => task.received > 0, '等待首次数据');
  queue.pauseTask(task.id);
  await waitStatus(task, 'paused');
  const gate = Promise.withResolvers();
  f.controls.sessionGate = gate.promise;
  queue.resumeAll();
  try {
    await waitFor(() => f.controls.waitingSession, '等待重新取得会话');
    queue.cancelTask(task.id);
  } finally {
    gate.resolve();
  }
  await waitStatus(task, 'cancelled');
  assert.equal(f.network.length, 1);
  assert.equal(fs.existsSync(path.join(f.root, task.id)), false);
});
