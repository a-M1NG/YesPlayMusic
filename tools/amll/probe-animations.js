// 查看当前歌词播放器的动画，临时切换弹簧设定后恢复。
const { runProbe } = require('./probe-page');
runProbe(async evaluate => {
  const spring = (process.argv[3] || 'true') === 'true';
  const result = await evaluate(async ({ player, root, wait }, enabled) => {
    if (!root || !player) throw Error('请打开歌词页');
    const previous = player.getEnableSpring();
    try {
      if (previous !== enabled) player.setEnableSpring(enabled);
      await wait(2500);
      const animations = root.getAnimations({ subtree: true });
      const groups = {};
      for (const animation of animations) {
        const kind = (
          animation.id ||
          animation.transitionProperty ||
          '无标识'
        ).replace(/^([a-z]+-word)-.*/, '$1');
        groups[kind] = (groups[kind] || 0) + 1;
      }
      const active = player.currentLyricGroups
        .flatMap(group => [group.mainLine, group.bgLine])
        .filter(line => line?.isEnabled && line.getElement().isConnected);
      return {
        弹簧开启: player.getEnableSpring(),
        歌词动画总数: animations.length,
        按标识分组: groups,
        活动行数: active.length,
        活动行动画数: active.reduce(
          (sum, line) =>
            sum + line.getElement().getAnimations({ subtree: true }).length,
          0
        ),
      };
    } finally {
      if (previous !== enabled) player.setEnableSpring(previous);
    }
  }, spring);
  console.log(JSON.stringify(result, null, 2));
});
