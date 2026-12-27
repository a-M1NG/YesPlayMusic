// node tools/amll/verify-controlled-player-time.mjs
// 在真实 Vue 2 组件上驱动合成帧时钟。核心内部的遮罩绘制另由浏览器探针核对。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const Vue = require('vue');
const { parseComponent } = require('vue-template-compiler');
const source = fs.readFileSync(
  new URL('../../src/components/AmllLyricPlayer.vue', import.meta.url),
  'utf8'
);
const body = parseComponent(source)
  .script.content.replace(/^import .*$/gm, '')
  .replace('export default', 'return');
const plainLines = [
  {
    startTime: 0,
    endTime: 2000,
    words: [{ startTime: 0, endTime: 2000, word: '整行' }],
  },
];
const wordLines = [
  {
    startTime: 0,
    endTime: 2000,
    words: [
      { startTime: 0, endTime: 1000, word: '逐' },
      { startTime: 1000, endTime: 2000, word: '字' },
    ],
  },
];

class Element extends EventTarget {
  style = {
    transition: '',
    writes: 0,
    getPropertyValue(key) {
      return this[key] || '';
    },
    setProperty(key, value) {
      this.writes++;
      this[key] = value;
    },
  };
  reads = 0;
  isConnected = false;
  get offsetHeight() {
    this.reads++;
    return 100;
  }
  appendChild(el) {
    el.parentElement = this;
    el.isConnected = true;
  }
}
class Observer {
  elements = new Set();
  constructor(callback) {
    this.callback = callback;
  }
  observe(el) {
    this.elements.add(el);
  }
  unobserve(el) {
    this.elements.delete(el);
  }
  disconnect() {
    this.elements.clear();
  }
}

// 每次 mount 都拥有独立的事件源和计时器，模拟 Vue 的异步属性更新与组件销毁。
function mount(t, props = {}, legacy = false) {
  const frames = new Map(),
    timers = new Map();
  let seq = 0,
    wall = 0;
  const media = { time: 0, samples: 0 };
  const win = new EventTarget();
  const pointer = new EventTarget();
  pointer.matches = false;
  win.matchMedia = () => pointer;
  win.setTimeout = (fn, ms) => {
    timers.set(++seq, { fn, ms });
    return seq;
  };
  const host = new Element();
  const dots = new Element();
  dots.isConnected = true;
  const snapshot = { scrollToIndex: 0 };
  const writes = [];
  const stylePrototype = {
    setProperty: (name, value) => writes.push([name, value]),
  };
  class Player extends EventTarget {
    constructor() {
      super();
      this.element.style = Object.create(stylePrototype);
    }
    supportsFrameInvalidation = !legacy;
    element = new Element();
    lyricGroupElementMap = new WeakMap();
    currentLyricGroups = [];
    scrollEngine = { isInteracting: false, offset: 0 };
    scrollState = {};
    times = [];
    updates = [];
    layouts = [];
    rebuilds = 0;
    timelineController = { getSnapshot: () => snapshot };
    interludeDots = {
      getElement: () => dots,
      phase: 'idle',
      clears: 0,
      clearInterlude: () => this.interludeDots.clears++,
    };
    getElement() {
      return this.element;
    }
    setAlignAnchor(v) {
      this.anchor = v;
    }
    setAlignPosition(v) {
      this.position = v;
    }
    setEnableSpring(v) {
      this.spring = v;
    }
    getEnableSpring() {
      return this.spring;
    }
    setEnableBlur(v) {
      this.blur = v;
    }
    setEnableScale(v) {
      this.scale = v;
    }
    setHidePassedLines(v) {
      this.hidePassed = v;
    }
    setWordFadeWidth(v) {
      this.fade = v;
    }
    setLyricLines(lines, time) {
      this.lines = lines;
      this.rebuildLyricView(time);
    }
    rebuildLyricView(time) {
      this.rebuilds++;
      this.initialTime = time;
      this.update(0);
    }
    setCurrentTime(time, seek) {
      this.times.push([time, seek]);
      snapshot.activeInterlude =
        time >= 2000 && time < 4000
          ? { startTime: 2000, endTime: 4000 }
          : undefined;
    }
    update(delta) {
      this.updates.push(delta);
      if (legacy)
        this.element.style.setProperty(
          '--amll-player-time',
          this.times.at(-1)?.[0]
        );
    }
    calcLayout(reason) {
      this.layouts.push(reason);
      if (!legacy) this.onLayoutInvalidated?.();
    }
    resetScroll() {
      this.scrollEngine.offset = 0;
    }
    onResize() {}
    pause() {
      this.playing = false;
    }
    resume() {
      this.playing = true;
    }
    dispose() {
      this.disposed = true;
    }
  }
  const Env = new Function(
    'LyricPlayer',
    'window',
    'ResizeObserver',
    'MutationObserver',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'clearTimeout',
    'performance',
    body
  );
  const options = Env(
    Player,
    win,
    Observer,
    Observer,
    fn => {
      frames.set(++seq, fn);
      return seq;
    },
    id => frames.delete(id),
    id => timers.delete(id),
    { now: () => wall }
  );
  const Component = Vue.extend(options);
  const vm = new Component({
    propsData: {
      lines: wordLines,
      timeSource: () => {
        media.samples++;
        return media.time;
      },
      ...props,
    },
  });
  vm.$refs.host = host;
  options.mounted.call(vm);
  const player = vm.player;
  t.after(() => vm.$destroy());
  function frame(step = 1000 / 60) {
    wall += step;
    assert.ok(frames.size <= 1, '只允许有一个待执行的帧回调');
    const pending = [...frames.values()];
    frames.clear();
    for (const fn of pending) fn(wall);
  }
  function tick(n = 1, step = 1000 / 60, advance = false) {
    for (let i = 0; i < n; i++) {
      if (advance) media.time = wall + step;
      frame(step);
    }
  }
  function idle() {
    tick(8);
    assert.equal(frames.size, 0);
    assert.equal(vm.frameId, 0);
  }
  async function change(changes) {
    Object.assign(vm.$props, changes);
    await Vue.nextTick();
    await Vue.nextTick();
  }
  function seek(time) {
    media.time = time;
    win.dispatchEvent(new Event('ypm-lyric-seek'));
  }
  function insert(el = new Element(), group = {}) {
    player.lyricGroupElementMap.set(el, group);
    if (!legacy) player.onGroupMounted(el);
    player.element.appendChild(el);
    if (legacy)
      vm.legacyMounts.callback([{ addedNodes: [el], removedNodes: [] }]);
    return el;
  }
  return {
    vm,
    player,
    media,
    dots,
    win,
    pointer,
    host,
    writes,
    timers,
    frames,
    tick,
    idle,
    change,
    seek,
    insert,
  };
}

for (const [hz, fps] of [
  [60, 60],
  [120, 60],
  [144, 60],
  [120, 30],
]) {
  test('屏幕 ' + hz + ' Hz、目标 ' + fps + ' FPS 的实际采样和时间推送', t => {
    const { player, media, tick } = mount(t, { playing: true, fps });
    const initial = media.samples;
    tick(hz * 8, 1000 / hz, true);
    assert.equal(player.times.length, 8 * fps);
    assert.equal(media.samples - initial, 8 * fps);
    assert.equal(player.updates.length, 8 * fps + 1);
    assert.equal(player.times[0][0], Math.round(1000 / hz));
    assert.ok(Math.abs(player.times.at(-1)[0] - 8000) < 1000 / fps);
  });
}
test('普通歌词与逐字歌词由核心驱动，组件不拦截样式写入', async t => {
  const { player, change, tick } = mount(t, {
    playing: true,
    lines: plainLines,
  });
  tick(6);
  assert.equal(Object.hasOwn(player.element.style, 'setProperty'), false);
  await change({ lines: wordLines });
  tick(6);
  assert.equal(player.rebuilds, 2);
  assert.equal(player.times.length, 12);
  assert.equal(player.updates.length, 14, '每批歌词只执行核心内部的首次更新');
});
test('暂停空闲后没有帧回调或时间采样，恢复播放后立即刷新', async t => {
  const { idle, player, media, tick, change, frames } = mount(t);
  idle();
  const samples = media.samples;
  const updates = player.updates.length;
  tick(120);
  assert.equal(media.samples, samples);
  assert.equal(player.updates.length, updates);
  await change({ playing: true });
  tick(5, 1000 / 60, true);
  assert.equal(player.playing, true);
  assert.equal(player.updates.length, updates + 5);
  await change({ playing: false });
  idle();
  assert.equal(frames.size, 0);
});
test('暂停时连续跳转合并为一次，第一帧同步间奏，重复通知不重新排版', t => {
  const { idle, seek, tick, player, frames } = mount(t);
  idle();
  seek(1000);
  seek(2100);
  seek(2150);
  assert.equal(frames.size, 1);
  tick();
  assert.deepEqual(player.times.at(-1), [2150, true]);
  assert.equal(player.interludeDots.clears, 1);
  assert.equal(player.layouts.at(-1), 'playback-tick');
  seek(2150);
  idle();
  assert.equal(player.interludeDots.clears, 1);
  seek(2900);
  idle();
  assert.equal(player.interludeDots.clears, 2);
  seek(500);
  idle();
  seek(2900);
  idle();
  assert.equal(player.interludeDots.clears, 3);
});
test('恢复播放、再次暂停和更换歌曲后重算当前间奏', async t => {
  const { idle, seek, tick, player, change } = mount(t);
  seek(2500);
  idle();
  await change({ playing: true });
  tick();
  await change({ playing: false });
  idle();
  await change({ lines: plainLines });
  idle();
  assert.equal(player.interludeDots.clears, 3);
});
test('窗口变化、核心异步排版和设置都能唤醒暂停中的播放器', async t => {
  const { idle, win, player, frames, change } = mount(t);
  idle();
  win.dispatchEvent(new Event('resize'));
  assert.equal(frames.size, 1);
  idle();
  player.calcLayout('resize');
  assert.equal(frames.size, 1);
  idle();
  await change({ alignPosition: 0.65, alignAnchor: 'top' });
  assert.equal(player.anchor, 'top');
  assert.equal(player.position, 0.65);
  assert.equal(player.rebuilds, 1);
  assert.equal(player.layouts.at(-1), 'config-change');
  assert.equal(frames.size, 1);
  idle();
  await change({
    enableBlur: false,
    enableScale: false,
    hidePassedLines: true,
    wordFadeWidth: 0.2,
  });
  assert.equal(player.blur, false);
  assert.equal(player.scale, false);
  assert.equal(player.hidePassed, true);
  assert.equal(player.fade, 0.2);
  assert.equal(frames.size, 1);
  idle();
  await change({ fontSize: 34 });
  assert.equal(player.rebuilds, 2);
  idle();
});
test('最小化保留实例，整页关闭即使发生在最小化期间也在重新打开时重建', async t => {
  const { idle, change, player, seek, frames } = mount(t);
  idle();
  await change({ disabled: true });
  seek(4500);
  player.calcLayout('resize');
  assert.equal(frames.size, 0);
  await change({ disabled: false });
  idle();
  assert.equal(player.times.at(-1)[0], 4500);
  assert.equal(player.rebuilds, 1);
  await change({ disabled: true });
  await change({ pageClosed: true, alignPosition: 0.35 });
  await change({ disabled: false, pageClosed: false });
  assert.equal(player.rebuilds, 2);
  assert.equal(player.position, 0.35);
});
test('隐藏状态下多次修改歌词、字号和配置，仅在恢复时同步最新内容', async t => {
  const { idle, change, player, frames } = mount(t, { disabled: true });
  await change({ lines: plainLines, fontSize: 34, enableBlur: false });
  await change({ lines: wordLines, fontSize: 42, enableSpring: false });
  assert.equal(player.rebuilds, 0);
  assert.equal(frames.size, 0);
  await change({ disabled: false });
  idle();
  assert.equal(player.rebuilds, 1);
  assert.deepEqual(player.lines, wordLines);
  assert.equal(player.blur, false);
  assert.equal(player.spring, false);
});
test('清空歌词停止循环，重新填入时恢复', async t => {
  const { change, frames, player } = mount(t, { playing: true });
  await change({ lines: [] });
  assert.equal(frames.size, 0);
  await change({ lines: wordLines });
  assert.equal(frames.size, 1);
  assert.equal(player.rebuilds, 3);
});
test('位置、伴唱、缩放、底栏和间奏弹簧全部收敛后才休眠', t => {
  const { player, tick, frames, idle } = mount(t);
  idle();
  const springs = Array.from({ length: 6 }, () => ({ arrived: () => false }));
  player.currentLyricGroups = [
    {
      posY: springs[0],
      bgSlideY: springs[1],
      mainLine: { lineTransforms: { scale: springs[2] } },
      bgLine: { lineTransforms: { scale: springs[3] } },
    },
  ];
  player.bottomLine = { lineTransforms: { posY: springs[4] } };
  player.interludeDots.phase = 'performing';
  player.interludeDots.posY = springs[5];
  player.calcLayout('resize');
  for (const spring of springs) {
    tick(20);
    assert.equal(frames.size, 1);
    spring.arrived = () => true;
  }
  idle();
});
test('关闭弹簧后不等待未运行的物理动画', t => {
  const { idle, player } = mount(t, { enableSpring: false });
  player.currentLyricGroups = [{ posY: { arrived: () => false } }];
  idle();
});
test('入位保护覆盖三帧，保留原来的过渡，仅在写入后刷新一次样式', t => {
  const { insert, idle, tick, vm } = mount(t);
  idle();
  const a = new Element();
  a.style.transition = 'color 0.3s';
  insert(a);
  const b = insert();
  tick(3);
  assert.doesNotMatch(a.style.transition, /transform/);
  assert.match(a.style.transition, /opacity/);
  assert.match(b.style.transition, /filter/);
  assert.equal(a.reads + b.reads, 0);
  tick();
  assert.equal(a.reads + b.reads, 1);
  assert.equal(a.style.transition, 'color 0.3s');
  assert.equal(b.style.transition, '');
  assert.equal(vm.heldElements.size, 0);
  idle();
  assert.equal(a.reads + b.reads, 1);
});
test('卸载时释放引用，再次出现同一行时重新保护', t => {
  const { insert, player, vm, tick, idle } = mount(t);
  const line = insert();
  tick();
  player.onGroupUnmounted(line);
  line.isConnected = false;
  line.parentElement = null;
  assert.equal(vm.heldElements.has(line), false);
  assert.equal(vm.mountedGroups.has(line), false);
  idle();
  insert(line);
  assert.match(line.style.transition, /opacity/);
  idle();
  assert.equal(line.style.transition, '');
});
test('手动滚动跟随屏幕刷新率，只在交互开始和结束时更新已挂载元素', t => {
  const { insert, host, dots, idle, player, tick, vm } = mount(t, {
    enableSpring: false,
  });
  const line = insert();
  idle();
  player.currentLyricGroups = {
    [Symbol.iterator]() {
      throw Error('不应扫描全部歌词行');
    },
  };
  player.scrollEngine.isInteracting = true;
  const updates = player.updates.length;
  host.dispatchEvent(new Event('wheel'));
  tick(12, 1000 / 144);
  assert.equal(player.updates.length, updates + 12);
  assert.match(dots.style.transition, /box-shadow/);
  assert.match(line.style.transition, /opacity/);
  const reads = dots.reads + line.reads;
  tick(6, 1000 / 144);
  assert.equal(dots.reads + line.reads, reads);
  player.scrollEngine.isInteracting = false;
  idle();
  assert.equal(dots.reads + line.reads, reads + 1);
  assert.equal(vm.heldElements.size, 0);
});
for (const input of ['wheel', 'touchmove']) {
  test(
    input + ' 停止后自动归位唤醒暂停中的播放器，归位期间按 120Hz 更新',
    t => {
      const { host, idle, timers, player, frames, tick, vm } = mount(t);
      idle();
      player.currentLyricGroups = [
        {
          posY: {
            arrived: () => true,
            getCurrentPosition: () => 100 - player.scrollEngine.offset,
          },
        },
      ];
      player.scrollEngine.offset = 200;
      host.dispatchEvent(new Event(input));
      if (input === 'wheel') host.dispatchEvent(new Event('mouseleave'));
      idle();
      const timeout = Array.from(timers.values()).find(
        entry => entry.ms === (input === 'wheel' ? 3000 : 10000)
      );
      timeout.fn();
      assert.ok(vm.returnScroll);
      assert.equal(frames.size, 1);
      const updates = player.updates.length;
      tick(15, 1000 / 120);
      assert.equal(player.updates.length, updates + 15);
      assert.ok(
        player.scrollEngine.offset > 0 && player.scrollEngine.offset < 200
      );
      tick(30, 1000 / 120);
      assert.equal(vm.returnScroll, null);
      assert.equal(player.scrollEngine.offset, 0);
      idle();
    }
  );
}
test('旧版 AMLL 保留原生根变量更新，兼容观察器支持入位和窗口变化', async t => {
  const { vm, writes, insert, tick, change, idle, frames } = mount(
    t,
    { playing: true },
    true
  );
  const line = insert();
  const before = writes.length;
  tick(6, 1000 / 60, true);
  assert.equal(writes.length - before, 6);
  assert.equal(writes.at(-1)[0], '--amll-player-time');
  assert.ok(vm.legacyResize.elements.has(line));
  await change({ playing: false });
  idle();
  vm.legacyResize.callback();
  assert.equal(frames.size, 1);
  idle();
  vm.legacyMounts.callback([{ addedNodes: [], removedNodes: [line] }]);
  assert.equal(vm.legacyResize.elements.has(line), false);
  vm.$destroy();
  assert.equal(vm.legacyResize.elements.size, 0);
  assert.equal(vm.legacyMounts.elements.size, 0);
});
test('销毁停止所有事件、帧回调和滚动归位定时器', t => {
  const { vm, host, win, timers, frames, player, insert } = mount(t, {
    playing: true,
  });
  insert();
  host.dispatchEvent(new Event('wheel'));
  host.dispatchEvent(new Event('mouseleave'));
  assert.equal(timers.size, 2);
  vm.$destroy();
  host.dispatchEvent(new Event('wheel'));
  win.dispatchEvent(new Event('ypm-lyric-seek'));
  win.dispatchEvent(new Event('resize'));
  assert.equal(timers.size, 0);
  assert.equal(frames.size, 0);
  assert.equal(player.disposed, true);
  assert.equal(vm.player, null);
  assert.equal(player.onGroupMounted, null);
  assert.equal(player.onGroupUnmounted, null);
  assert.equal(player.onLayoutInvalidated, null);
  assert.equal(vm.heldElements.size, 0);
  assert.equal(vm.mountedGroups.size, 0);
});

test('外部跳转打断正在进行的归位，旧偏移不会覆盖跳转后的焦点', t => {
  const { idle, seek, player, vm, tick } = mount(t);
  idle();
  vm.returnScroll = { offset: 240, startedAt: 0, duration: 700 };
  player.scrollEngine.offset = 240;
  seek(1550);
  tick();
  assert.equal(vm.returnScroll, null);
  assert.equal(player.scrollEngine.offset, 0);
  assert.deepEqual(player.times.at(-1), [1550, true]);
  assert.ok(!player.layouts.includes('continuous-scroll'));
  idle();
});

test('触屏环境只在挂载和排版变更后同步模糊，主行和伴唱行不会重复继承', t => {
  const { idle, insert, player, pointer, frames, timers } = mount(t);
  idle();
  const main = new Element(),
    backing = new Element();
  const line = insert(new Element(), {
    mainLine: { getElement: () => main },
    bgLine: { getElement: () => backing },
  });
  line.style.filter = 'blur(5px)';
  idle();
  assert.equal(line.style.writes, 0);
  pointer.matches = true;
  pointer.dispatchEvent(new Event('change'));
  assert.equal(frames.size, 1);
  idle();
  const key = '--amll-line-filter';
  assert.equal(line.style.getPropertyValue(key), 'blur(5px)');
  assert.equal(main.style.getPropertyValue(key), 'none');
  assert.equal(backing.style.getPropertyValue(key), 'none');
  assert.equal(timers.size, 0);
  player.calcLayout('resize');
  idle();
  assert.equal(line.style.writes, 1);
  line.style.filter = 'blur(2px)';
  player.calcLayout('playback-tick');
  idle();
  assert.equal(line.style.getPropertyValue(key), 'blur(2px)');
  assert.equal(line.style.writes, 2);
  assert.equal(main.style.writes, 1);
  player.onGroupUnmounted(line);
  line.style.filter = 'none';
  player.calcLayout('resize');
  idle();
  assert.equal(line.style.writes, 2);
});

test('触屏滑动临时关闭模糊，松手保留浏览状态，回到原位才恢复', t => {
  const { vm, idle, insert, player, pointer, host, frames } = mount(t);
  pointer.matches = true;
  const line = insert();
  line.style.filter = 'blur(5px)';
  idle();
  host.dispatchEvent(new Event('touchstart'));
  assert.equal(player.blur, true);
  host.dispatchEvent(new Event('touchmove'));
  assert.equal(player.blur, false);
  line.style.filter = 'none';
  idle();
  assert.equal(line.style.getPropertyValue('--amll-line-filter'), 'none');
  host.dispatchEvent(new Event('touchend'));
  assert.equal(player.blur, false);
  vm.resumeAutoAlign();
  assert.equal(player.blur, true);
  assert.equal(frames.size, 1);
  line.style.filter = 'blur(5px)';
  idle();
  assert.equal(line.style.getPropertyValue('--amll-line-filter'), 'blur(5px)');
});

test('触摸归位补间期间保持清晰，收起歌词后停止绘制并遵守最新模糊设置', async t => {
  const { vm, host, player, tick, idle, change, frames, timers } = mount(t);
  idle();
  player.currentLyricGroups = [
    {
      posY: {
        arrived: () => true,
        getCurrentPosition: () => 100 - player.scrollEngine.offset,
      },
    },
  ];
  player.scrollEngine.offset = 200;
  host.dispatchEvent(new Event('touchmove'));
  host.dispatchEvent(new Event('touchcancel'));
  vm.resumeAutoAlign();
  tick(6);
  assert.ok(vm.returnScroll);
  assert.equal(player.blur, false);
  tick(24);
  assert.equal(vm.returnScroll, null);
  assert.equal(player.blur, true);
  host.dispatchEvent(new Event('touchmove'));
  await change({ disabled: true, pageClosed: true });
  assert.equal(frames.size, 0);
  assert.equal(timers.size, 0);
  assert.equal(vm.blurSuspended, false);
  await change({ enableBlur: false });
  await change({ disabled: false, pageClosed: false });
  idle();
  assert.equal(player.blur, false);
});

test('Hero 定位复用已有行，新挂载的行共享 20 帧保护，随后恢复弹簧', t => {
  const { vm, media, tick, idle, insert, player, dots } = mount(t);
  const first = insert();
  idle();
  media.time = 5200;
  vm.alignForHero(20);
  assert.equal(player.rebuilds, 1);
  assert.equal(player.getEnableSpring(), false);
  assert.deepEqual(player.times.at(-1), [5200, true]);
  tick(8);
  const nextLine = insert();
  tick(12);
  for (const el of [first, nextLine, dots]) {
    assert.match(el.style.transition, /filter/);
    assert.doesNotMatch(el.style.transition, /transform/);
  }
  tick();
  for (const el of [first, nextLine, dots])
    assert.equal(el.style.transition, '');
  vm.setOption('setEnableSpring', true);
  assert.equal(player.getEnableSpring(), true);
  idle();
});
test('Hero 延迟回调不能唤醒已经隐藏的面板，重新进入时使用当前进度', async t => {
  const { vm, player, media, idle, change, frames } = mount(t);
  idle();
  await change({ disabled: true, pageClosed: true });
  const updates = player.updates.length;
  vm.alignForHero(20);
  vm.setOption('setEnableSpring', true);
  assert.equal(frames.size, 0);
  assert.equal(player.updates.length, updates);
  media.time = 4050;
  await change({ disabled: false, pageClosed: false });
  idle();
  assert.equal(player.rebuilds, 2);
  assert.equal(player.initialTime, 4050);
  assert.equal(player.spring, true);
});
