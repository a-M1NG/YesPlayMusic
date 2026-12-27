// 验证保留歌词数据时的请求去重、切歌竞态与隐藏计时器，无网络依赖。
const fs = require('fs');
const path = require('path');
const assert = require('assert').strict;
const { compile, parseComponent } = require('vue-template-compiler');
const root = path.resolve(__dirname, '../..');
const page = parseComponent(
  fs.readFileSync(path.join(root, 'src/views/lyrics.vue'), 'utf8')
);
const { ast, errors } = compile(page.template.content);
assert.deepEqual(errors, []);
// 读取生产模板实际传给两个 AMLL 子组件的属性，避免测试重复实现显示条件。
function componentInputs(name) {
  function find(node) {
    if (node.tag === name) return node;
    for (const child of node.children || []) {
      const match = find(child);
      if (match) return match;
    }
  }
  const attributes = find(ast).attrsMap;
  const getter = expr =>
    new Function('vm', 'with (vm) {return (' + expr + ')}');
  const mounted = getter(attributes['v-if'] || 'true');
  const inputs = Object.entries(attributes)
    .filter(([key]) => key.startsWith(':'))
    .map(([key, expr]) => [key.slice(1), getter(expr)]);
  return vm =>
    mounted(vm)
      ? Object.fromEntries(inputs.map(([key, read]) => [key, read(vm)]))
      : null;
}
const lyricInputs = componentInputs('AmllLyricPlayer');
const backgroundInputs = componentInputs('AmllBackgroundRender');
const body = page.script.content
  .replace(/^import[\s\S]*?;\s*/gm, '')
  .replace('export default', 'return');
const settle = () => new Promise(resolve => setImmediate(resolve));
const results = [];
function fixture({
  active = true,
  deferred = false,
  empty = false,
  clock = false,
  fail = false,
  platform,
  playing = false,
  cloud = false,
  phone = false,
  tablet = false,
  landscape = false,
  split = !phone,
  reducedMotion = false,
  background = true,
} = {}) {
  const requests = [];
  let colors = 0,
    parsed = 0;
  const sends = [];
  const listeners = new Map();
  const events = new Set();
  const frames = [];
  const timers = new Map();
  let nextTimer = 1;
  function schedule(fn, ms) {
    const id = nextTimer++;
    timers.set(id, { fn, ms });
    return id;
  }
  const env = {
    viewport: {},
    setTimeout: schedule,
    clearTimeout: id => timers.delete(id),
    mapState: () => ({}),
    mapMutations: () => ({}),
    mapActions: () => ({}),
    VueSlider: {},
    FadeImage: {},
    LoadingSpinner: {},
    process: { env: { IS_ELECTRON: !!platform }, platform },
    window: {
      setTimeout: schedule,
      getComputedStyle: el => ({ borderTopLeftRadius: el.radius + 'px' }),
      requestAnimationFrame: fn => frames.push(fn),
      matchMedia: query => ({
        matches: query.includes('prefers-reduced-motion') && reducedMotion,
      }),
      require: () => ({
        ipcRenderer: {
          send: (channel, { lyric }) => sends.push({ channel, lyric }),
        },
      }),
      addEventListener: (type, fn) => listeners.set(type, fn),
      removeEventListener: (type, fn) => {
        if (listeners.get(type) === fn) listeners.delete(type);
      },
    },
    getLyricLineContent: line => line.words.map(w => w.word).join(''),
    ButtonIcon: {},
    ContextMenu: {},
    AmllLyricPlayer: {},
    AmllBackgroundRender: {},
    document: {
      fullscreenElement: null,
      addEventListener: name => events.add(name),
      removeEventListener: name => events.delete(name),
    },
    getLyric(id) {
      const request = { id };
      requests.push(request);
      if (deferred)
        return new Promise((resolve, reject) =>
          Object.assign(request, { resolve, reject })
        );
      if (fail && requests.length === 1)
        return Promise.reject(new Error('test failure'));
      return Promise.resolve({ lrc: { lyric: empty ? '' : String(id) } });
    },
    getCloudLyric(id) {
      if (!cloud) throw new Error('unexpected cloud request');
      return env.getLyric(id);
    },
    parseNeteaseLyric(data) {
      parsed++;
      return [
        {
          startTime: 0,
          words: [{ word: data.lrc?.lyric || data.yrc?.lyric }],
          translatedLyric: '',
          romanLyric: '',
        },
      ];
    },
    filterNeteaseLyric: lines => lines,
    tabletCoverGradient: require('../../src/utils/tabletCover.js')
      .tabletCoverGradient,
    Vibrant: {
      from() {
        colors++;
        return {
          build: () => ({
            result: { colors: [{ rgb: [20, 100, 189], population: 512 }] },
            getPalette: () =>
              Promise.resolve({ DarkMuted: { rgb: [0, 0, 0] } }),
          }),
        };
      },
    },
    Color: {
      rgb() {
        const color = {
          darken: () => color,
          lighten: () => color,
          rotate: () => color,
          rgb: () => color,
          string: () => '#123456',
        };
        return color;
      },
    },
    console: { debug() {} },
  };
  const options = new Function(...Object.keys(env), body)(
    ...Object.values(env)
  );
  const vm = {
    active,
    showLyrics: true,
    isPhone: phone,
    isTablet: tablet,
    isLandscape: landscape,
    isCompact: phone,
    coarsePointer: phone || tablet,
    lyricsSplit: split,
    rootFontSize: 16,
    $nextTick: fn => Promise.resolve().then(fn),
    $refs: {},
    $set: (obj, key, value) => {
      obj[key] = value;
    },
    settings: {
      lyricsBackground: background,
      showLyricsTime: clock,
      amllEnableWordLevel: true,
      amllEnableBlur: true,
      amllEnableScale: true,
      amllEnableSpring: true,
    },
    player: {
      playing,
      position: 0,
      seek() {
        return this.position;
      },
      currentTrack: {
        id: 1,
        pc: cloud ? {} : null,
        cd: null,
        ar: [{ name: 'test' }],
        al: { picUrl: 'cover1' },
      },
    },
    $store: { state: { data: { user: { userId: 1 } } } },
    _isDestroyed: false,
  };
  for (const [name, method] of Object.entries(options.methods))
    vm[name] = method.bind(vm);
  Object.assign(vm, options.data.call(vm));
  // 用组件自己的计算属性判定封面、歌词面板、分栏及后台状态。
  for (const [name, getter] of Object.entries(options.computed)) {
    if (typeof getter === 'function')
      Object.defineProperty(vm, name, { get: () => getter.call(vm) });
  }
  const visibility = value => {
    vm.active = value;
    options.watch.active.call(vm, value);
  };
  let pane = vm.mobilePane;
  Object.defineProperty(vm, 'mobilePane', {
    get: () => pane,
    set(next) {
      if (next === pane) return;
      const previous = vm.lyricPanelVisible;
      pane = next;
      if (vm.lyricPanelVisible !== previous)
        options.watch.lyricPanelVisible.call(vm, vm.lyricPanelVisible);
      options.watch.mobilePane.call(vm, pane);
    },
  });
  const track = (id, picUrl = 'cover' + id) => {
    const previous = vm.currentTrack;
    vm.player.currentTrack = { ...previous, id, al: { picUrl } };
    options.watch.currentTrack.call(vm, vm.currentTrack, previous);
  };
  const destroy = () => {
    options.beforeDestroy.call(vm);
    vm._isDestroyed = true;
  };
  options.created.call(vm);
  return {
    vm,
    timers,
    async frame() {
      await settle();
      for (const callback of frames.splice(0)) callback();
      await settle();
    },
    fireTimer(id) {
      const entry = timers.get(id);
      assert.ok(entry, '计时器应当仍在等待');
      timers.delete(id);
      entry.fn();
    },
    requests,
    visibility,
    landscape(value) {
      vm.isLandscape = value;
      options.watch.tabletPortrait.call(vm);
    },
    track,
    destroy,
    events,
    colors: () => colors,
    parsed: () => parsed,
    listeners,
    sends,
    playing(value) {
      vm.player.playing = value;
      options.watch['player.playing'].call(vm, value);
    },
  };
}
// 用可手动完成的图像请求和浏览器动画，复现连续换歌、暂停和页面隐藏。
function backgroundFixture({ visible = true, playing = true } = {}) {
  const source = parseComponent(
    fs.readFileSync(
      path.join(root, 'src/components/AmllBackgroundRender.vue'),
      'utf8'
    )
  ).script.content;
  const renderers = [],
    loads = [];
  let now = 50;
  const background = {
    new() {
      const gl = { paused: false, frameTime: 333 };
      const element = {
        style: {},
        animate(frames, options) {
          return {
            frames,
            options,
            paused: false,
            pause() {
              this.paused = true;
            },
            play() {
              this.paused = false;
            },
            cancel() {
              this.cancelled = true;
            },
          };
        },
      };
      const renderer = {
        getRenderer: () => gl,
        getElement: () => element,
        setFPS() {},
        setRenderScale() {},
        setHasLyric() {},
        resume() {
          gl.paused = false;
        },
        pause() {
          gl.paused = true;
        },
        dispose() {
          gl.disposed = true;
        },
        setAlbum(album) {
          if (!album) {
            gl.cancelled = true;
            return Promise.resolve();
          }
          return new Promise(resolve =>
            loads.push({
              album,
              finish(success = true) {
                if (success) gl.lastImageData = { album };
                resolve();
              },
            })
          );
        },
      };
      renderers.push(renderer);
      return renderer;
    },
  };
  const options = new Function(
    'BackgroundRender',
    'MeshGradientRenderer',
    'performance',
    source
      .replace(/^import[\s\S]*?;\s*/gm, '')
      .replace('export default', 'return')
  )(background, {}, { now: () => now });
  const vm = {
    visible,
    playing,
    album: 'one',
    $refs: { host: { appendChild() {} } },
    $nextTick: fn => fn(),
  };
  for (const [name, fn] of Object.entries(options.methods))
    vm[name] = fn.bind(vm);
  options.created.call(vm);
  options.mounted.call(vm);
  const update = (key, value) => {
    vm[key] = value;
    options.watch[key].call(vm, value);
  };
  return {
    vm,
    renderers,
    loads,
    update,
    clock: t => (now = t),
    destroy() {
      options.beforeDestroy.call(vm);
      vm._isDestroyed = true;
    },
  };
}

async function check(name, fn) {
  await fn();
  results.push(name);
  console.log('通过  ' + name);
}
function prepareHero(vm) {
  const rect = (left, top, width, radius) => ({
    radius,
    getBoundingClientRect: () => ({ left, top, width, height: width }),
  });
  const calls = [];
  Object.assign(vm.$refs, {
    coverArt: rect(50, 120, 240, 18),
    topbarCover: rect(12, 14, 48, 9),
    heroLayer: rect(50, 120, 240, 18),
    heroImage: { complete: true, naturalWidth: 1024 },
    amllLyricPlayer: {
      player: {},
      lines: vm.lyricToShow,
      alignForHero: frames => calls.push(['align', frames]),
      setOption: (name, value) => calls.push([name, value]),
    },
  });
  return calls;
}

async function main() {
  await check(
    '手机封面面板仅保留歌词数据，重新进入歌词面板复用原有歌词',
    async () => {
      const f = fixture({
        phone: true,
        reducedMotion: true,
        background: 'amll',
      });
      try {
        const { vm } = f;
        await settle();
        assert.ok(vm.lyric.length);
        assert.equal(lyricInputs(vm), null);
        assert.equal(vm.showGradientBackground, true);
        assert.equal(f.colors(), 1);
        assert.equal(backgroundInputs(vm), null);
        await vm.switchPane('lyric');
        const visible = lyricInputs(vm);
        assert.equal(visible.disabled, false);
        assert.equal(visible['page-closed'], false);
        vm.$refs.amllLyricPlayer = { lines: visible.lines };
        await vm.switchPane('cover');
        const hidden = lyricInputs(vm);
        assert.equal(hidden.disabled, true);
        assert.equal(hidden['page-closed'], true);
        assert.equal(hidden.lines, visible.lines);
        f.visibility(false);
        f.visibility(true);
        assert.equal(lyricInputs(vm).lines, visible.lines);
        f.track(2);
        await settle();
        assert.equal(lyricInputs(vm), null);
        await vm.switchPane('lyric');
        assert.equal(lyricInputs(vm).lines[0].words[0].word, '2');
        assert.equal(f.requests.length, 2);
      } finally {
        f.destroy();
      }
    }
  );
  await check(
    '手机和平板普通模式保持 60 FPS，节能模式与高画质设置分别生效',
    async () => {
      for (const device of [
        { phone: true },
        { tablet: true, landscape: true },
      ]) {
        const f = fixture({ ...device, reducedMotion: true });
        try {
          const { vm } = f;
          await settle();
          if (!vm.lyricsSplit) await vm.switchPane('lyric');
          const normal = lyricInputs(vm);
          assert.equal(normal.fps, 60);
          assert.equal(normal['enable-spring'], true);
          assert.equal(normal['enable-scale'], true);
          assert.equal(normal['enable-blur'], true);
          vm.settings.lowResourceMode = true;
          assert.equal(lyricInputs(vm).fps, 30);
          assert.equal(lyricInputs(vm)['enable-blur'], false);
          vm.settings.highQualityMode = true;
          assert.equal(lyricInputs(vm).fps, 60);
          assert.equal(lyricInputs(vm)['enable-blur'], true);
        } finally {
          f.destroy();
        }
      }
    }
  );
  await check('分栏布局保留歌词，背景可见性与播放状态彼此独立', async () => {
    const f = fixture({ split: true, playing: true, background: 'amll' });
    try {
      const { vm } = f;
      await settle();
      assert.equal(lyricInputs(vm).disabled, false);
      vm.$refs.amllLyricPlayer = { lines: vm.lyricToShow };
      f.visibility(false);
      assert.equal(lyricInputs(vm).disabled, true);
      assert.equal(lyricInputs(vm)['page-closed'], false);
      assert.equal(backgroundInputs(vm).visible, false);
      assert.equal(backgroundInputs(vm).playing, true);
      f.playing(false);
      f.visibility(true);
      assert.equal(backgroundInputs(vm).visible, true);
      assert.equal(backgroundInputs(vm).playing, false);
      assert.equal(lyricInputs(vm).disabled, false);
      assert.equal(f.requests.length, 1);
    } finally {
      f.destroy();
    }
  });
  await check(
    'Hero 等到歌词定位后开始飞行，交接结束恢复用户的弹簧设置',
    async () => {
      const f = fixture({ phone: true });
      try {
        const { vm } = f;
        await settle();
        const calls = prepareHero(vm);
        const transition = vm.switchPane('lyric');
        assert.equal(vm.heroRunning, true);
        assert.equal(vm.hero.style.borderRadius, '18px');
        await f.frame();
        assert.deepEqual(calls, []);
        assert.equal(vm.heroFlying, false);
        await f.frame();
        assert.deepEqual(calls, [['align', 20]]);
        assert.equal(vm.heroFlying, false);
        await transition;
        await f.frame();
        assert.equal(vm.heroFlying, true);
        assert.equal(
          vm.hero.style.transform,
          'translate3d(-38px, -106px, 0) scale(0.2)'
        );
        assert.equal(vm.hero.style.borderRadius, '45px');
        const target = vm.$refs.heroLayer;
        vm.onHeroTransitionEnd({ target, propertyName: 'border-radius' });
        assert.equal(vm.heroRunning, true);
        vm.onHeroTransitionEnd({ target, propertyName: 'transform' });
        assert.equal(vm.heroRunning, false);
        assert.equal(vm.heroSettling, true);
        vm.settings.amllEnableSpring = false;
        f.fireTimer(vm.lyricSpringRestoreTimer);
        assert.deepEqual(calls[1], ['setEnableSpring', false]);
        f.fireTimer(vm.heroSettleTimer);
        assert.equal(vm.heroSettling, false);
      } finally {
        f.destroy();
      }
      assert.equal(f.timers.size, 0);
    }
  );
  await check(
    'Hero 展开沿用大图分辨率，圆角平滑变化，过期回调不会结束新动画',
    async () => {
      const f = fixture({ tablet: true, split: false });
      try {
        const { vm } = f;
        await settle();
        prepareHero(vm);
        const animations = [];
        vm.$refs.heroLayer.animate = (frames, timing) => {
          const animation = {
            frames,
            timing,
            cancel() {
              this.cancelled = true;
            },
          };
          animations.push(animation);
          return animation;
        };
        const enter = vm.switchPane('lyric');
        await f.frame();
        await f.frame();
        await enter;
        await f.frame();
        const oldFinish = animations[0].onfinish;
        vm.cancelHero();
        assert.equal(animations[0].cancelled, true);
        await vm.switchPane('cover');
        assert.equal(vm.hero.style.width, '240px');
        assert.equal(vm.hero.style.borderRadius, '45px');
        await f.frame();
        oldFinish();
        assert.equal(vm.heroFlying, true);
        const animation = animations[1];
        assert.equal(animation.timing.duration, 420);
        for (const { offset, transform, borderRadius } of animation.frames) {
          const scale = Number(transform.match(/scale\(([^)]+)\)/)[1]);
          assert.ok(
            Math.abs(parseFloat(borderRadius) * scale - (9 + 9 * offset)) < 0.01
          );
        }
        animation.onfinish();
        assert.equal(vm.heroRunning, false);
        assert.equal(animation.cancelled, true);
        vm.$refs.heroImage.naturalWidth = 0;
        await vm.switchPane('lyric');
        assert.equal(vm.heroRunning, false);
        assert.equal(vm.mobilePane, 'lyric');
      } finally {
        f.destroy();
      }
    }
  );
  await check(
    '歌词定位期间隐藏页面时跳过延迟回调，减少动态效果时不创建 Hero 图层',
    async () => {
      const f = fixture({ phone: true, reducedMotion: true });
      try {
        const { vm } = f;
        await settle();
        const calls = prepareHero(vm);
        await vm.switchPane('lyric');
        assert.equal(vm.heroRunning, false);
        assert.equal(vm.hero, null);
        await f.frame();
        f.visibility(false);
        await f.frame();
        await vm.lyricAlignPromise;
        assert.deepEqual(calls, []);
        assert.equal(vm.lyricSpringRestoreTimer, 0);
      } finally {
        f.destroy();
      }
    }
  );
  await check(
    '歌词拖动切换控制栏，封面控件上的滑动不会误关歌词页',
    async () => {
      const f = fixture({ phone: true, reducedMotion: true });
      try {
        const { vm } = f;
        await vm.switchPane('lyric');
        const touch = (clientY, control = false) => ({
          touches: [{ clientX: 10, clientY }],
          target: { closest: () => control },
        });
        vm.onLyricTouchStart(touch(100));
        vm.onLyricTouchMove(touch(170));
        assert.equal(vm.controlsVisible, true);
        const timer = vm.controlsHideTimer;
        vm.onLyricTouchMove(touch(40));
        assert.equal(vm.controlsVisible, false);
        assert.equal(f.timers.has(timer), false);
        vm.onLyricTouchEnd(touch(40));
        await vm.switchPane('cover');
        let closed = 0;
        vm.toggleLyrics = () => closed++;
        vm.onCoverTouchStart(touch(10, true));
        vm.onCoverTouchEnd(touch(130));
        assert.equal(closed, 0);
        vm.onCoverTouchStart(touch(10));
        vm.onCoverTouchEnd(touch(130));
        assert.equal(closed, 1);
      } finally {
        f.destroy();
      }
    }
  );

  await check(
    '同曲目反复隐藏/恢复保留歌词引用、类型与配色，不重复请求',
    async () => {
      const f = fixture();
      try {
        await settle();
        const lines = f.vm.lyric;
        f.vm.lyricType = 'romaPronunciation';
        for (let i = 0; i < 5; i++) {
          f.visibility(false);
          f.visibility(true);
          await settle();
        }
        assert.equal(f.requests.length, 1);
        assert.equal(f.colors(), 1);
        assert.equal(f.vm.lyric, lines);
        assert.equal(f.vm.lyricType, 'romaPronunciation');
      } finally {
        f.destroy();
      }
    }
  );
  await check('无歌词成功结果不在恢复窗口时重复请求', async () => {
    const f = fixture({ empty: true });
    try {
      await settle();
      f.visibility(false);
      f.visibility(true);
      await settle();
      assert.equal(f.requests.length, 1);
      assert.equal(f.vm.lyric.length, 0);
    } finally {
      f.destroy();
    }
  });
  await check('恢复时复用同曲目尚未完成的请求', async () => {
    const f = fixture({ deferred: true });
    try {
      f.visibility(false);
      f.visibility(true);
      assert.equal(f.requests.length, 1);
      f.requests[0].resolve({ lrc: { lyric: 'first' } });
      await settle();
      assert.equal(f.vm.lyric[0].words[0].word, 'first');
    } finally {
      f.destroy();
    }
  });
  await check(
    '隐藏期间切歌不发请求；旧响应失效，恢复只请求当前曲目',
    async () => {
      const f = fixture({ deferred: true });
      try {
        f.visibility(false);
        f.track(2);
        assert.equal(f.requests.length, 1);
        f.requests[0].resolve({ lrc: { lyric: 'old' } });
        await settle();
        assert.equal(f.vm.lyric.length, 0);
        f.visibility(true);
        assert.equal(f.requests.length, 2);
        assert.equal(f.requests[1].id, 2);
        f.requests[1].resolve({ lrc: { lyric: 'new' } });
        await settle();
        assert.equal(f.vm.lyric[0].words[0].word, 'new');
      } finally {
        f.destroy();
      }
    }
  );
  await check('网络失败后恢复可重试，成功后不再重复请求', async () => {
    const f = fixture({ fail: true });
    try {
      await settle();
      f.visibility(false);
      f.visibility(true);
      await settle();
      assert.equal(f.requests.length, 2);
      assert.equal(f.vm.lyricLoaded, true);
      f.visibility(false);
      f.visibility(true);
      await settle();
      assert.equal(f.requests.length, 2);
    } finally {
      f.destroy();
    }
  });
  await check('初始隐藏不请求歌词或配色；显示后才加载', async () => {
    const f = fixture({ active: false });
    try {
      assert.equal(f.requests.length, 0);
      assert.equal(f.colors(), 0);
      f.visibility(true);
      await settle();
      assert.equal(f.requests.length, 1);
      assert.equal(f.colors(), 1);
    } finally {
      f.destroy();
    }
  });
  await check('隐藏停止时钟且不接管 F11，销毁解绑所有监听', async () => {
    const f = fixture({ clock: true });
    try {
      assert.ok(f.vm.timer);
      f.visibility(false);
      assert.equal(f.vm.timer, null);
      f.vm.handleFullscreenKey({
        key: 'F11',
        preventDefault() {
          throw new Error('hidden F11 intercepted');
        },
      });
      f.visibility(true);
      assert.ok(f.vm.timer);
    } finally {
      f.destroy();
    }
    assert.equal(f.events.size, 0);
  });
  await check('销毁后到达的歌词结果不能写回', async () => {
    const f = fixture({ deferred: true });
    f.destroy();
    f.requests[0].resolve({ lrc: { lyric: 'late' } });
    await settle();
    assert.equal(f.vm.lyric.length, 0);
  });
  await check(
    'Windows 原生可见性优先，macOS 与网页保留页面隐藏判断',
    async () => {
      const appScript = parseComponent(
        fs.readFileSync(path.join(root, 'src/App.vue'), 'utf8')
      ).script.content;
      const start = appScript.indexOf('    handleVisibilityChange() {');
      const end = appScript.indexOf('    handleKeydown(', start);
      const method = appScript.slice(start, end);
      const visibility = (platform, isElectron, nativeVisible, hidden) => {
        const options = new Function(
          'window',
          'document',
          'return {' + method + '};'
        )({ require: () => ({ platform: () => platform }) }, { hidden });
        const vm = { isElectron, nativeWindowVisible: nativeVisible };
        options.handleVisibilityChange.call(vm);
        return vm.windowVisible;
      };
      assert.equal(visibility('win32', true, true, true), true);
      assert.equal(visibility('win32', true, false, false), false);
      assert.equal(visibility('darwin', true, true, true), false);
      assert.equal(visibility('darwin', true, false, false), false);
      assert.equal(visibility('darwin', true, true, false), true);
      assert.equal(visibility('browser', false, true, true), false);
      assert.equal(visibility('browser', false, true, false), true);
    }
  );
  await check(
    '隐藏期间到达的歌词只缓存数据，已有视图保留原有投影',
    async () => {
      const f = fixture({ deferred: true });
      try {
        f.visibility(false);
        f.requests[0].resolve({ lrc: { lyric: 'current' } });
        await settle();
        assert.equal(f.vm.lyric.length, 1);
        assert.equal(f.vm.suspendedLines, null);
        f.visibility(true);
        assert.equal(f.requests.length, 1);
        const shown = f.vm.lyric.slice();
        f.vm.$refs.amllLyricPlayer = { lines: shown };
        f.visibility(false);
        assert.equal(f.vm.suspendedLines, shown);
        f.track(2);
        assert.equal(f.vm.suspendedLines, null);
        assert.equal(f.vm.lyric.length, 0);
      } finally {
        f.destroy();
      }
    }
  );
  await check(
    '普通与云盘歌词在解析之前丢弃过期结果，同一曲目再次请求也有效',
    async () => {
      for (const cloud of [false, true]) {
        const f = fixture({ deferred: true, cloud });
        try {
          f.track(2);
          f.track(1);
          f.requests[0].resolve(
            cloud ? { lrc: 'old' } : { lrc: { lyric: 'old' } }
          );
          f.requests[1].resolve(
            cloud ? { lrc: 'late' } : { lrc: { lyric: 'late' } }
          );
          await settle();
          assert.equal(f.parsed(), 0);
          f.requests[2].resolve(
            cloud ? { lrc: 'new' } : { yrc: { lyric: 'new' } }
          );
          await settle();
          assert.equal(f.parsed(), 1);
          assert.equal(f.vm.lyric[0].words[0].word, 'new');
        } finally {
          f.destroy();
        }
      }
    }
  );
  await check(
    '仅 macOS 有歌词且播放时轮询 Touch Bar，暂停跳转也会更新',
    async () => {
      for (const platform of ['win32', 'linux', 'darwin']) {
        const f = fixture({ platform, playing: true });
        try {
          await settle();
          if (platform !== 'darwin') {
            assert.equal(f.vm.touchBarLyricsTimer, null);
            assert.equal(f.sends.length, 0);
            continue;
          }
          assert.ok(f.vm.touchBarLyricsTimer);
          const lines = Array.from({ length: 500 }, (_, i) => ({
            startTime: 1000 * Math.floor(i / 2),
            words: [{ word: 'row' + i }],
          }));
          f.vm.setLyric(lines);
          const last = () => f.sends[f.sends.length - 1].lyric;
          assert.equal(last(), 'row1');
          f.visibility(false);
          f.vm.player.position = 247;
          f.vm.updateTouchBar();
          assert.equal(last(), 'row495');
          const count = f.sends.length;
          f.vm.updateTouchBar();
          assert.equal(f.sends.length, count);
          f.playing(false);
          assert.equal(f.vm.touchBarLyricsTimer, null);
          f.vm.player.position = 0;
          f.listeners.get('ypm-lyric-seek')();
          assert.equal(last(), 'row1');
          f.vm.setLyric([{ startTime: 0, words: [{ word: 'different' }] }]);
          assert.equal(last(), 'different');
          f.playing(true);
          f.vm.setLyric([]);
          assert.equal(f.vm.touchBarLyricsTimer, null);
          assert.equal(last(), '');
        } finally {
          f.destroy();
        }
        assert.equal(f.listeners.size, 0);
      }
    }
  );
  await check(
    '进度读取不唤醒歌词，等待实际完成跳转，忽略旧音源通知',
    async () => {
      const source = fs.readFileSync(
        path.join(root, 'src/utils/Player.js'),
        'utf8'
      );
      const start = source.indexOf('  seek(time = null');
      const end = source.indexOf('  mute() {', start);
      const syncStart = source.indexOf('  _syncProgress() {');
      const syncEnd = source.indexOf('  _setIntervals() {', syncStart);
      const events = [];
      const saved = [];
      const vm = new Function(
        'window',
        'isCreateMpris',
        'localStorage',
        'return {' +
          source.slice(syncStart, syncEnd) +
          ',' +
          source.slice(start, end) +
          '}'
      )({ dispatchEvent: e => events.push(e.type) }, false, {
        setItem: (_, time) => saved.push(time),
      });
      let finish;
      let position = 8;
      vm._progress = position;
      vm._howler = {
        once(type, fn) {
          assert.equal(type, 'seek');
          finish = fn;
        },
        seek() {
          return position;
        },
      };
      vm.seek(null, false);
      assert.equal(finish, undefined);
      vm.seek(0);
      assert.deepEqual(events, []);
      assert.deepEqual(saved, []);
      position = 0;
      finish();
      assert.equal(vm._progress, 0);
      assert.deepEqual(saved, [0]);
      assert.deepEqual(events, ['ypm-lyric-seek']);
      vm.seek(4);
      vm._howler = null;
      finish();
      assert.deepEqual(saved, [0]);
      assert.equal(events.length, 1);
    }
  );
  await check(
    '背景初始隐藏不占用画布，过渡期间只获取最新待切换封面',
    async () => {
      const f = backgroundFixture({ visible: false });
      assert.equal(f.renderers.length, 0);
      f.update('visible', true);
      f.loads[0].finish();
      await settle();
      assert.equal(f.vm.fades.length, 2);
      for (const animation of f.vm.fades)
        assert.deepEqual(animation.options, { duration: 600, easing: 'ease' });
      f.update('album', 'two');
      f.update('album', 'three');
      assert.equal(f.loads.length, 1);
      f.vm.fades[0].onfinish();
      assert.deepEqual(
        f.loads.map(r => r.album),
        ['one', 'three']
      );
      assert.equal(f.renderers.length, 2);
      f.destroy();
    }
  );
  await check(
    '隐藏期间同时停止两个画布和淡入淡出，恢复时保留动画相位',
    async () => {
      const f = backgroundFixture();
      f.loads[0].finish();
      await settle();
      f.vm.fades[0].onfinish();
      f.update('album', 'two');
      f.loads[1].finish();
      await settle();
      const states = f.renderers.map(r => r.getRenderer());
      assert.ok(states.every(gl => !gl.paused));
      f.update('visible', false);
      assert.ok(states.every(gl => gl.paused));
      assert.ok(f.vm.fades.every(a => a.paused));
      f.clock(9999);
      f.update('visible', true);
      assert.ok(f.vm.fades.every(a => !a.paused));
      for (const gl of states) {
        assert.equal(gl.lastTickTime, 9999);
        assert.equal(gl.lastFrameTime, 9999);
        assert.equal(gl.frameTime, 333);
        assert.equal(gl.paused, false);
      }
      f.vm.fades[0].onfinish();
      assert.equal(f.vm.standby.getRenderer().paused, true);
      assert.equal(f.vm.active.getRenderer().paused, false);
      f.destroy();
    }
  );
  await check(
    '暂停时可见画布完成换歌过渡，隐藏会取消未完成的封面请求',
    async () => {
      const f = backgroundFixture({ playing: false });
      f.update('visible', false);
      assert.ok(f.vm.standby.getRenderer().cancelled);
      f.update('album', 'two');
      f.update('album', 'three');
      f.loads[0].finish();
      await settle();
      assert.equal(f.loads.length, 1);
      assert.equal(f.vm.fades.length, 0);
      f.update('visible', true);
      assert.equal(f.loads[1].album, 'three');
      f.loads[1].finish();
      await settle();
      assert.equal(f.vm.standby.getRenderer().paused, false);
      f.vm.fades[0].onfinish();
      assert.equal(f.vm.activeAlbum, 'three');
      assert.ok(f.renderers.every(r => r.getRenderer().paused));
      f.destroy();
    }
  );
  await check(
    '快速切歌忽略过期封面，加载失败保留当前画面，销毁释放动画和画布',
    async () => {
      const f = backgroundFixture();
      f.update('album', 'two');
      f.loads[0].finish();
      await settle();
      assert.equal(f.vm.fades.length, 0);
      f.loads[1].finish();
      await settle();
      f.vm.fades[0].onfinish();
      f.update('album', 'bad');
      f.loads[2].finish(false);
      await settle();
      assert.equal(f.vm.fades.length, 0);
      assert.equal(f.vm.activeAlbum, 'two');
      f.update('album', 'next');
      f.loads[3].finish();
      await settle();
      const animations = f.vm.fades;
      f.destroy();
      assert.ok(animations.every(a => a.cancelled));
      assert.ok(f.renderers.every(r => r.getRenderer().disposed));
    }
  );
  await check(
    '平板竖屏按封面主色显示渐变，快速旋转复用取色并取消过期配色',
    async () => {
      const f = fixture({ tablet: true, split: false });
      try {
        const { vm } = f;
        await settle();
        f.fireTimer(vm.gradientSwapTimer);
        const portrait = vm.currentBackground;
        assert.match(portrait, /^linear-gradient\(135deg/);
        f.landscape(true);
        assert.ok(vm.gradientSwapTimer);
        f.landscape(false);
        assert.equal(vm.gradientSwapTimer, null);
        assert.equal(vm.currentBackground, portrait);
        vm.gradientFadeEndTime = 0;
        f.landscape(true);
        f.fireTimer(vm.gradientSwapTimer);
        assert.match(vm.currentBackground, /^linear-gradient\(to top left/);
        assert.equal(f.colors(), 1);
      } finally {
        f.destroy();
      }
    }
  );
  await check(
    '同一张封面复用配色与加载状态，后台切歌只加载最终封面',
    async () => {
      const f = fixture();
      try {
        assert.equal(f.vm.imageUrl, 'cover1?param=1024y1024');
        f.vm.onCoverLoad(f.vm.imageUrl);
        f.track(2, 'cover1');
        await settle();
        assert.equal(f.colors(), 1);
        assert.equal(f.vm.coverLoading, false);
        f.visibility(false);
        f.track(3);
        f.track(4);
        assert.equal(f.vm.imageUrl, 'cover1?param=1024y1024');
        assert.equal(f.colors(), 1);
        f.visibility(true);
        assert.equal(f.vm.imageUrl, 'cover4?param=1024y1024');
        assert.equal(f.colors(), 2);
        f.vm.onCoverLoad('cover1?param=1024y1024');
        assert.equal(f.vm.coverLoading, true);
        f.vm.onCoverLoad(f.vm.imageUrl);
        assert.equal(f.vm.coverLoading, false);
      } finally {
        f.destroy();
      }
    }
  );
  console.log('\n合计 ' + results.length + ' 项，失败 0 项');
}
main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
