// node perf-ab.js <端口> <曲目ID> <秒数> <补丁名> [弹簧] [翻译]
const { measure } = require('./perf-metrics');
const { formatReport } = require('./perf-summarize');

const [
  track = '2117962',
  seconds = '10',
  patch = 'baseline',
  spring = 'true',
  translate = 'true',
] = process.argv.slice(3);
const patches = [
  'baseline',
  'skip-timevar',
  'cv-visible',
  'no-wrapper-filter',
  'no-mask-anim',
  'no-blur',
  'no-scale',
  'pause',
  'lyrics-hidden',
  'no-lyrics',
  'throttle2',
  'throttle3',
  'throttle4',
];
if (!patches.includes(patch)) throw Error('未知补丁 ' + patch);

measure({
  曲目: Number(track),
  秒数: Number(seconds),
  弹簧: spring === 'true',
  翻译: translate === 'true',
  背景: false,
  歌词页可见: patch !== 'lyrics-hidden',
  补丁: patch,
})
  .then(report => console.log(formatReport(report)))
  .catch(error => {
    console.error('测量失败', error.message);
    process.exitCode = 1;
  });
