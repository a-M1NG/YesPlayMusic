// node --test tools/mobile/verify-tablet-cover.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Color = require('color');
const { tabletCoverGradient } = require('../../src/utils/tabletCover.js');

function swatch(hex, population) {
  return { rgb: Color(hex).rgb().array(), population };
}

function stops(swatches) {
  const css = tabletCoverGradient(swatches);
  const match =
    /^linear-gradient\(135deg, (#[0-9a-f]{6}), (#[0-9a-f]{6})\)$/i.exec(css);
  assert.ok(match, css);
  assert.notEqual(match[1], match[2]);
  return [Color(match[1]), Color(match[2])];
}

test('空调色板和无效色块返回 null', () => {
  for (const value of [
    undefined,
    null,
    [],
    [null, { rgb: [0, 0, NaN], population: 10 }, swatch('#fff', 0)],
  ]) {
    assert.equal(tabletCoverGradient(value), null);
  }
});

test('相邻蓝色的合计面积超过单个棕色色块，排除明暗极端', () => {
  const colors = [
    swatch('#000', 300),
    swatch('#fff', 260),
    swatch('#674431', 120),
    swatch('#0464AA', 110),
    swatch('#047CC0', 100),
    swatch('#045CA4', 90),
    swatch('#0C3D69', 80),
  ];
  const gradient = stops(colors);
  for (const [i, hex] of ['#24567e', '#0e5081'].entries()) {
    Color(hex)
      .array()
      .forEach((value, channel) => {
        assert.ok(
          Math.abs(gradient[i].array()[channel] - value) <= 6,
          gradient[i].hex()
        );
      });
  }
  assert.equal(
    tabletCoverGradient(colors),
    tabletCoverGradient([...colors].reverse())
  );
});

test('灰度和低色差封面保留明暗，微小彩色装饰不改变主色', () => {
  for (const shade of ['#000', '#fff', '#868486']) {
    const [top, bottom] = stops([swatch(shade, 98), swatch('#ff0000', 2)]);
    assert.equal(top.saturationl(), 0);
    assert.equal(bottom.saturationl(), 0);
    assert.ok(top.lightness() > bottom.lightness());
  }
});

test('红色色相跨越 0° 时仍属于同一组', () => {
  for (const color of stops([
    swatch('#fe0020', 40),
    swatch('#fe2000', 40),
    swatch('#0f0', 60),
  ])) {
    assert.ok(Math.min(color.hue(), 360 - color.hue()) < 2);
  }
});

test('全色相范围的亮色封面均保留白字对比度', () => {
  const white = Color('#fff');
  for (let hue = 0; hue < 360; hue += 5) {
    const rgb = Color.hsl(hue, 100, 60).rgb().array();
    for (const color of stops([{ rgb, population: 1 }])) {
      assert.ok(color.contrast(white) >= 5, color.hex());
    }
  }
});
