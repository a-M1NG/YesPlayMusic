// node perf-ab.js <端口> <曲目ID> <秒数> <补丁名> [弹簧] [翻译] [背景]
const { measure } = require('./perf-metrics');
const { formatReport } = require('./perf-summarize');

const [
  track = '2117962',
  seconds = '10',
  patch = 'baseline',
  spring = 'true',
  translate = 'true',
  background = 'amll',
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

if (!['amll', 'blur', 'dynamic', 'true', 'false'].includes(background))
  throw Error('未知背景参数 ' + background);
measure({
  曲目: Number(track),
  秒数: Number(seconds),
  弹簧: spring === 'true',
  翻译: translate === 'true',
  背景: ['true', 'false'].includes(background)
    ? background === 'true'
    : background,
  歌词页可见: patch !== 'lyrics-hidden',
  补丁: patch,
})
  .then(report => console.log(formatReport(report)))
  .catch(error => {
    console.error('测量失败', error.message);
    process.exitCode = 1;
  });
