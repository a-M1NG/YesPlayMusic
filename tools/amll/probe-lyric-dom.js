// 对照组件输入与实际挂载的翻译、音译行数量。
const { runProbe } = require('./probe-page');
runProbe(async evaluate => {
  const report = await evaluate(({ component, root, store }) => {
    if (!component || !root) throw Error('请打开歌词页');
    const lines = component.lines;
    const subLines = [...root.querySelectorAll('[class*="lyricSubLine"]')];
    return {
      曲目: store.state.player.currentTrack?.name,
      翻译开关: store.state.settings.showLyricsTranslation,
      歌词行总数: lines.length,
      带翻译的行数: lines.filter(line => line.translatedLyric).length,
      带音译的行数: lines.filter(line => line.romanLyric).length,
      前五行: lines.slice(0, 5).map(line => ({
        原文: (line.words || [])
          .map(word => word.word)
          .join('')
          .slice(0, 24),
        翻译: line.translatedLyric,
      })),
      已挂载副行元素数: subLines.length,
      其中非空: subLines.filter(element => element.textContent.trim()).length,
    };
  });
  console.log(JSON.stringify(report, null, 2));
});
