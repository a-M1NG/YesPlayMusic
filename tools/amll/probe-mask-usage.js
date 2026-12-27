// 检查各个主行与和声行的实际遮罩路径，不依赖编译生成的 CSS 类名前缀。
const { runProbe } = require('./probe-page');

// 整段采样在同一页面中完成，直接按同一个词的 DOM 对象比较，避免行切换造成误判。
async function inspectMasks({ root, player, component, wait }, mode = 'usage') {
  if (!root || !player || component.disabled)
    throw Error('请打开有歌词的播放页面');
  const variable = '--amll-player-time';
  function words(activeOnly) {
    const list = [];
    for (const group of player.currentLyricGroups) {
      for (const line of [group.mainLine, group.bgLine]) {
        if (
          !line ||
          !line.element.isConnected ||
          (activeOnly && !line.isEnabled)
        )
          continue;
        const main = line.getElement().firstElementChild;
        for (const word of line.splittedWords) {
          const node = word.mainElement;
          if (!node?.isConnected) continue;
          const mask = node.style.maskImage || node.style.webkitMaskImage || '';
          const position =
            node.style.maskPosition || node.style.webkitMaskPosition || '';
          list.push({ node, main, word, mask, position });
        }
      }
    }
    return list;
  }
  function details({ word, main, node, mask, position }) {
    const computed = getComputedStyle(node);
    return {
      开始: word.startTime,
      结束: word.endTime,
      行时间变量: main.style.getPropertyValue(variable) || null,
      词继承时间变量: computed.getPropertyValue(variable) || null,
      内联位置: position,
      计算位置: computed.maskPosition || computed.webkitMaskPosition,
      内联遮罩: mask.slice(0, 110),
      计算遮罩: (computed.maskImage || computed.webkitMaskImage || '').slice(
        0,
        110
      ),
      计算重复: computed.maskRepeat || computed.webkitMaskRepeat,
      计算尺寸: computed.maskSize || computed.webkitMaskSize,
    };
  }
  function describe(activeOnly) {
    const all = words(activeOnly);
    const masked = all.filter(item => item.mask || item.position);
    const time = player.getCurrentTime();
    const priority = item =>
      item.word.startTime <= time && time <= item.word.endTime ? 0 : 1;
    masked.sort((a, b) => priority(a) - priority(b));
    return {
      播放时间: time,
      根时间变量: root.style.getPropertyValue(variable) || null,
      使用计算遮罩: !player.supportMaskImage,
      支持标准遮罩: CSS.supports('mask-image', 'none'),
      支持前缀遮罩: CSS.supports('-webkit-mask-image', 'none'),
      词元素数: all.length,
      有遮罩的词数: masked.length,
      无渐变的词数: all.filter(item => !item.mask.includes('gradient(')).length,
      非法值数量: all.filter(item =>
        /NaN|Infinity/.test(item.node.style.cssText)
      ).length,
      读取时间变量的词数: all.filter(item => item.position.includes(variable))
        .length,
      样例: masked.slice(0, 3).map(details),
    };
  }
  if (mode === 'rebuild') {
    const before = describe(false);
    component.rebuildLayout();
    await wait(300);
    return { 重建前: before, 重建后: describe(false) };
  }
  if (mode !== 'progress') return describe(mode === 'usage');

  let previous = new Map();
  const samples = [];
  let animated = false;
  let clockChanged = false;
  let comparable = 0;
  for (let i = 0; i < 6; i++) {
    if (i) await wait(250);
    const current = new Map();
    let changed = 0;
    const clocks = new Set();
    const examples = [];
    for (const { node, mask, position } of words(false)) {
      if (!mask && !position) continue;
      const computed = getComputedStyle(node);
      const image = computed.maskImage || computed.webkitMaskImage;
      const pos = computed.maskPosition || computed.webkitMaskPosition;
      if (!image || image === 'none' || !pos || pos === 'none') continue;
      const clock = computed.getPropertyValue(variable) || null;

      const prev = previous.get(node);
      if (prev) {
        comparable++;
        if (prev.pos !== pos) {
          changed++;
          if (examples.length < 3) examples.push([prev.pos, pos]);
        }
        if (clock && prev.clock !== clock) clocks.add(clock);
        if (prev.clock && clock && prev.clock !== clock) clockChanged = true;
      }
      current.set(node, { pos, clock });
    }
    if (changed) animated = true;
    samples.push({
      播放时间: player.getCurrentTime(),
      遮罩数: current.size,
      位置变化词数: changed,
      变化位置样例: examples,
      变化时钟样例: [...clocks].slice(0, 4),
    });
    previous = current;
  }
  return {
    采样: samples,
    可比较的词次数: comparable,
    遮罩位置推进: comparable ? animated : null,
    时间变量推进: player.supportMaskImage ? null : clockChanged,
    遮罩路径: player.supportMaskImage ? 'Web Animations' : 'CSS calc',
  };
}

if (require.main === module)
  runProbe(async evaluate => {
    console.log(JSON.stringify(await evaluate(inspectMasks, 'usage'), null, 2));
  });
module.exports = { inspectMasks };
