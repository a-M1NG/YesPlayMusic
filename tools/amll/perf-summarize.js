// 将采样报告压缩成一行，支持历史报告的独立 rAF 数据。
function formatReport(data) {
  const config = data.配置;
  const page = data.页面帧 || data.帧;
  const updates = data.歌词更新;
  const writes = data.遮罩时钟写入;
  const count = (name, unit = '') =>
    data.主线程计数[name] == null ? '不可用' : data.主线程计数[name] + unit;
  const row = [
    '补丁=' + (config.补丁 || 'baseline'),
    '曲目=' + config.曲目,
    '秒=' + config.秒数,
    '弹簧=' + (config.弹簧 ? '开' : '关'),
    '翻译=' + (config.翻译 ? '开' : '关'),
    '背景=' + config.背景,
    '歌词页=' + (config.歌词页可见 ? '显示' : '隐藏'),
    '播放=' + (data.实际播放状态.playing ? '是' : '否'),
    '行数=' + data.实际播放状态.行数,
    '页面rAF/秒=' + page.每秒,
    '页面rAF中位毫秒=' + page.中位数毫秒,
    '页面rAF-p95毫秒=' + page.p95毫秒,
    '页面rAF超25ms=' + page.超过25毫秒帧数,
  ];
  if (updates)
    row.push(
      '目标帧率=' + (data.实际播放状态.目标帧率 ?? '无'),
      '歌词update/秒=' + updates.每秒,
      '歌词update总毫秒=' + updates.调用总毫秒,
      '歌词update-p95毫秒=' + (updates.p95毫秒 ?? '无'),
      'setCurrentTime/秒=' + data.播放时间同步.每秒,
      'setCurrentTime总毫秒=' + data.播放时间同步.调用总毫秒,
      '遮罩时钟帧/秒=' + (data.遮罩时钟帧?.每秒 ?? '未知'),
      '行时间写入=' + writes.歌词行,
      '根时间写入=' +
        (data.实际播放状态.时间变量接管 ? '旧版接管，无法统计' : writes.根元素),
      '拦截写入=' + writes.拦截,
      '遮罩路径=' + (data.实际播放状态.遮罩路径 || '无')
    );
  else
    row.push(
      '历史时间写入=' +
        (data.setProperty?.find(
          ([name]) => name === '--amll-player-time'
        )?.[1] ?? '未知')
    );
  row.push(
    '长任务=' +
      (data.长任务
        ? data.长任务.次数 + '/' + data.长任务.总毫秒 + 'ms'
        : '不可用'),
    '属性变更=' + (data.属性变更 || data.样式写入).总数,
    '布局次数=' + count('LayoutCount'),
    '布局耗时=' + count('LayoutDuration', 's'),
    '样式重算=' + count('RecalcStyleCount'),
    '重算耗时=' + count('RecalcStyleDuration', 's'),
    '脚本耗时=' + count('ScriptDuration', 's'),
    '任务耗时=' + count('TaskDuration', 's')
  );
  return row.join('  ');
}

if (require.main === module) {
  const report = JSON.parse(require('fs').readFileSync(0, 'utf8'));
  console.log(formatReport(report));
}
module.exports = { formatReport };
