// node --test tools/mobile/verify-player-progress.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { transformSync } = require('esbuild');
const { code } = transformSync(
  fs.readFileSync(require.resolve('../../src/utils/Player.js'), 'utf8'),
  {
    format: 'cjs',
    define: { 'process.env.IS_ELECTRON': 'false' },
  }
);

function fixture() {
  let saved = '37.016';
  const storage = {
    getItem: key => (key === 'playerCurrentTrackTime' ? saved : null),
    setItem: (key, value) => {
      if (key === 'playerCurrentTrackTime') saved = String(value);
    },
  };
  class Howl {
    _sounds = [{ _node: {} }];
    position = 0;
    on() {}
    once(name, fn) {
      if (name === 'seek') this.onseek = fn;
    }
    seek(time) {
      if (time !== undefined) this.position = time;
      return this.position;
    }
  }
  const mocks = {
    howler: { Howl, Howler: { unload() {} } },
    '@/store': { state: { liked: { songs: [] } } },
    '@/api/track': {
      getTrackDetail: async id => ({ songs: [{ id, dt: 240000 }] }),
    },
    '@/api/others': {
      personalFM: async () => ({ data: [{ id: 11 }, { id: 22 }] }),
    },
  };
  const mod = { exports: {} };
  Function(
    'module',
    'require',
    'localStorage',
    'setInterval',
    'window',
    code
  )(
    mod,
    name => mocks[name] || {},
    storage,
    () => {},
    { dispatchEvent() {} }
  );
  const p = Object.create(mod.exports.default.prototype);
  Object.assign(p, {
    _currentTrack: { id: 1, dt: 240000 },
    _playlistSource: { id: 0 },
    _howler: null,
    _enabled: true,
    _personalFMTrack: { id: 11 },
    _personalFMNextTrack: { id: 22 },
    _getAudioSource: async () => 'local',
    _updateMediaSessionMetaData() {},
    _initMediaSession() {},
    _cacheNextTrack() {},
    play() {},
  });
  return { p, saved: () => Number(saved) };
}

test('切歌等待音源时，旧时钟、延迟跳转和轮询不能填回上一首的进度', async () => {
  const { p, saved } = fixture();
  const pending = Promise.withResolvers();
  p._playAudioSource('old', false);
  p.seek(83.4);
  const old = p._howler;
  p._getAudioSource = () => pending.promise;
  const change = p._replaceCurrentTrack(2);
  await Promise.resolve();
  assert.equal(p.currentTrackID, 2);
  old.onseek();
  p._syncProgress();
  assert.deepEqual([p.progress, p.seek(), saved()], [0, 0, 0]);
  pending.resolve('new');
  assert.equal(await change, true);
  old.onseek();
  p._syncProgress();
  assert.equal(p.progress, 0);
  p.sliderProgress = 0.7;
  assert.equal(p.progress, 0.7);
  assert.equal(p.sliderProgress, 0);
  p.sliderProgress = 1.25;
  assert.equal(p.sliderProgress, 1.25);
  p.sliderProgress = 0;
  assert.deepEqual([p.progress, p.seek(), saved()], [0, 0, 0]);
});

test('没有 setSinkId 时也能恢复进度，同曲重新播放从零开始', async () => {
  const { p, saved } = fixture();
  p._init();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual([p.progress, p.seek(), saved()], [37.016, 37.016, 37.016]);
  await p._replaceCurrentTrack(p.currentTrackID);
  assert.deepEqual([p.progress, p.seek(), saved()], [0, 0, 0]);
});
