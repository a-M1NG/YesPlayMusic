// 触发视图重建后检查标准和带前缀的遮罩，同时报告浏览器拒绝解析的渐变。
const { runProbe } = require('./probe-page');
const { inspectMasks } = require('./probe-mask-usage');
runProbe(async evaluate => {
  const result = await evaluate(inspectMasks, 'rebuild');
  console.log(JSON.stringify(result, null, 2));
  if (!result.重建后.有遮罩的词数) throw Error('重建后没有可供检查的逐字遮罩');
  if (result.重建后.非法值数量 || result.重建后.无渐变的词数)
    process.exitCode = 1;
});
