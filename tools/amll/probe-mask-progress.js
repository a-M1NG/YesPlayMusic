// 追踪同一词元素的计算遮罩位置。跨行、挂载新元素和位置非零都不算推进。
const { runProbe } = require('./probe-page');
const { inspectMasks } = require('./probe-mask-usage');
runProbe(async evaluate => {
  const wasPlaying = await evaluate(({ store }) => {
    const p = store.state.player;
    const playing = p.playing;
    p.volume = 0;
    if (!playing) p.play();
    return playing;
  });
  try {
    const result = await evaluate(inspectMasks, 'progress');
    console.log(JSON.stringify(result, null, 2));
    if (result.遮罩位置推进 !== true)
      console.warn(
        '采样期间没有观察到同一词的遮罩推进，请检查当前是否有逐字歌词。'
      );
  } finally {
    if (!wasPlaying)
      await evaluate(({ store }) => {
        store.state.player.pause();
      });
  }
});
