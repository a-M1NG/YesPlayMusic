// 以已编译的 Electron 渲染进程为输入，使用独立配置、本地封面与静音 WAV。
// node_modules/.bin/electron tools/amll/benchmark-offline.cjs <bundle> [秒数] [--verify]
const { app, BrowserWindow, session } = require('electron');
const path = require('path');
const fs = require('fs');
const express = require('express');
const assert = require('assert').strict;
const { startMeasurement, summarize } = require('./perf-metrics');

const bundle = path.resolve(process.argv[2]);
const seconds = Number(process.argv[3] || 8);
const verify = process.argv.includes('--verify');
const work = path.resolve(__dirname, '../../.dev/amll/benchmarks');
fs.mkdirSync(work, { recursive: true });
const profile = fs.mkdtempSync(path.join(work, 'run-'));
app.setPath('userData', profile);
app.commandLine.appendSwitch('mute-audio');
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
function silence() {
  const rate = 8000;
  const pcm = Buffer.alloc(rate * 2 * 300 + 44);
  pcm.write('RIFF');
  pcm.writeUInt32LE(pcm.length - 8, 4);
  pcm.write('WAVEfmt ', 8);
  pcm.writeUInt32LE(16, 16);
  pcm.writeUInt16LE(1, 20);
  pcm.writeUInt16LE(1, 22);
  pcm.writeUInt32LE(rate, 24);
  pcm.writeUInt32LE(rate * 2, 28);
  pcm.writeUInt16LE(2, 32);
  pcm.writeUInt16LE(16, 34);
  pcm.write('data', 36);
  pcm.writeUInt32LE(pcm.length - 44, 40);
  return pcm;
}

// 在一次性窗口里执行，使用真实播放器、媒体时钟、组件与动画循环。
async function fixture() {
  const appVm = document.querySelector('#app').__vue__;
  const store = appVm.$store;
  const player = store.state.player;
  Object.assign(store.state.settings, {
    lyricsBackground: 'amll',
    lowResourceMode: false,
    amllEnableSpring: true,
    amllEnableWordLevel: true,
    amllEnableScale: true,
    amllEnableBlur: true,
    showLyricsTranslation: true,
    lyricFontSize: 28,
    amllBackgroundFPS: 30,
    amllBackgroundRenderScale: 0.5,
    automaticallyCacheSongs: false,
    enableDiscordRichPresence: false,
  });
  // 固定测试封面生成的网格，避免背景的随机控制点影响不同版本的可比性。
  let seed = 351;
  Math.random = () =>
    (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  const cover = location.origin + '/fixture-cover';
  player._currentTrack = {
    id: 0,
    name: 'Local fixture',
    dt: 300000,
    ar: [{ id: 1, name: 'Test' }],
    al: { id: 1, name: 'Offline', picUrl: cover },
    pc: null,
    cd: null,
  };
  player._enabled = true;
  // 旧版 Howler 在 0 → 0 淡出时收不到结束事件。音轨本身为静音且进程已静音。
  player.volume = 0.3;
  const blob = await (await fetch('/fixture.wav')).blob();
  player._playAudioSource(URL.createObjectURL(blob), true);
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  for (let i = 0; i < 50 && !player.playing; i++) await delay(100);
  if (!player.playing) throw Error('Silent audio failed to start');
  player.seek(100);
  store.state.showLyrics = true;
  await appVm.$nextTick();
  const page = appVm.$children.find(c => c.$options.name === 'Lyrics');
  const lines = Array.from({ length: 120 }, (_, i) => ({
    startTime: i * 2500,
    endTime: (i + 1) * 2500,
    isBG: false,
    isDuet: false,
    translatedLyric: 'Translation ' + i,
    romanLyric: '',
    words: Array.from({ length: 10 }, (_, j) => ({
      word: '测试歌词'[j % 4],
      startTime: i * 2500 + j * 250,
      endTime: i * 2500 + (j + 1) * 250,
    })),
  }));
  page.setLyric(lines);
  await appVm.$nextTick();
  const component = () => page.$refs.amllLyricPlayer;
  const bg = page.$children.find(
    c => c.$options.name === 'AmllBackgroundRender'
  );
  window.fixture = {
    appVm,
    store,
    player,
    page,
    component,
    bg,
    lines,
    delay,
    cover,
  };
}

let server;
async function run() {
  assert.ok(fs.existsSync(path.join(bundle, 'index.html')));
  assert.ok(seconds >= 1 && seconds < 150);
  const web = express();
  const silent = silence();
  web.get('/fixture.wav', (_, res) => res.type('audio/wav').send(silent));
  web.get('/fixture-cover', (_, res) =>
    res.sendFile(path.resolve(__dirname, '../../images/logo.png'))
  );
  web.use('/api', (req, res) =>
    res.json({
      code: 200,
      data: req.path === '/personal_fm' ? [{ id: 10 }, { id: 20 }] : [],
      songs: [],
      privileges: [],
    })
  );
  web.use(express.static(bundle));
  server = web.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) =>
    server.once('listening', resolve).once('error', reject)
  );
  const origin = 'http://127.0.0.1:' + server.address().port;
  session.defaultSession.webRequest.onBeforeRequest((details, cb) => {
    const local =
      details.url.startsWith(origin + '/') ||
      /^(blob:|data:)/.test(details.url);
    cb({ cancel: !local });
  });
  const win = new BrowserWindow({
    show: false,
    width: 1440,
    height: 840,
    useContentSize: true,
    webPreferences: {
      contextIsolation: false,
      nodeIntegration: true,
      backgroundThrottling: false,
    },
  });
  const wc = win.webContents;
  const warnings = {};
  wc.on('console-message', (_, level, message) => {
    if (
      level < 2 ||
      /ERR_BLOCKED|BLOCKED_BY_CLIENT|Security Warning/.test(message)
    )
      return;
    const key = message.slice(0, 160);
    warnings[key] = (warnings[key] || 0) + 1;
  });
  const evaluate = fn =>
    wc.executeJavaScript('(' + fn + ')(window.fixture)', true);
  await win.loadURL(origin + '/#/downloads');
  await wait(350);
  await evaluate(fixture);
  await wait(1500);
  wc.debugger.attach('1.3');
  const send = method => wc.debugger.sendCommand(method);
  await send('Performance.enable');
  const sample = async ms => {
    const before = await send('Performance.getMetrics');
    // 旧版会缓存 setProperty，先解除包装再让它捕获本次测量的监听器。
    await wc.executeJavaScript(
      '(' +
        function (begin) {
          const vm = window.fixture.component();
          const player = vm.player;
          vm.restorePlayerTimeWrite?.();
          begin({ player, root: player.getElement() }, 'baseline');
          vm.installPlayerTimeWrite?.(player);
        } +
        ')(' +
        startMeasurement +
        ')'
    );
    await wait(ms);
    const data = await evaluate(({ component }) => {
      const vm = component();
      vm.restorePlayerTimeWrite?.();
      const result = window.__amllStopMeasurement();
      vm.installPlayerTimeWrite?.(vm.player);
      return result;
    });
    return summarize(data, before, await send('Performance.getMetrics'));
  };
  const state = await evaluate(({ player, component, bg }) => {
    const vm = component(),
      p = vm.player;
    const mesh = bg.active.getRenderer();
    return {
      time: player.seek(),
      playing: player.playing,
      visible: document.visibilityState,
      size: [innerWidth, innerHeight, devicePixelRatio],
      groups: p.currentLyricGroups.length,
      mounted: p.currentLyricGroups.filter(g => g.element.isConnected).length,
      patched: !!p.supportsFrameInvalidation,
      dots: !!p.interludeDots.dots,
      blur: vm.enableBlur,
      scale: vm.enableScale,
      spring: vm.enableSpring,
      translation: !!vm.lines[0].translatedLyric,
      wordMask: !p.supportMaskImage,
      background: !!mesh.lastImageData && !mesh.paused,
      backgroundFPS: bg.fps,
      renderScale: bg.renderScale,
    };
  });
  console.log(JSON.stringify(state));
  assert.ok(
    state.playing &&
      state.background &&
      state.blur &&
      state.scale &&
      state.spring &&
      state.translation &&
      state.mounted > 0
  );
  const playing = await sample(seconds * 1000);
  const end = await evaluate(({ player }) => player.seek());
  assert.ok(end - state.time > seconds * 0.9);
  await evaluate(({ player }) => player.pause());
  await wait(3600);
  assert.equal(
    await evaluate(({ player }) => player.playing),
    false,
    'Playback did not pause'
  );
  const paused = await sample(1100);
  const report = {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    bundle,
    state,
    end,
    playing,
    paused,
    warnings,
  };
  console.log(
    JSON.stringify({
      playing: playing.歌词更新,
      clocks: playing.遮罩时钟帧,
      writes: playing.遮罩时钟写入,
      metrics: playing.主线程计数,
      paused: paused.歌词更新,
    })
  );
  const output = path.join(profile, 'report.json');
  fs.writeFileSync(output, JSON.stringify(report, null, 2));
  console.log(output);
  if (process.argv.includes('--capture')) {
    // 排除两次运行中 WebGL 相位的微小差异。只为截图固定歌词背板，计时已经结束。
    await evaluate(({ component, player }) => {
      component().player.getElement().style.background = '#222';
      player.seek(101.375);
    });
    await wait(2600);
    for (const size of [28, 52]) {
      await wc.executeJavaScript(
        'window.fixture.store.state.settings.lyricFontSize=' + size
      );
      await wait(1800);
      const bounds = await evaluate(({ component }) => {
        const p = component().player;
        const r = p.getElement().getBoundingClientRect();
        if (Math.abs(p.getCurrentTime() - 101375) > 2)
          throw Error('Capture timeline mismatch');
        return {
          x: Math.round(r.left) + 8,
          y: Math.round(r.top) + 8,
          width: Math.round(r.width) - 16,
          height: Math.round(r.height) - 16,
        };
      });
      const image = await wc.capturePage(bounds);
      fs.writeFileSync(
        path.join(profile, 'lyrics-' + size + '.png'),
        image.toPNG()
      );
    }
    await evaluate(({ component, store }) => {
      component().player.getElement().style.background = '';
      store.state.settings.lyricFontSize = 28;
    });
    await wait(1800);
  }
  if (verify) {
    const checks = await evaluate(require('./verify-offline-view.cjs'));
    console.log(JSON.stringify(checks));
    report.checks = checks;
    fs.writeFileSync(output, JSON.stringify(report, null, 2));
  }
  wc.debugger.detach();
}
app
  .whenReady()
  .then(run)
  .catch(error => {
    console.error(error);
    app.exitCode = 1;
    process.exitCode = 1;
  })
  .finally(() => {
    if (server) server.close();
    app.quit();
  });
