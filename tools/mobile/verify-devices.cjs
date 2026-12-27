// node --test tools/mobile/verify-devices.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const policy = require('../../src/utils/viewportPolicy');
const { LAYOUT_THRESHOLDS } = require('../../src/utils/viewportLimits');

function check(
  width,
  height,
  {
    screen = [width, height],
    nativeWidth,
    android = false,
    coarse = false,
    ua = '',
    platform = '',
    touch = 0,
    rem = 16,
  } = {}
) {
  return policy(
    {
      document: {
        documentElement: { dataset: { smallestWidthDp: nativeWidth } },
      },
      navigator: { userAgent: ua, platform, maxTouchPoints: touch },
      androidBridge: android ? {} : undefined,
      matchMedia: () => ({ matches: coarse }),
      screen: { width: screen[0], height: screen[1] },
    },
    width,
    height,
    rem,
    LAYOUT_THRESHOLDS
  );
}
test('手机横屏与大屏手机不会切换到平板模式', () => {
  for (const dp of [390, 480, 599]) {
    const s = check(960, 600, {
      screen: [1280, 800],
      nativeWidth: dp,
      android: true,
    });
    assert.equal(s.device, 'phone');
    assert.equal(s.lyrics, 'stacked');
    assert.equal(s.mode, 'compact');
  }
});
test('平板接入鼠标或进入窄分屏时仍保留设备类别，按窗口空间选择分栏', () => {
  const hints = { android: true, nativeWidth: 600 };
  const wide = check(800, 600, hints);
  assert.equal(wide.device, 'tablet');
  assert.equal(wide.lyrics, 'split');
  const narrow = check(600, 512, hints);
  assert.equal(narrow.device, 'tablet');
  assert.equal(narrow.lyrics, 'stacked');
  assert.equal(check(1024, 420, hints).lyrics, 'stacked');
  assert.equal(check(800, 600, { ...hints, rem: 20 }).lyrics, 'stacked');
});
test('宽竖屏平板、桌面模式的 iPad 和 Android 浏览器', () => {
  for (const extra of [
    { platform: 'MacIntel', touch: 5 },
    { ua: 'Android 16' },
    { coarse: true },
  ]) {
    const s = check(1024, 1366, extra);
    assert.equal(s.device, 'tablet');
    assert.equal(s.lyrics, 'stacked');
    assert.equal(s.mode, 'compact');
    assert.equal(check(1366, 1024, extra).lyrics, 'split');
  }
});
test('同样宽度的触屏手机和小型平板可分别识别', () => {
  assert.equal(
    check(800, 600, { screen: [412, 915], coarse: true }).device,
    'phone'
  );
  assert.equal(
    check(800, 600, { screen: [1280, 800], coarse: true }).device,
    'tablet'
  );
});
test('桌面窗口仍按可用空间和根字号切换', () => {
  assert.equal(check(390, 844).device, 'desktop');
  assert.equal(check(832, 900).mode, 'regular');
  assert.equal(check(863, 900).lyrics, 'stacked');
  assert.equal(check(864, 900).lyrics, 'split');
  assert.equal(check(1000, 900, { rem: 20 }).lyrics, 'stacked');
  assert.equal(check(1440, 900, { platform: 'MacIntel' }).device, 'desktop');
});
