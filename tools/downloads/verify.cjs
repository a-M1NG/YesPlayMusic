// node --test tools/downloads/verify.cjs
// 仅使用内存替身与本机 HTTP 服务。文件测试在 .dev 中创建独立的输出目录。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { transformSync } = require('esbuild');

const root = path.resolve(__dirname, '../..');
const next = () => new Promise(resolve => setImmediate(resolve));
function load(name, mocks = {}, browser = {}) {
  const modules = new Map();
  function readModule(file) {
    if (modules.has(file)) return modules.get(file);
    const { code } = transformSync(fs.readFileSync(file, 'utf8'), {
      format: 'cjs',
      define: {
        'process.env.IS_ELECTRON': 'true',
        'process.env.VUE_APP_ELECTRON_API_URL_DEV': '"/api"',
        'process.env.VUE_APP_ELECTRON_API_URL': '"/api"',
      },
    });
    const module = { exports: {} };
    const localRequire = id => {
      if (Object.hasOwn(mocks, id)) return mocks[id];
      if (id.startsWith('@/'))
        return readModule(path.join(root, 'src', id.slice(2) + '.js'));
      if (id.startsWith('.'))
        return readModule(path.resolve(path.dirname(file), id + '.js'));
      return require(id);
    };
    Function(
      'module',
      'require',
      'window',
      code
    )(module, localRequire, browser);
    modules.set(file, module.exports);
    return module.exports;
  }
  return readModule(path.join(root, 'src', name + '.js'));
}

const track = {
  id: 10,
  name: 'Test',
  ar: [{ name: 'Artist' }],
  al: { name: 'Album' },
  dt: 6000,
};
const valid = {
  id: 10,
  url: 'http://fixture.invalid',
  type: 'mp3',
  br: 128000,
};
function resolver(responses, options = {}) {
  const calls = [];
  const api = load('api/download', {
    '@/utils/request': async request => {
      calls.push(request);
      const result = responses.shift();
      if (result instanceof Error) throw result;
      return { code: 200, data: result };
    },
  });
  const task = {
    trackId: 10,
    options: { quality: 'flac', fallback: true, ...options },
  };
  return {
    calls,
    run: () => api.resolveDownload(task, true, new AbortController().signal),
  };
}

test('两次试听响应都不能进入文件传输', async () => {
  const trial = { ...valid, freeTrialInfo: { start: 0, end: 30 } };
  const api = resolver([trial, trial]);
  await assert.rejects(api.run(), { reason: 'preview' });
  assert.equal(api.calls.length, 2);
  assert.equal(api.calls[0].params.cookie, '');
  assert.equal(api.calls[1].params.cookie, undefined);
  assert.ok(
    api.calls.every(c => c.downloadRequest && c.url === '/song/download/url/v1')
  );
});
test('较低音质的匿名结果不能遮蔽账号可用的无损版本', async () => {
  const lossless = { ...valid, type: 'flac' };
  assert.equal((await resolver([valid, lossless]).run()).type, 'flac');
  assert.equal((await resolver([valid, valid]).run()).br, 128000);
  await assert.rejects(resolver([valid, valid], { fallback: false }).run(), {
    reason: 'quality',
  });
  const api = resolver([lossless]);
  await api.run();
  assert.equal(api.calls.length, 1);
});
test('限流与网络错误保留重试能力', async () => {
  await assert.rejects(resolver([new Error('offline')]).run(), {
    reason: 'network',
    retryable: true,
  });
  await assert.rejects(resolver([{ code: 429 }]).run(), {
    reason: 'rateLimit',
    retryable: true,
  });
});
test('多碟专辑、保留名称和长文件名', () => {
  const { destination, sanitizeFileName } = load('electron/download-path');
  assert.ok(Buffer.byteLength(sanitizeFileName('作品🎧'.repeat(100))) <= 180);
  assert.equal(sanitizeFileName('CON'), '_CON');
  const result = destination(root, {
    batch: { kind: 'album' },
    options: { organizeAlbums: true, template: 'artist' },
    artists: ['A'],
    albumArtists: ['B'],
    album: 'C',
    discCount: 2,
    disc: 2,
    trackNo: 3,
    name: 'Track',
  });
  assert.equal(result.directory, path.join(root, 'B', 'C', 'Disc 2'));
  assert.equal(result.stem, '03 - Track');
});

function queue({ request, invoke, records = [] }) {
  let listen;
  const ipcRenderer = {
    on: (k, fn) => {
      listen = fn;
    },
    invoke: (k, p) => invoke(p),
    send() {},
  };
  const settings = {
    musicQuality: '128000',
    downloadConcurrency: 1,
    downloadRetries: 0,
    downloadNotify: false,
    downloadResume: true,
  };
  class MemoryDb {
    version() {
      return { stores: () => {} };
    }
    tasks = {
      orderBy: () => ({ toArray: async () => records }),
      bulkPut: async () => {},
      bulkDelete: async () => {},
    };
    files = { get: async () => null, put: async () => {} };
  }
  const manager = load(
    'utils/downloadManager',
    {
      '@/utils/request': request,
      '@/locale': { t: k => k },
      './auth': { isAccountLoggedIn: () => false },
      './amllLyrics': {},
      dexie: MemoryDb,
      '@/store': { state: { settings }, subscribe() {}, dispatch() {} },
    },
    {
      crypto: require('node:crypto').webcrypto,
      require: () => ({ ipcRenderer }),
    }
  );
  return { ...manager, settings, progress: data => listen(null, data) };
}
const source = async ({ params }) => ({ data: { ...valid, id: params.id } });
const done = {
  status: 'done',
  path: 'fixture',
  bytes: 100,
  mtime: 123,
  info: { type: 'mp3', quality: '128000' },
  warnings: [],
};
test('同批去重、独立目录、取消后等待主进程确认', async () => {
  const calls = [];
  let release;
  const q = queue({
    request: source,
    invoke: p => {
      calls.push(p);
      return new Promise(r => (release = r));
    },
  });
  await q.enqueue([track, track, { ...track, id: 11 }]);
  await next();
  const [a, b] = q.downloads.tasks;
  assert.equal(q.downloads.tasks.length, 2);
  q.settings.downloadPath = 'changed';
  q.cancelTask(a.id);
  assert.equal(a.status, 'stopping');
  release({ status: 'cancelled' });
  await next();
  assert.equal(a.status, 'cancelled');
  assert.equal(calls[1].options.dir, '');
  assert.equal(b.status, 'resolving');
  release(done);
  await next();
  assert.equal(b.status, 'done');
});
test('准备歌单时保留已解析曲目和缺失项，失败批次可单独重试', async () => {
  let failed = true;
  const q = queue({
    request: async req => {
      if (req.url !== '/song/detail') return source(req);
      const ids = req.params.ids.split(',').map(Number);
      if (ids[0] > 100 && failed) throw Error('offline');
      return { songs: ids.map(id => ({ ...track, id })) };
    },
    invoke: async () => done,
  });
  await q.enqueue(
    Array.from({ length: 150 }, (_, i) => ({ id: i + 1 })),
    { kind: 'playlist', name: 'Fixture' }
  );
  await next();
  assert.equal(q.downloads.tasks.filter(t => t.status === 'done').length, 100);
  assert.equal(q.downloads.tasks.filter(t => t.status === 'failed').length, 50);
  failed = false;
  q.retryFailed();
  await next();
  assert.equal(q.downloads.tasks.filter(t => t.status === 'done').length, 150);
});
test('暂停后恢复、当前批次进度和已存在记录', async () => {
  const q = queue({
    request: source,
    records: [{ id: 'history', status: 'cancelled', order: 1 }],
    invoke: async () => ({ ...done, status: 'exists' }),
  });
  await q.enqueue([track]);
  q.pauseAll();
  await next();
  assert.equal(q.downloads.total, 1);
  assert.equal(q.downloads.tasks[1].status, 'paused');
  q.resumeAll();
  await next();
  assert.equal(q.downloads.tasks[1].status, 'exists');
  assert.equal(q.downloads.tasks[1].path, 'fixture');
  q.clearRecords('exists');
  assert.equal(q.downloads.tasks.length, 1);
});

test('本机传输处理重定向、续传、损坏响应和名称冲突', async t => {
  const dir = path.join(root, '.dev', 'download-tests');
  fs.mkdirSync(dir, { recursive: true });
  const partial = path.join(
    fs.mkdtempSync(path.join(dir, 'test-')),
    'fixture.part'
  );
  const { downloadToFile, Transfer } = load('electron/download-file');
  const { publish } = load('electron/download-path');
  const body = Buffer.from('abcdef');
  let range;
  const server = http.createServer((req, res) => {
    if (req.url === '/bad')
      return res.writeHead(302, { Location: 'http://[' }).end();
    if (req.url === '/html')
      return res.writeHead(200, { 'Content-Type': 'text/html' }).end('abcdef');
    if (req.url === '/start')
      return res.writeHead(307, { Location: '/audio' }).end();
    range = req.headers.range;
    if (!range) {
      res.writeHead(200, { 'Content-Length': 6, ETag: '"version1"' });
      res.write(body.subarray(0, 3));
    } else
      res
        .writeHead(206, {
          'Content-Range': 'bytes 3-5/6',
          'Content-Length': 3,
          ETag: '"version1"',
        })
        .end(body.subarray(3));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const url = 'http://127.0.0.1:' + server.address().port;
  const transfer = (route, control = new Transfer(), onProgress = () => {}) =>
    downloadToFile({ url: url + route, size: 6, quality: '128000' }, partial, {
      control,
      onProgress,
    });
  await assert.rejects(transfer('/bad'), { reason: 'invalidUrl' });
  await assert.rejects(transfer('/html'), { reason: 'invalidAudio' });
  const control = new Transfer();
  await assert.rejects(
    transfer('/start', control, () =>
      setTimeout(() => control.stop('paused'), 30)
    )
  );
  assert.equal(fs.statSync(partial).size, 3);
  await transfer('/audio');
  assert.equal(range, 'bytes=3-');
  assert.deepEqual(fs.readFileSync(partial), body);
  const dest = partial + '.out';
  fs.writeFileSync(dest, 'existing', { flag: 'wx' });
  await assert.rejects(publish(partial, dest), { code: 'EEXIST' });
  assert.equal(fs.readFileSync(dest, 'utf8'), 'existing');
});

test('更新等待任务的音质和目录时保留正在传输和已经接收的文件', async () => {
  const calls = [];
  let finish;
  const q = queue({
    request: source,
    invoke: p => {
      calls.push(p);
      return new Promise(r => {
        finish = r;
      });
    },
  });
  await q.enqueue([track, { ...track, id: 11 }, { ...track, id: 12 }]);
  await next();
  const [a, b, c] = q.downloads.tasks;
  q.progress({ taskId: a.id, status: 'downloading', received: 20, total: 100 });
  q.settings.downloadPath = 'new';
  q.settings.downloadQuality = 'flac';
  q.updateWaiting();
  assert.equal(a.options.dir, '');
  assert.equal(b.options.quality, 'flac');
  assert.equal(c.options.dir, 'new');
  q.pauseAll();
  finish({ status: 'paused' });
  await next();
  q.updateWaiting();
  assert.equal(a.options.dir, '');
  assert.equal(a.received, 20);
  assert.equal(c.status, 'paused');
  assert.equal(calls.length, 1);
});
test('获取地址期间取消，立即释放并发名额', async () => {
  let aborted = false;
  const q = queue({
    request: async req => {
      if (req.params.id === track.id)
        return new Promise((resolve, reject) => {
          req.signal.addEventListener('abort', () => {
            aborted = true;
            reject(Error('aborted'));
          });
        });
      return source(req);
    },
    invoke: async () => done,
  });
  await q.enqueue([track, { ...track, id: 11 }]);
  await next();
  const [a, b] = q.downloads.tasks;
  q.cancelTask(a.id);
  await next();
  assert.equal(aborted, true);
  assert.equal(a.status, 'cancelled');
  assert.equal(b.status, 'done');
});
test('文件已经完成时，稍后到达的取消请求不改变保存结果', async () => {
  let release;
  const q = queue({
    request: source,
    invoke: () =>
      new Promise(resolve => {
        release = resolve;
      }),
  });
  await q.enqueue([track]);
  await next();
  const [task] = q.downloads.tasks;
  q.cancelTask(task.id);
  release(done);
  await next();
  assert.equal(task.status, 'done');
  assert.equal(task.path, done.path);
});
test('拒绝接管其他任务的同名临时目录', async () => {
  const dir = path.join(root, '.dev', 'download-tests');
  fs.mkdirSync(dir, { recursive: true });
  const music = fs.mkdtempSync(path.join(dir, 'ownership-'));
  const id = 'a'.repeat(32);
  const scratch = path.join(music, 'YesPlayMusic', '.ypm-' + id);
  fs.mkdirSync(scratch, { recursive: true });
  const existing = path.join(scratch, 'audio.part');
  fs.writeFileSync(existing, 'other data', { flag: 'wx' });
  fs.writeFileSync(path.join(scratch, 'owner'), 'other-id', { flag: 'wx' });
  const handlers = {};
  const electron = {
    app: { getPath: () => music },
    ipcMain: {
      handle: (k, fn) => {
        handlers[k] = fn;
      },
      on() {},
    },
  };
  const { registerDownloader } = load('electron/downloader', { electron });
  const win = { webContents: { on() {} } };
  registerDownloader(win, { get() {} });
  const task = {
    id,
    trackId: 10,
    batch: { kind: 'single' },
    name: 'demo',
    artists: [],
    options: { dir: '' },
  };
  for (const discard of [false, true]) {
    const result = await handlers['download-track'](
      { sender: win.webContents },
      { ...task, discard }
    );
    assert.equal(result.reason, 'conflict');
    assert.equal(fs.readFileSync(existing, 'utf8'), 'other data');
  }
});

test('使用应用设置的代理传输音频与封面，限速作用于同一批连接', async t => {
  const { downloadToFile, fetchBuffer, Transfer } = load(
    'electron/download-file'
  );
  const dir = path.join(root, '.dev', 'download-tests');
  fs.mkdirSync(dir, { recursive: true });
  const folder = fs.mkdtempSync(path.join(dir, 'proxy-'));
  const urls = [];
  const data = Buffer.alloc(32768);
  const proxy = http.createServer((req, res) => {
    urls.push(req.url);
    if (req.url.endsWith('/art')) res.end(Buffer.from([255, 216, 255, 217]));
    else res.end(data);
  });
  proxy.listen(0, '127.0.0.1');
  await once(proxy, 'listening');
  t.after(() => proxy.close());
  const config = {
    protocol: 'HTTP',
    server: '127.0.0.1',
    port: proxy.address().port,
  };
  const address = 'http://fixture.invalid';
  const start = Date.now();
  await Promise.all(
    [1, 2].map(index =>
      downloadToFile(
        { url: address + '/' + index, size: data.length, quality: '128000' },
        path.join(folder, index + '.part'),
        {
          control: new Transfer(),
          proxy: config,
          limit: 262144,
          onProgress() {},
        }
      )
    )
  );
  assert.ok(Date.now() - start >= 100);
  const image = await fetchBuffer(address + '/art', config, new Transfer());
  assert.equal(image.length, 4);
  assert.deepEqual(
    urls.sort(),
    ['/1', '/2', '/art'].map(v => address + v)
  );
});

test('匿名请求的登录错误不会清除账号，会交给下载流程处理', async () => {
  let logout = 0;
  const localStorage = { getItem: () => JSON.stringify({ proxyConfig: {} }) };
  const original = global.localStorage;
  const adapter = async config => {
    throw {
      config,
      response: { status: 301, data: { code: 301, msg: '需要登录' } },
    };
  };
  const axios = require('axios');
  const api = load('utils/request', {
    '@/utils/auth': { doLogout: () => logout++, getCookie: () => null },
    '@/router': { push: () => {} },
    axios: {
      create: opts => axios.create({ ...opts, adapter, baseURL: '/api' }),
    },
  });
  global.localStorage = localStorage;
  try {
    await assert.rejects(
      api.default({
        url: '/song/download/url/v1',
        downloadRequest: true,
        params: { cookie: '' },
      }),
      e => e.response?.status === 301
    );
    assert.equal(logout, 0);
  } finally {
    global.localStorage = original;
  }
});
