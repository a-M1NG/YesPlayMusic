import { test, expect } from '@playwright/test';
import {
  VIEWPORT_HEIGHTS,
  VIEWPORT_WIDTHS,
  readLayoutThresholds,
  readViewportMetrics,
  waitForExpectedLayout,
  assertNoOverflow,
  openHome,
  openFirstPlaylist,
  playFirstTrack,
  assertCoverRowColumns,
  assertTrackListColumns,
  setRootFontSize,
  waitForTwoFrames,
} from './helpers';

const DETAIL_SIZES = [
  { width: 320, height: 640 },
  { width: 768, height: 900 },
  { width: 1440, height: 900 },
];

async function expectNavAndTabBar(page: any) {
  await expect(page.locator('[data-layout-block="nav"]')).toBeVisible();
  const metrics = await readViewportMetrics(page);
  const tabbar = page.locator('[data-layout-block="tabbar"]');
  const navigationLinks = page.locator(
    '[data-layout-block="nav"] .navigation-links'
  );
  if (metrics.layout === 'compact') {
    await expect(tabbar).toBeVisible();
    await expect(navigationLinks).toBeHidden();
  } else {
    await expect(tabbar).toBeHidden();
    await expect(navigationLinks).toBeVisible();
  }
}

test.describe('尺寸扫描矩阵', () => {
  for (const width of VIEWPORT_WIDTHS) {
    test('宽度 ' + width + 'px 下扫描全部高度', async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 800 });
      await openHome(page);

      // 首页：逐高度检查根元素布局、横向溢出、导航与 CoverRow 列数
      for (const height of VIEWPORT_HEIGHTS) {
        await page.setViewportSize({ width, height });
        const metrics = await waitForExpectedLayout(page);
        await waitForTwoFrames(page);
        await assertNoOverflow(page);
        await expectNavAndTabBar(page);
        const rows = await assertCoverRowColumns(page, metrics.rootFontSize);
        testInfo.attach('cover-rows-' + width + 'x' + height + '.json', {
          body: JSON.stringify(rows, null, 2),
          contentType: 'application/json',
        });
      }

      // 进入真实歌单并播放第一首，播放器出现后再扫描全部高度
      await openFirstPlaylist(page);
      await playFirstTrack(page);

      for (const height of VIEWPORT_HEIGHTS) {
        await page.setViewportSize({ width, height });
        const metrics = await waitForExpectedLayout(page);
        await waitForTwoFrames(page);
        await assertNoOverflow(page);
        await expectNavAndTabBar(page);
        await expect(
          page.locator('[data-layout-block="player"]')
        ).toBeVisible();
        await assertTrackListColumns(page, metrics.rootFontSize);
      }
    });
  }
});

test.describe('根字号缩放', () => {
  test('18px 根字号按比例移动阈值并减少列数', async ({ page }) => {
    await page.setViewportSize({ width: 660, height: 900 });
    await openHome(page);
    const rowsAt16 = await assertCoverRowColumns(page, 16);

    await setRootFontSize(page, 18);
    const metricsAt18 = await waitForExpectedLayout(page);
    expect(metricsAt18.rootFontSize).toBe(18);
    expect(metricsAt18.layout).toBe('compact');
    expect(metricsAt18.lyrics).toBe('stacked');
    const rowsAt18 = await assertCoverRowColumns(page, 18);
    const decreased = rowsAt18.some(
      (row, index) => row.columns < rowsAt16[index].columns
    );
    expect(decreased, '根字号增大后 CoverRow 列数应减少').toBe(true);

    // 18px 根字号：compactBelow = 936，splitMinWidth = 972，splitMinHeight = 540
    await page.setViewportSize({ width: 930, height: 900 });
    const compact = await waitForExpectedLayout(page);
    expect(compact.layout).toBe('compact');
    expect(compact.lyrics).toBe('stacked');

    await page.setViewportSize({ width: 960, height: 900 });
    const regularStacked = await waitForExpectedLayout(page);
    expect(regularStacked.layout).toBe('regular');
    expect(regularStacked.lyrics).toBe('stacked');

    await page.setViewportSize({ width: 1000, height: 900 });
    const regularSplit = await waitForExpectedLayout(page);
    expect(regularSplit.layout).toBe('regular');
    expect(regularSplit.lyrics).toBe('split');
  });

  test('20px 根字号按比例移动阈值并减少列数', async ({ page }) => {
    await page.setViewportSize({ width: 660, height: 900 });
    await openHome(page);
    const rowsAt16 = await assertCoverRowColumns(page, 16);

    await setRootFontSize(page, 20);
    const metricsAt20 = await waitForExpectedLayout(page);
    expect(metricsAt20.rootFontSize).toBe(20);
    expect(metricsAt20.layout).toBe('compact');
    expect(metricsAt20.lyrics).toBe('stacked');
    const rowsAt20 = await assertCoverRowColumns(page, 20);
    const decreased = rowsAt20.some(
      (row, index) => row.columns < rowsAt16[index].columns
    );
    expect(decreased, '根字号增大后 CoverRow 列数应减少').toBe(true);

    // 20px 根字号：compactBelow = 1040，splitMinWidth = 1080，splitMinHeight = 600
    await page.setViewportSize({ width: 1030, height: 900 });
    const compact = await waitForExpectedLayout(page);
    expect(compact.layout).toBe('compact');
    expect(compact.lyrics).toBe('stacked');

    await page.setViewportSize({ width: 1060, height: 900 });
    const regularStacked = await waitForExpectedLayout(page);
    expect(regularStacked.layout).toBe('regular');
    expect(regularStacked.lyrics).toBe('stacked');

    await page.setViewportSize({ width: 1110, height: 900 });
    const regularSplit = await waitForExpectedLayout(page);
    expect(regularSplit.layout).toBe('regular');
    expect(regularSplit.lyrics).toBe('split');
  });
});

test('手机旋转：390×844 → 844×390 → 回退', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openHome(page);

  const portrait = await waitForExpectedLayout(page);
  expect(portrait.layout).toBe('compact');
  expect(portrait.lyrics).toBe('stacked');
  await assertNoOverflow(page);
  await expectNavAndTabBar(page);

  await page.setViewportSize({ width: 844, height: 390 });
  const landscape = await waitForExpectedLayout(page);
  expect(landscape.layout).toBe('compact');
  expect(landscape.lyrics).toBe('stacked');
  await assertNoOverflow(page);
  // 横向后宽度足够，但高度不足仍然按紧凑布局处理
  await expectNavAndTabBar(page);

  await page.setViewportSize({ width: 390, height: 844 });
  const restored = await waitForExpectedLayout(page);
  expect(restored.layout).toBe('compact');
  expect(restored.lyrics).toBe('stacked');
  await assertNoOverflow(page);
  await expectNavAndTabBar(page);
});

test('结构切换：宽度从 1440 连续收紧到 320', async ({ page }, testInfo) => {
  const thresholds = readLayoutThresholds();
  const step = 8;
  await page.setViewportSize({ width: 1440, height: 900 });
  await openHome(page);

  const samples: any[] = [];
  for (let width = 1440; width >= 320; width -= step) {
    await page.setViewportSize({ width, height: 900 });
    const metrics = await waitForExpectedLayout(page);
    samples.push({
      requestedWidth: width,
      width: metrics.width,
      layout: metrics.layout,
      lyrics: metrics.lyrics,
    });
  }

  const transitions: any[] = [];
  for (let index = 1; index < samples.length; index += 1) {
    const previous = samples[index - 1];
    const current = samples[index];
    if (previous.layout !== current.layout) {
      transitions.push({
        kind: 'layout',
        from: previous.layout,
        to: current.layout,
        lastBefore: previous.width,
        firstAfter: current.width,
      });
    }
    if (previous.lyrics !== current.lyrics) {
      transitions.push({
        kind: 'lyrics',
        from: previous.lyrics,
        to: current.lyrics,
        lastBefore: previous.width,
        firstAfter: current.width,
      });
    }
  }

  testInfo.attach('layout-transitions.json', {
    body: JSON.stringify({ thresholds, step, transitions, samples }, null, 2),
    contentType: 'application/json',
  });

  expect(transitions.length, '应该只发生两次结构切换').toBe(2);
  const layoutSwitch = transitions.find(item => item.kind === 'layout');
  const lyricsSwitch = transitions.find(item => item.kind === 'lyrics');
  expect(layoutSwitch).toMatchObject({
    from: 'regular',
    to: 'compact',
  });
  expect(lyricsSwitch).toMatchObject({
    from: 'split',
    to: 'stacked',
  });
  expect(
    layoutSwitch.lastBefore,
    '紧凑布局切换点应不小于 compactBelow'
  ).toBeGreaterThanOrEqual(thresholds.compactBelow);
  expect(
    layoutSwitch.firstAfter,
    '紧凑布局切换点应小于 compactBelow'
  ).toBeLessThan(thresholds.compactBelow);
  expect(
    layoutSwitch.lastBefore - layoutSwitch.firstAfter,
    '紧凑布局切换点之间的跨度不应超过扫描步长'
  ).toBeLessThanOrEqual(step);

  expect(
    lyricsSwitch.lastBefore,
    '歌词分栏切换点应不小于 splitMinWidth'
  ).toBeGreaterThanOrEqual(thresholds.splitMinWidth);
  expect(
    lyricsSwitch.firstAfter,
    '歌词分栏切换点应小于 splitMinWidth'
  ).toBeLessThan(thresholds.splitMinWidth);
  expect(
    lyricsSwitch.lastBefore - lyricsSwitch.firstAfter,
    '歌词分栏切换点之间的跨度不应超过扫描步长'
  ).toBeLessThanOrEqual(step);

  const last = samples[samples.length - 1];
  expect(last.layout).toBe('compact');
  expect(last.lyrics).toBe('stacked');
  expect(last.width).toBeLessThanOrEqual(320);
});

test.describe('详情页', () => {
  test('歌单详情页在各尺寸无横向溢出', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openHome(page);
    await openFirstPlaylist(page);
    for (const size of DETAIL_SIZES) {
      await page.setViewportSize(size);
      await waitForExpectedLayout(page);
      await assertNoOverflow(page);
      await expect(page.locator('.playlist-info')).toBeVisible();
      await expect(page.locator('.playlist .track-list')).toBeVisible();
    }
  });

  test('设置页在各尺寸无横向溢出', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/settings', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.settings-page');
    for (const size of DETAIL_SIZES) {
      await page.setViewportSize(size);
      await waitForExpectedLayout(page);
      await assertNoOverflow(page);
      await expect(page.locator('.settings-page')).toBeVisible();
      await expect(page.locator('.settings-page .item').first()).toBeVisible();
    }
  });

  test('登录页在各尺寸无横向溢出', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/login', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.login .card');
    for (const size of DETAIL_SIZES) {
      await page.setViewportSize(size);
      await waitForExpectedLayout(page);
      await assertNoOverflow(page);
      await expect(page.locator('.login .card').first()).toBeVisible();
    }
  });
});

test('桌面设置页截图回归', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/settings', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.settings-page');
  await page.evaluate(async () => {
    await document.fonts.ready;
    return true;
  });
  await waitForTwoFrames(page);
  await expect(page).toHaveScreenshot('desktop-settings.png', {
    animations: 'disabled',
    maxDiffPixelRatio: 0.02,
  });
});
