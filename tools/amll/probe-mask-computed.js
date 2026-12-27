// 读取已挂载歌词中的词级渐变与计算位置，优先显示播放进度经过的词。
const { runProbe } = require('./probe-page');
const { inspectMasks } = require('./probe-mask-usage');
runProbe(async evaluate => {
  console.log(
    JSON.stringify(await evaluate(inspectMasks, 'computed'), null, 2)
  );
});
