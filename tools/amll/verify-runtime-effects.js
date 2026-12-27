// 静音播放并验证逐字遮罩运动，再暂停并验证滚轮输入仍可唤醒歌词更新。
const { runProbe } = require('./probe-page');
const { inspectMasks } = require('./probe-mask-usage');
const { preparePlayback } = require('./perf-metrics');

async function checkScroll({ root, player, store, wait }) {
  if (!player || !root || store.state.player.playing)
    throw Error('未进入暂停的歌词页');
  function positions() {
    const result = new Map();
    for (const group of player.currentLyricGroups) {
      const el = group.getElement();
      if (el.isConnected) result.set(el, el.style.transform);
    }
    return result;
  }
  const before = positions();
  const original = player.scrollEngine.offset;
  const delta =
    player.scrollEngine.clampOffset(original + 180) === original ? -180 : 180;
  root.dispatchEvent(
    new WheelEvent('wheel', {
      deltaY: delta,
      deltaMode: WheelEvent.DOM_DELTA_PIXEL,
      bubbles: true,
      cancelable: true,
    })
  );
  await wait(500);
  const after = positions();
  const moved = [...before].filter(
    ([el, position]) => after.has(el) && after.get(el) !== position
  );
  return {
    滚动前偏移: original,
    滚动后偏移: player.scrollEngine.offset,
    同一元素位移变化数: moved.length,
    暂停滚动通过:
      !store.state.player.playing &&
      original !== player.scrollEngine.offset &&
      moved.length > 0,
  };
}

runProbe(async evaluate => {
  const track = Number(process.argv[3] || 2117962);
  const visible = await evaluate(({ store }) => {
    const visible = store.state.showLyrics;
    if (!visible) store.commit('toggleLyrics');
    return visible;
  });
  try {
    await preparePlayback(evaluate, track, 60);
    // 选取含有词级时间的行，避免固定采样窗口恰好处于间奏。
    await evaluate(async ({ component, store, wait }) => {
      const words = component?.lines
        .filter(line => line.words.length > 1)
        .flatMap(line => line.words)
        .filter(word => word.word.trim() && word.endTime > word.startTime);
      const word = words?.find(w => w.startTime >= 60000) || words?.[0];
      if (!word) throw Error('当前曲目缺少逐字歌词或逐字开关已关闭');
      store.state.player.seek(Math.max(0, word.startTime / 1000 - 0.35));
      await wait(300);
    });
    const result = await evaluate(inspectMasks, 'progress');
    console.log(JSON.stringify(result, null, 2));
    await evaluate(async ({ store, wait }) => {
      store.state.player.pause();
      await wait(800);
    });
    const scroll = await evaluate(checkScroll);
    console.log(JSON.stringify(scroll, null, 2));
    if (
      !result.遮罩位置推进 ||
      (result.遮罩路径 === 'CSS calc' && !result.时间变量推进) ||
      !scroll.暂停滚动通过
    )
      process.exitCode = 1;
  } finally {
    await evaluate(({ store }, wasVisible) => {
      if (store.state.player.playing) store.state.player.pause();
      if (!wasVisible && store.state.showLyrics) store.commit('toggleLyrics');
    }, visible);
  }
});
