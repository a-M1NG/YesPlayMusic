// node --test tools/amll/verify-core.cjs
// 直接载入应用依赖中的两种产物。以下只构造弹簧和遮罩，不创建播放器。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const dist = path.dirname(require.resolve('@applemusic-like-lyrics/core'));
global.MouseEvent = class MouseEvent {};

for (const ext of ['mjs', 'cjs']) {
  const file = path.join(dist, 'amll-core.' + ext);
  const source = fs.readFileSync(file, 'utf8');
  test(ext + ' 已应用缩放、圆点、挂载和索引补丁', () => {
    assert.match(source, /this\.dots\.appendChild\(this\.dot0\)/);
    assert.match(source, /this\.element\.children\[0\]\.style\.transform/);
    assert.match(source, /supportsFrameInvalidation = true/);
    assert.doesNotMatch(
      source,
      /currentLyricGroups\.indexOf\(this\)|groups\.indexOf\(this\)/
    );
    assert.ok(
      fs
        .readFileSync(path.join(dist, 'style.css'), 'utf8')
        .includes('& > div > *')
    );
  });
  test(ext + ' 弹簧静止、延迟目标、参数变化及滚动覆盖旧目标', async () => {
    const core =
      ext === 'cjs' ? require(file) : await import(pathToFileURL(file).href);
    const spring = new core.spring.Spring(20);
    const update = () => spring.update(1000 / 60);
    const settle = () => {
      for (let i = 0; i < 600 && !spring.arrived(); i++) update();
      update();
      assert.ok(spring.arrived());
      assert.equal(spring.currentPosition, spring.targetPosition);
    };
    spring.setTargetPosition(100, 250);
    assert.ok(!spring.arrived());
    update();
    assert.equal(spring.currentPosition, 20);
    spring.setPosition(900);
    for (let i = 0; i < 60; i++) update();
    assert.equal(spring.currentPosition, 900);
    spring.updateParams({ damping: 28 }, 100);
    spring.setTargetPosition(125, 150);
    settle();
    assert.equal(spring.params.damping, 28);
    assert.equal(spring.currentPosition, 125);
    const solver = spring.currentSolver;
    for (let i = 0; i < 360; i++) update();
    assert.equal(spring.currentSolver, solver);
    spring.setTargetPosition(-14);
    update();
    assert.notEqual(spring.currentPosition, 125);
    settle();
  });
  test(ext + ' 遮罩边缘、零宽、跨越整行、倒退与重复时间', () => {
    const segment = source.slice(
      source.indexOf('const bright = "rgb(0 0 0 / var(--bright-mask-alpha'),
      source.indexOf(
        '//#region src/lyric-player/dom/animation/mask/animator-web.ts'
      )
    );
    const Animator = Function(segment + '; return CalcMaskAnimator;')();
    const writes = [];
    const word = (startTime, endTime, width) => ({
      mainElement: { style: {} },
      startTime,
      endTime,
      width,
      padding: 18,
      height: 40,
    });
    const words = [
      word(1000, 1350, 40),
      word(1340, 1620, 0),
      word(1500, 1500, 27),
      word(1550, 1820, 72),
    ];
    const animator = new Animator(words, {
      wordFadeWidth: 0.5,
      lineStyle: {
        setProperty(name, t) {
          assert.equal(name, '--amll-player-time');
          writes.push(Number(t));
        },
      },
    });
    animator.apply();
    const position = (w, t) => {
      const fade = w.height * 0.5,
        wtotal = w.width + w.padding * 2;
      return Math.max(
        -wtotal - fade,
        Math.min(
          0,
          w.padding -
            wtotal -
            fade / 2 +
            ((t - w.startTime) * w.width) / Math.max(1, w.endTime - w.startTime)
        )
      );
    };
    for (const t of [
      0, 50, 760, 1000, 1040, 1600, 1830, 2300, 8000, 0, 1000, 5000,
    ]) {
      animator.syncPlayerTime(t);
      for (const w of words)
        assert.equal(position(w, writes.at(-1)), position(w, t));
    }
    assert.equal(writes.length, 10);
    const count = writes.length;
    animator.syncPlayerTime(5100);
    assert.equal(writes.length, count);
    const empty = new Animator([], {});
    empty.apply();
    empty.syncPlayerTime(0);
  });
}
