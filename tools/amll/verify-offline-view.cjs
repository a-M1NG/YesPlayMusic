// 由 benchmark-offline.cjs 传入隔离的 Electron 窗口执行。
module.exports = async function verifyOffline({
  component,
  player,
  lines,
  page,
  bg,
  store,
  delay,
  cover,
}) {
  const result = { positions: 0, moving: 0, reused: 0 };
  const check = (condition, message) => {
    if (!condition) throw Error(message);
  };
  const until = async (fn, name, ms = 4000) => {
    const start = performance.now();
    while (!fn()) {
      check(performance.now() - start < ms, name);
      await delay(30);
    }
  };
  const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
  const core = () => component().player;
  const mounted = () =>
    core().currentLyricGroups.filter(g => g.element.isConnected);
  const live = () =>
    mounted()
      .flatMap(g => [g.mainLine, g.bgLine])
      .filter(l => l?.splittedWords.length);
  const tick = async () => {
    await page.$nextTick();
    await frame();
    await frame();
  };
  const idle = () =>
    until(() => !component().frameId, 'Frame loop did not sleep', 5500);
  const seek = async time => {
    player.seek(time / 1000);
    await until(
      () => Math.abs(core().getCurrentTime() - time) < 3,
      'Seek failed ' + time
    );
    await tick();
  };
  check(!player.playing, 'Expected paused player');
  await idle();
  await seek(100680);
  await idle();
  const p = core();
  check(
    p.supportsFrameInvalidation && p.interludeDots.dots,
    'Missing core patches'
  );
  check(
    !p.getElement().style.getPropertyValue('--amll-player-time'),
    'Unexpected root clock'
  );
  check(
    component().mountedGroups.size === mounted().length,
    'Stale group references'
  );
  check(!component().heldElements.size, 'Stale transition protection');
  check(
    mounted().some(g =>
      g.mainLine
        .getElement()
        .firstElementChild.style.transform.startsWith('scale(')
    ),
    'Main line scaling missing'
  );
  result.sleepAndSeek = true;

  // 在同一个时间点先读取局部时钟的输出，再让浏览器对原有完整时间求值。
  // 两边都使用原来的渐变、词宽、clamp 和真实的 Chromium 样式计算。
  function masks() {
    const current = live();
    check(current.length > 0, 'No word-level lines');
    for (const line of current) {
      const animator = line.maskAnimator;
      line.updateMaskImageSync();
      check(line.maskAnimator === animator, 'Duplicate mask reconstruction');
      result.reused++;
    }
    const words = current.flatMap(l => l.splittedWords.map(w => w.mainElement));
    check(
      words.every(
        w => w.style.webkitMaskPosition && !w.style.cssText.includes('NaN')
      ),
      'Invalid mask'
    );
    const values = () => words.map(w => getComputedStyle(w).webkitMaskPosition);
    const clock = '--amll-player-time';
    let prev;
    for (const t of [
      ...Array.from(
        { length: 152 },
        (_, i) => 99500 + Math.round((i * 1000) / 60)
      ),
      106900,
      93600,
      100600,
    ]) {
      for (const line of current) line.maskAnimator.syncPlayerTime(t);
      const local = values();
      const saved = current.map(l => {
        const style = l.getElement().firstElementChild.style;
        const value = style.getPropertyValue(clock);
        style.setProperty(clock, String(t));
        return [style, value];
      });
      const ref = values();
      for (let j = 0; j < local.length; j++) {
        check(
          local[j] === ref[j],
          'Mask mismatch at ' + t + ' ' + local[j] + ' vs ' + ref[j]
        );
        if (prev && prev[j] !== local[j]) result.moving++;
        result.positions++;
      }
      prev = local;
      for (const [style, value] of saved) style.setProperty(clock, value);
    }
    for (const line of current)
      line.maskAnimator.syncPlayerTime(core().getCurrentTime());
    check(result.moving > 0, 'Static word masks');
  }
  masks();
  const focused = p.timelineController.getSnapshot().scrollToIndex;
  const active = p.currentLyricGroups[focused];
  const offset = p.scrollEngine.offset;
  p.getElement().dispatchEvent(
    new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 240 })
  );
  await until(
    () => Math.abs(p.scrollEngine.offset - offset) > 5,
    'Wheel ignored'
  );
  await delay(600);
  component().resumeAutoAlign();
  await until(
    () => !component().returnScroll && Math.abs(p.scrollEngine.offset) < 1,
    'Scroll return failed'
  );
  await idle();
  check(active.element.isConnected, 'Focused line lost on return');
  result.scroll = true;
  const complex = [];
  lines.forEach((line, i) => {
    const main = {
      ...line,
      isDuet: i % 2 === 1,
      words: line.words.map(w => ({ ...w })),
    };
    if (i && i % 3 === 0) {
      main.startTime -= 275;
      main.words[0].startTime -= 275;
    }
    complex.push(main);
    if (i % 2 === 0)
      complex.push({
        ...main,
        isBG: true,
        startTime: main.startTime + 100,
        endTime: main.endTime + 190,
        words: main.words.map((w, j) => ({
          ...w,
          word: '例测'[j % 2],
          startTime: w.startTime + 100,
          endTime: w.endTime + 190,
        })),
      });
  });
  store.state.settings.lyricFontSize = 52;
  page.setLyric(complex);
  await tick();
  await idle();
  check(
    live().some(l => l.getLine().isBG) && live().some(l => l.getLine().isDuet),
    'Expected duet and background voices'
  );
  masks();
  await seek(156700);
  await seek(100680);
  await idle();
  masks();
  result.duet = true;
  const instance = core();
  store.state.settings.amllAlignPosition = 0.42;
  await tick();
  check(
    core() === instance && instance.layoutConfig.alignPosition === 0.42,
    'Alignment not applied'
  );
  store.state.settings.amllEnableSpring = false;
  store.state.settings.amllEnableWordLevel = false;
  await tick();
  await idle();
  check(
    mounted().length && !live().length,
    'Plain LRC unexpectedly created word masks'
  );
  store.state.settings.amllEnableWordLevel = true;
  await tick();
  await idle();
  check(live().length, 'Returning to word mode failed');
  result.plain = true;
  page.setLyric(lines.filter((_, i) => i < 39 || i > 43));
  await tick();
  await seek(102000);
  await idle();
  const dots = core().interludeDots;
  check(
    dots.phase !== 'idle' &&
      dots.dots.children.length === 3 &&
      dots.dots.style.transform.startsWith('scale('),
    'Missing interlude dots'
  );
  result.interlude = true;
  page.setLyric(lines);
  await tick();
  await idle();
  store.state.showLyrics = false;
  await delay(650);
  check(
    !component().frameId &&
      bg.active.getRenderer().paused &&
      bg.standby.getRenderer().paused,
    'Hidden rendering continued'
  );
  store.state.showLyrics = true;
  await tick();
  await until(() => live().length > 0, 'No lyrics after reopening');
  await idle();
  masks();
  result.reopen = true;
  const root = page.$parent;
  check('windowVisible' in root, 'No window visibility owner');
  const changeCover = key => {
    player._currentTrack = {
      ...player.currentTrack,
      al: { ...player.currentTrack.al, picUrl: cover + '?v=' + key },
    };
  };
  changeCover('incoming');
  await until(() => bg.fades.length === 2, 'No background transition');
  const animation = bg.fades[0];
  check(
    animation.effect.getTiming().duration === 600,
    'Changed transition duration'
  );
  await delay(110);
  root.windowVisible = false;
  await tick();
  const frozen = animation.currentTime;
  await delay(120);
  check(
    bg.active.getRenderer().paused &&
      bg.standby.getRenderer().paused &&
      Math.abs(animation.currentTime - frozen) < 2,
    'Background not frozen'
  );
  changeCover('intermediate');
  await tick();
  changeCover('latest');
  await tick();
  check(!bg.loadingAlbum, 'Loading hidden artwork');
  root.windowVisible = true;
  await until(
    () => !bg.incomingAlbum && bg.activeAlbum.includes('latest'),
    'Incorrect album after crossfade'
  );
  check(
    bg.active.getRenderer().paused && bg.standby.getRenderer().paused,
    'Paused background still rendering'
  );
  result.crossfade = true;
  player.volume = 0;
  player.play();
  await until(
    () => player.playing && component().frameId,
    'Playback did not wake'
  );
  await delay(100);
  player.pause();
  await until(() => !player.playing, 'Muted pause failed');
  await idle();
  result.mutedPause = true;
  return result;
};
