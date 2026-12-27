// node scripts/build-mobile-downloads.cjs && node --test tools/downloads/verify-mobile-service.cjs
// 仅访问回环服务器。使用空的 MPEG 音频帧，私有暂存目录单独创建在 .dev 内。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const express = require('express');
const { File } = require('node-taglib-sharp');
const {
  registerDownloads,
} = require('../../android/app/src/main/assets/nodejs/downloads/service.cjs');

const frame = Buffer.alloc(417);
frame.set([0xff, 0xfb, 0x90, 0x00]);
const silence = Buffer.concat(Array(256).fill(frame));
const token = 'offline-session';
const credentials = {
  Origin: 'https://localhost',
  Authorization: 'Bearer ' + token,
  'Content-Type': 'application/json',
};
const identity = { id: 'a'.repeat(32), trackId: 126 };

function makeRoot() {
  const base = path.resolve(__dirname, '../../.dev/download-tests');
  fs.mkdirSync(base, { recursive: true });
  return fs.mkdtempSync(path.join(base, 'mobile-'));
}

async function service(t, root = makeRoot()) {
  const app = express();
  const previousRoot = process.env.YPM_DOWNLOAD_ROOT;
  const previousToken = process.env.YPM_DOWNLOAD_TOKEN;
  process.env.YPM_DOWNLOAD_ROOT = root;
  process.env.YPM_DOWNLOAD_TOKEN = token;
  try {
    registerDownloads(app, express);
  } finally {
    if (previousRoot === undefined) delete process.env.YPM_DOWNLOAD_ROOT;
    else process.env.YPM_DOWNLOAD_ROOT = previousRoot;
    if (previousToken === undefined) delete process.env.YPM_DOWNLOAD_TOKEN;
    else process.env.YPM_DOWNLOAD_TOKEN = previousToken;
  }
  const requests = [];
  app.get('/fixture/:kind', (req, res) => {
    requests.push(req.headers);
    const start = Number((req.headers.range || '').match(/(\d+)/)?.[1] || 0);
    if (req.params.kind === 'html')
      return res.type('html').end('<html>error</html>');
    res.setHeader('Content-Length', silence.length - start);
    res.setHeader('ETag', '"silence"');
    if (start) {
      res.status(206);
      res.setHeader(
        'Content-Range',
        'bytes ' + start + '-' + (silence.length - 1) + '/' + silence.length
      );
    }
    if (!start && req.params.kind === 'slow')
      res.write(silence.subarray(0, 50000));
    else res.end(silence.subarray(start));
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  server.setTimeout(5000);
  const base = 'http://127.0.0.1:' + server.address().port;
  const call = (action, body, headers = credentials, method = 'POST') =>
    fetch(base + '/ypm-download/' + action, {
      method,
      headers,
      body: JSON.stringify(body),
    });
  const request = async (action, body = identity) => {
    const res = await call(action, body);
    assert.equal(res.status, 200);
    return res.json();
  };
  const task = {
    ...identity,
    name: '录音/测试',
    artists: ['测试'],
    albumArtists: ['专辑艺术家'],
    album: '专辑',
    duration: 6687,
    lyrics: '[00:00.000]Audio test',
    position: 1,
    disc: 1,
    discCount: 2,
    trackNo: 3,
    batch: { kind: 'album' },
    options: {
      dir: 'content://not-a-local-folder',
      template: 'artist',
      tags: true,
      organizeAlbums: true,
      quality: '128000',
      lyricsMode: 'both',
    },
    source: {
      url: base + '/fixture/full',
      quality: '128000',
      size: silence.length,
    },
  };
  async function poll(predicate = result => result.status !== 'running') {
    for (let i = 0; i < 250; i++) {
      const state = await request('progress');
      if (predicate(state)) return state;
      await delay(10);
    }
    throw Error('等待任务状态超时');
  }
  async function waitForPartial() {
    const file = path.join(
      root,
      identity.id,
      '.ypm-' + identity.id,
      'audio.part'
    );
    await poll(
      s =>
        s.progress?.received > 0 &&
        fs.statSync(file, { throwIfNoEntry: false })?.size === 50000
    );
  }
  async function start(payload = task) {
    assert.equal((await request('start', payload)).status, 'running');
    return poll();
  }
  return {
    task,
    base,
    root,
    requests,
    call,
    request,
    start,
    poll,
    waitForPartial,
  };
}

test('限定 WebView 来源与会话，拒绝非法任务标识', async t => {
  const { call, request } = await service(t);
  const preflight = await call(
    'start',
    undefined,
    { Origin: credentials.Origin },
    'OPTIONS'
  );
  assert.equal(preflight.status, 204);
  assert.equal(
    preflight.headers.get('access-control-allow-origin'),
    credentials.Origin
  );
  const other = await call('progress', identity, {
    ...credentials,
    Origin: 'https://example.invalid',
  });
  assert.equal(other.status, 403);
  assert.equal(other.headers.get('access-control-allow-origin'), null);
  const denied = await call('progress', identity, {
    ...credentials,
    Authorization: 'Bearer other',
  });
  assert.equal(denied.status, 401);
  assert.equal(
    (await request('release', { ...identity, id: '../other' })).reason,
    'conflict'
  );
});

test('真实工作线程写入标签、独立歌词和相对路径，应用重启后复用已校验文件', async t => {
  const initial = await service(t);
  const file = await initial.start();
  assert.equal(file.status, 'done');
  assert.deepEqual(file.warnings, []);
  assert.equal(file.path, path.join(initial.root, identity.id, 'audio.mp3'));
  assert.equal(file.relativePath, '专辑艺术家/专辑/Disc 1/03 - 录音_测试.mp3');
  assert.equal(fs.statSync(file.path).nlink, 1);
  assert.equal(fs.readFileSync(file.lyricsPath, 'utf8'), initial.task.lyrics);
  const tagged = File.createFromPath(file.path);
  try {
    assert.equal(tagged.tag.title, initial.task.name);
    assert.equal(tagged.tag.lyrics, initial.task.lyrics);
    assert.equal(tagged.tag.discCount, 2);
  } finally {
    tagged.dispose();
  }
  const resumed = await service(t, initial.root);
  const recovered = await resumed.start();
  assert.equal(recovered.path, file.path);
  assert.equal(recovered.mtime, file.mtime);
  assert.equal(resumed.requests.length, 0);
  assert.equal(
    (await resumed.request('release', { ...identity, trackId: 125 })).reason,
    'conflict'
  );
  assert.equal(fs.existsSync(file.path), true);
  await resumed.request('release');
  assert.equal(fs.existsSync(path.dirname(file.path)), false);
});

test('暂停保存断点，重启后发送 Range，恢复传输到完整文件', async t => {
  const a = await service(t);
  a.task.source.url = a.base + '/fixture/slow';
  await a.request('start', a.task);
  await a.waitForPartial();
  await a.request('stop', { id: identity.id, pause: true });
  assert.equal((await a.poll()).status, 'paused');
  await a.request('release');
  const b = await service(t, a.root);
  const result = await b.start();
  assert.equal(result.status, 'done');
  assert.equal(b.requests[0].range, 'bytes=50000-');
  assert.equal(b.requests[0]['if-range'], '"silence"');
  await b.request('release');
});

test('取消传输、清理暂存数据只访问当前任务目录', async t => {
  const f = await service(t);
  f.task.source.url = f.base + '/fixture/slow';
  await f.request('start', f.task);
  await f.waitForPartial();
  await f.request('stop', { id: identity.id, pause: false });
  assert.equal((await f.poll()).status, 'cancelled');
  await f.request('release', { ...identity, discard: true });
  assert.equal(fs.existsSync(path.join(f.root, identity.id)), false);
});

test('修复标签只接受原生层放入当前任务目录的私有副本', async t => {
  const f = await service(t);
  const folder = path.join(f.root, identity.id);
  fs.mkdirSync(folder);
  const file = path.join(folder, 'repair.mp3');
  fs.writeFileSync(file, silence, { flag: 'wx' });
  Object.assign(f.task, {
    source: null,
    repair: true,
    path: path.join(f.root, 'outside.mp3'),
    bytes: silence.length,
    mtime: Math.trunc(fs.statSync(file).mtimeMs),
  });
  assert.equal((await f.start()).reason, 'changed');
  f.task.path = file;
  const result = await f.start();
  assert.equal(result.path, file);
  assert.equal(result.status, 'done');
  assert.equal(result.info.trackId, identity.trackId);
  assert.equal(f.requests.length, 0);
  await f.request('release');
});

test('已完成的私有文件被外部修改后不覆盖或发布', async t => {
  const f = await service(t);
  const result = await f.start();
  fs.appendFileSync(result.path, 'changed');
  const second = await service(t, f.root);
  assert.equal((await second.start()).reason, 'changed');
  assert.equal(fs.statSync(result.path).size, result.bytes + 7);
  assert.equal(second.requests.length, 0);
});
