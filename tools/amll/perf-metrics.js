// node perf-metrics.js <端口> <曲目ID> <秒数> <spring> <translate> <background> <lyricsVisible>
const { withPage } = require('./probe-page');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function preparePlayback(evaluate, track, seek = 45) {
  if (!Number.isSafeInteger(track) || track <= 0) throw Error('无效的曲目 ID');
  await evaluate(({ store }, id) => {
    const p = store.state.player;
    p.volume = 0;
    p.replacePlaylist([id], 0, 'playlist');
  }, track);
  await wait(2500);
  await evaluate(({ store }) => {
    store.state.player.play();
  });
  await wait(1200);
  await evaluate(({ store }, seconds) => {
    store.state.player.seek(seconds);
  }, seek);
  await wait(800);
  await evaluate(({ store }, id) => {
    const p = store.state.player;
    if (Number(p.currentTrackID) !== id || !p.playing)
      throw Error('指定曲目未正常播放');
  }, track);
}

// 此函数在被测页面执行。所有诊断补丁都要能在同一页面内恢复。
async function applyPatch({ player, root, store, component, wait }, patch) {
  if (patch === 'baseline') return;
  if (patch === 'pause') return store.state.player.pause();
  if (patch === 'lyrics-hidden') return;
  if (!player || component.disabled) throw Error('未找到可见的 AMLL 播放器');
  const rebuild = () => component.rebuildLayout();
  if (patch === 'no-lyrics') {
    window.__amllRestorePatch = () => {
      if ('needsLines' in component) {
        component.needsLines = true;
        component.rebuildLayout();
      } else player.setLyricLines(component.lines, component.getCurrentTime());
    };
    player.setLyricLines([], player.getCurrentTime());
  } else if (patch === 'no-blur') {
    const prev = player.enableBlur;
    if (!prev) throw Error('当前模糊效果已经关闭');
    window.__amllRestorePatch = () => player.setEnableBlur(prev);
    player.setEnableBlur(false);
  } else if (patch === 'no-scale') {
    const prev = player.getEnableScale();
    if (!prev) throw Error('当前缩放效果已经关闭');
    window.__amllRestorePatch = () => player.setEnableScale(prev);
    player.setEnableScale(false);
  } else if (patch === 'no-wrapper-filter' || patch === 'cv-visible') {
    const cv = patch === 'cv-visible';
    const selector = cv
      ? '[class*="_lyricLine"]:not([class*="Wrapper"])'
      : '[class*="lyricLineWrapper"]';
    const elements = [...root.querySelectorAll(selector)];
    const property = cv ? 'contentVisibility' : 'filter';
    const before = elements.map(el => getComputedStyle(el)[property]);
    const style = document.createElement('style');
    window.__amllRestorePatch = () => style.remove();
    // 只改变目标属性，保留原有位移、透明度及过渡。
    style.textContent =
      '.amll-lyric-player ' +
      selector +
      '{' +
      (cv ? 'content-visibility:visible' : 'filter:none') +
      ' !important}';
    document.head.appendChild(style);
    if (!cv) await wait(500);
    const target = cv ? 'visible' : 'none';
    if (
      !elements.some(
        (el, i) =>
          before[i] &&
          before[i] !== target &&
          getComputedStyle(el)[property] === target
      )
    )
      throw Error('该补丁未改变计算样式，无法对比');
  } else if (patch === 'no-mask-anim') {
    if (!player.supportMaskImage)
      throw Error('当前使用 CSS 计算遮罩，请用 skip-timevar 对照');
    // 先拦截再重建，已经创建的动画也要排除。
    const animate = Element.prototype.animate;
    let affected = 0;
    window.__amllRestorePatch = () => {
      Element.prototype.animate = animate;
      rebuild();
    };
    Element.prototype.animate = function (frames, options) {
      if (options?.id?.startsWith('fade-word-') && root.contains(this)) {
        affected++;
        return {
          id: options.id,
          play() {},
          pause() {},
          cancel() {},
          finish() {},
        };
      }
      return animate.call(this, frames, options);
    };
    rebuild();
    if (!affected) throw Error('没有创建逐字遮罩动画，无法对比');
  } else if (patch === 'skip-timevar' || /^throttle[234]$/.test(patch)) {
    if (player.supportMaskImage)
      throw Error('当前使用 Web Animations，请用 no-mask-anim 对照');
    if (Object.hasOwnProperty.call(root.style, 'setProperty'))
      throw Error('旧版宿主接管了根元素写入，无法可靠拦截');
    window.__amllRestorePatch = rebuild;
  } else throw Error('未知补丁 ' + patch);
}

function startMeasurement({ player, root }, patch) {
  const series = { raf: [], updates: [], times: [], clocks: [] };
  // 记录调用耗时，不包括后续浏览器合成与绘制。
  let updateDuration = 0,
    timeDuration = 0;
  const counts = new Map(),
    props = new Map();
  const add = (map, name) => map.set(name, (map.get(name) || 0) + 1);
  const longTasks = [];
  const longObserver = new PerformanceObserver(list => {
    for (const item of list.getEntries()) longTasks.push(item.duration);
  });
  const supported =
    PerformanceObserver.supportedEntryTypes.includes('longtask');
  if (supported) longObserver.observe({ entryTypes: ['longtask'] });
  const onChanges = records => {
    for (const record of records) add(counts, record.attributeName);
  };
  const observer = new MutationObserver(onChanges);
  if (root) observer.observe(root, { attributes: true, subtree: true });

  const lineStyles = new WeakSet();
  const groups = player?.currentLyricGroups;
  for (const group of groups || [])
    for (const line of [group.mainLine, group.bgLine]) {
      if (line) lineStyles.add(line.getElement().firstElementChild.style);
    }

  const interval =
    patch === 'skip-timevar'
      ? 0
      : patch.startsWith('throttle')
      ? Number(patch.slice(-1))
      : 1;
  let lineWrites = 0,
    rootWrites = 0,
    blocked = 0,
    outside = 0,
    updateDepth = 0,
    wrote = false;
  const clock = '--amll-player-time';
  const set = CSSStyleDeclaration.prototype.setProperty;
  const originalUpdate = player?.update,
    originalTime = player?.setCurrentTime;
  const ownUpdate = player && Object.hasOwnProperty.call(player, 'update');
  const ownTime =
    player && Object.hasOwnProperty.call(player, 'setCurrentTime');
  if (player) {
    player.update = function (...args) {
      const start = performance.now();
      series.updates.push(start);
      wrote = false;
      updateDepth++;
      try {
        return originalUpdate.apply(this, args);
      } finally {
        updateDepth--;
        updateDuration += performance.now() - start;
      }
    };
    player.setCurrentTime = function (...args) {
      const start = performance.now();
      series.times.push(start);
      try {
        return originalTime.apply(this, args);
      } finally {
        timeDuration += performance.now() - start;
      }
    };
  }
  CSSStyleDeclaration.prototype.setProperty = function (name, value, priority) {
    const isClock =
      name === clock && (this === root?.style || lineStyles.has(this));
    // 同一次 update 中所有和声、主行必须一起更新，不能按写入次数交替跳过。
    if (
      isClock &&
      updateDepth &&
      (!interval || (series.updates.length - 1) % interval)
    ) {
      blocked++;
      return;
    }
    const result = set.call(this, name, value, priority);
    add(props, name);
    if (isClock) {
      if (this === root.style) rootWrites++;
      else lineWrites++;
      if (!updateDepth) outside++;
      else if (!wrote) {
        series.clocks.push(performance.now());
        wrote = true;
      }
    }
    return result;
  };
  const started = performance.now();
  let id;
  function tick(now) {
    series.raf.push(now);
    id = requestAnimationFrame(tick);
  }
  id = requestAnimationFrame(tick);
  window.__amllStopMeasurement = () => {
    const elapsed = performance.now() - started;
    cancelAnimationFrame(id);
    CSSStyleDeclaration.prototype.setProperty = set;
    if (player) {
      if (ownUpdate) player.update = originalUpdate;
      else delete player.update;
      if (ownTime) player.setCurrentTime = originalTime;
      else delete player.setCurrentTime;
    }
    onChanges(observer.takeRecords());
    observer.disconnect();
    for (const task of longObserver.takeRecords())
      longTasks.push(task.duration);
    longObserver.disconnect();
    delete window.__amllStopMeasurement;
    if (player && (groups !== player.currentLyricGroups || !root.isConnected))
      throw Error('测量期间歌词视图重建，本次结果不可用');
    return {
      elapsed,
      updateDuration,
      timeDuration,
      series,
      lineWrites,
      rootWrites,
      blocked,
      outside,
      longTasks: supported ? longTasks : null,
      counts: [...counts],
      props: [...props],
    };
  };
}

function summarizeSeries(times, elapsed) {
  const gaps = times
    .slice(1)
    .map((time, i) => time - times[i])
    .sort((a, b) => a - b);
  const percentile = q =>
    gaps.length
      ? Number(
          gaps[Math.min(gaps.length - 1, Math.floor(gaps.length * q))].toFixed(
            2
          )
        )
      : null;
  return {
    总数: times.length,
    每秒: Number(((times.length * 1000) / elapsed).toFixed(1)),
    中位数毫秒: percentile(0.5),
    p95毫秒: percentile(0.95),
    最大值毫秒: percentile(1),
    超过25毫秒帧数: gaps.filter(x => x > 25).length,
    超过50毫秒帧数: gaps.filter(x => x > 50).length,
  };
}

function summarize(data, before, after) {
  const names = [
    'LayoutCount',
    'RecalcStyleCount',
    'LayoutDuration',
    'RecalcStyleDuration',
    'ScriptDuration',
    'TaskDuration',
    'JSHeapUsedSize',
    'Nodes',
    'Frames',
  ];
  const values = metrics => new Map(metrics.map(m => [m.name, m.value]));
  const a = values(before.metrics),
    b = values(after.metrics);
  const delta = Object.fromEntries(
    names.map(n => [
      n,
      a.has(n) && b.has(n) ? Number((b.get(n) - a.get(n)).toFixed(4)) : null,
    ])
  );
  const { elapsed, series, longTasks, counts, props } = data;
  const stats = key => summarizeSeries(series[key], elapsed);
  return {
    实测毫秒: Number(elapsed.toFixed(1)),
    页面帧: stats('raf'),
    歌词更新: {
      ...stats('updates'),
      调用总毫秒: Number(data.updateDuration.toFixed(2)),
    },
    播放时间同步: {
      ...stats('times'),
      调用总毫秒: Number(data.timeDuration.toFixed(2)),
    },
    遮罩时钟帧: stats('clocks'),
    遮罩时钟写入: {
      根元素: data.rootWrites,
      歌词行: data.lineWrites,
      更新之外: data.outside,
      拦截: data.blocked,
    },
    长任务: longTasks
      ? {
          次数: longTasks.length,
          总毫秒: Number(longTasks.reduce((s, v) => s + v, 0).toFixed(1)),
          最长毫秒: Number(Math.max(0, ...longTasks).toFixed(1)),
        }
      : null,
    属性变更: { 总数: counts.reduce((sum, [, n]) => sum + n, 0), 分类: counts },
    setProperty: props.sort((x, y) => y[1] - x[1]),
    主线程计数: delta,
  };
}

async function measure(config) {
  const {
    曲目: track,
    秒数: seconds,
    歌词页可见: visible,
    补丁: patch,
  } = config;
  if (!Number.isFinite(seconds) || seconds <= 0) throw Error('无效的采样时长');
  return withPage(async (evaluate, send) => {
    await send('Performance.enable');
    const metrics = () => send('Performance.getMetrics');
    const original = await evaluate(
      ({ store }, options) => {
        if (
          window.__amllStopMeasurement ||
          window.__amllRestorePatch ||
          window.__abTimeVar ||
          window.__abAnimate ||
          document.getElementById('ab-style')
        )
          throw Error('页面已有运行中或未清理的性能探针，请使用独立页面');
        const prev = { visible: store.state.showLyrics, settings: {} };
        for (const [key, value] of Object.entries(options)) {
          prev.settings[key] = store.state.settings[key];
          if (value !== prev.settings[key])
            store.commit('updateSettings', { key, value });
        }
        return prev;
      },
      {
        amllEnableSpring: config.弹簧,
        amllEnableScale: true,
        amllEnableBlur: true,
        amllHidePassedLines: false,
        showLyricsTranslation: config.翻译,
        lyricsBackground: config.背景,
      }
    );
    try {
      await evaluate(({ store }, show) => {
        if (store.state.showLyrics !== show) store.commit('toggleLyrics');
      }, visible);
      await preparePlayback(evaluate, track);
      await evaluate(applyPatch, patch);
      await wait(600);
      const state = await evaluate(({ store, player, component }) => ({
        目标帧率: component?.fps ?? null,
        采样起点: store.state.player.seek(null, false),
        可见: !document.hidden && !!player && !component?.disabled,
        playing: store.state.player.playing,
        曲目: store.state.player.currentTrackID,
        行数: player?.getLyricLines().length || 0,
        挂载组数:
          player?.currentLyricGroups.filter(group => group.element.isConnected)
            .length || 0,
        逐字歌词: store.state.settings.amllEnableWordLevel,
        节能模式: store.state.settings.lowResourceMode,
        动态背景帧率: store.state.settings.amllBackgroundFPS,
        动态背景渲染比例: store.state.settings.amllBackgroundRenderScale,
        模糊: player?.enableBlur,
        缩放: player?.getEnableScale?.(),
        遮罩路径: player
          ? player.supportMaskImage
            ? 'Web Animations'
            : 'CSS calc'
          : null,
        时间变量接管:
          !!player &&
          Object.hasOwnProperty.call(player.getElement().style, 'setProperty'),
      }));
      if (visible && !state.可见) throw Error('请保持歌词页与播放器窗口可见');
      if (visible && patch !== 'no-lyrics' && !state.挂载组数)
        throw Error('没有挂载歌词行，取消本次测量');
      await evaluate(startMeasurement, patch);
      const before = await metrics();
      await wait(seconds * 1000);
      const after = await metrics();
      const data = await evaluate(() => window.__amllStopMeasurement());
      const end = await evaluate(({ store }) => ({
        playing: store.state.player.playing,
        曲目: store.state.player.currentTrackID,
        progress: store.state.player.seek(null, false),
      }));
      if (
        visible &&
        !['pause', 'no-lyrics'].includes(patch) &&
        !data.series.updates.length
      )
        throw Error('采样期间没有实际的歌词更新');
      if (!data.series.raf.length) throw Error('采样期间没有页面动画帧');
      if (
        Number(end.曲目) !== track ||
        end.playing !== (patch !== 'pause') ||
        (end.playing && !(end.progress > state.采样起点))
      )
        throw Error('采样期间曲目或播放状态不符合要求');
      if (
        (patch === 'skip-timevar' || patch.startsWith('throttle')) &&
        !data.blocked
      )
        throw Error('没有拦截到时间变量写入，无法用于对照');
      const report = summarize(data, before, after);
      if (state.时间变量接管) {
        report.遮罩时钟写入.根元素 = null;
        report.遮罩时钟帧 = null;
      }
      return {
        配置: config,
        实际播放状态: { ...state, ...end },
        ...report,
      };
    } finally {
      await evaluate(({ store }, prev) => {
        try {
          window.__amllStopMeasurement?.();
        } finally {
          try {
            window.__amllRestorePatch?.();
          } finally {
            delete window.__amllRestorePatch;
            for (const [key, value] of Object.entries(prev.settings))
              if (store.state.settings[key] !== value)
                store.commit('updateSettings', { key, value });
            if (store.state.showLyrics !== prev.visible)
              store.commit('toggleLyrics');
          }
        }
      }, original);
    }
  });
}
if (require.main === module) {
  const [
    track = '3949384',
    seconds = '10',
    spring = 'true',
    translate = 'true',
    background = 'false',
    visible = 'true',
  ] = process.argv.slice(3);
  if (!['amll', 'blur', 'dynamic', 'true', 'false'].includes(background))
    throw Error('未知背景参数 ' + background);
  measure({
    曲目: Number(track),
    秒数: Number(seconds),
    弹簧: spring === 'true',
    翻译: translate === 'true',
    背景: ['amll', 'blur', 'dynamic'].includes(background)
      ? background
      : background === 'true',
    歌词页可见: visible === 'true',
    补丁: 'baseline',
  })
    .then(report => console.log(JSON.stringify(report, null, 1)))
    .catch(error => {
      console.error('测量失败', error.message);
      process.exitCode = 1;
    });
}
module.exports = {
  measure,
  preparePlayback,
  summarize,
  startMeasurement,
  applyPatch,
};
