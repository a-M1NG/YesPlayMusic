module.exports = async function verifyUI() {
  const assert = require('assert').strict;
  const path = require('path');
  const taskRoot = path.resolve(__dirname, '../..');
  const localFile = name =>
    require('url').pathToFileURL(path.join(taskRoot, '.dev', name)).href;
  const root = document.querySelector('#app').__vue__;
  const store = root.$store;
  const player = store.state.player;
  const win = require('electron').remote.getCurrentWindow();
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const results = [];
  win.restore();
  win.show();
  win.focus();
  player._enabled = true;
  player._isPersonalFM = false;
  player._currentTrack = window.__perfTrack || {
    id: 0,
    name: '本地验证',
    dt: 60000,
    ar: [{ id: 0, name: '静音测试' }],
    al: {
      id: 0,
      name: 'Offline fixture',
      picUrl: localFile('fixture-cover.png'),
    },
    pc: null,
    cd: null,
  };
  player._playAudioSource(
    window.__perfAudioSource || localFile('silence.wav'),
    true
  );
  await wait(500);
  await window.__reopenPerfLyrics();
  player.play();
  await wait(500);
  assert.equal(player.playing, true);
  player.seek(25);
  await wait(500);
  assert.ok(player.seek() >= 25);
  results.push('本地音频播放、暂停后恢复与进度跳转正常');
  const before = player.seek();
  const lyrics = root.$children.find(x => x.$options.name === 'Lyrics');
  const parsedLines = lyrics.lyric;
  const renderer = lyrics.$refs.amllLyricPlayer;
  const background = lyrics.$children.find(
    x => x.$options.name === 'AmllBackgroundRender'
  );
  const instance = renderer.player;
  const canvas = background?.active;
  const standby = background?.standby;
  const checkPaused = () => {
    assert.equal(renderer.player, instance);
    assert.equal(renderer.frameId, 0);
    if (background) {
      assert.equal(background.active, canvas);
      assert.equal(background.standby, standby);
      assert.equal(canvas.getRenderer().paused, true);
      if (standby) assert.equal(standby.getRenderer().paused, true);
    }
  };
  win.minimize();
  await wait(1100);
  assert.equal(root.windowVisible, false);
  assert.equal(
    root.$children.find(x => x.$options.name === 'Lyrics'),
    lyrics
  );
  assert.equal(lyrics.lyric, parsedLines);
  checkPaused();
  assert.equal(player.playing, true);
  assert.ok(player.seek() > before);
  results.push('最小化保留歌词及画布实例并暂停渲染，音乐继续播放');
  win.restore();
  win.show();
  win.focus();
  for (let i = 0; i < 20 && !root.windowVisible; i++) await wait(100);
  await wait(500);
  assert.equal(root.windowVisible, true);
  assert.equal(lyrics.lyric, parsedLines);
  assert.equal(lyrics.$refs.amllLyricPlayer, renderer);
  assert.equal(renderer.player, instance);
  assert.ok(renderer.frameId);
  store.state.showLyrics = false;
  await wait(500);
  assert.equal(store.state.enableScrolling, true);
  assert.equal(lyrics.lyric, parsedLines);
  assert.equal(renderer.frameId, 0);
  assert.equal(renderer.player, instance);
  if (background) {
    assert.equal(background.active.getRenderer().paused, true);
    if (background.standby)
      assert.equal(background.standby.getRenderer().paused, true);
  }
  await window.__reopenPerfLyrics();
  await wait(500);
  assert.equal(lyrics.$refs.amllLyricPlayer, renderer);
  assert.equal(renderer.player, instance);
  assert.ok(renderer.frameId);
  assert.ok(renderer.$el.querySelector('[class*=lyricLineWrapper]'));
  results.push('关闭歌词恢复页面滚动，重开后恢复歌词行与帧循环');
  store.commit('updateSettings', { key: 'lowResourceMode', value: false });
  await wait(500);
  const count = () =>
    document.querySelectorAll('.amll-background-host canvas').length;
  assert.equal(count(), 2);
  store.commit('updateSettings', { key: 'lowResourceMode', value: true });
  await wait(500);
  assert.equal(count(), 0);
  store.commit('updateSettings', { key: 'lowResourceMode', value: false });
  await wait(500);
  assert.equal(count(), 2);
  results.push('节能模式切换可释放和重建双画布');
  player.pause();
  return results;
};
