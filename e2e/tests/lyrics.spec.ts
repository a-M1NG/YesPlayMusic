import { test, expect } from '@playwright/test';
import {
  assertNoOverflow,
  openHome,
  openFirstPlaylist,
  openPlaylistById,
  playFirstTrack,
  openLyricsPage,
  waitForExpectedLayout,
  waitForTwoFrames,
} from './helpers';

async function prepareLyricsPage(
  page: any,
  width: number,
  height: number,
  realFlow = false
) {
  await page.setViewportSize({ width, height });
  if (realFlow) {
    await openHome(page);
    await openFirstPlaylist(page);
  } else {
    // 非真实流程用例直接进入固定歌单，减少首页推荐接口的等待
    await openPlaylistById(page);
  }
  await playFirstTrack(page);
  await openLyricsPage(page);
  await expect(page.locator('.lyrics-page')).toBeVisible();
  await expect(page.locator('[data-layout-block="player"]')).toBeVisible();
}

async function expectPane(page: any, pane: 'cover' | 'lyric') {
  await expect
    .poll(() => page.locator('.lyrics-page').getAttribute('data-pane'), {
      message: '歌词页应暴露 data-pane=' + pane,
    })
    .toBe(pane);
  await expect(page.locator('.lyrics-page')).toHaveClass(
    new RegExp('pane-' + pane)
  );
}

async function expectSplitSidesVisible(page: any) {
  const left = await page.locator('.lyrics-page .left-side').boundingBox();
  const right = await page.locator('.lyrics-page .right-side').boundingBox();
  expect(left, '分栏布局下左侧封面栏应有盒子').not.toBeNull();
  expect(right, '分栏布局下右侧歌词栏应有盒子').not.toBeNull();
  expect(left!.width).toBeGreaterThan(0);
  expect(left!.height).toBeGreaterThan(0);
  expect(right!.width).toBeGreaterThan(0);
  expect(right!.height).toBeGreaterThan(0);
}

async function expectStackedExclusive(page: any, pane: 'cover' | 'lyric') {
  const left = page.locator('.lyrics-page .left-side');
  const right = page.locator('.lyrics-page .right-side');
  if (pane === 'cover') {
    await expect(left).toBeVisible();
    await expect(right).toBeHidden();
  } else {
    await expect(left).toBeHidden();
    await expect(right).toBeVisible();
  }
}

async function clickBlankLyricsArea(page: any) {
  const body = page.locator('.lyrics-page .lyrics-body');
  const point = await body.evaluate((element: any) => {
    const rect = element.getBoundingClientRect();
    const candidates = [];
    for (const fx of [0.01, 0.05, 0.5, 0.95, 0.99]) {
      for (const fy of [0.02, 0.1, 0.5, 0.9, 0.98]) {
        candidates.push({
          x: rect.left + rect.width * fx,
          y: rect.top + rect.height * fy,
        });
      }
    }
    for (const candidate of candidates) {
      const target = document.elementFromPoint(candidate.x, candidate.y);
      if (!target) continue;
      if (
        target.closest(
          '[class*="lyricLine"], [class*="interludeDots"], [class*="bgWrapper"], .context-menu, button'
        )
      ) {
        continue;
      }
      return {
        x: candidate.x - rect.left,
        y: candidate.y - rect.top,
      };
    }
    return { x: Math.max(4, rect.width - 4), y: 4 };
  });
  await body.click({ position: point });
}

async function dispatchCoverSwipe(page: any, deltaY: number) {
  const cover = page.locator('.lyrics-page .left-side .cover');
  const box = await cover.boundingBox();
  expect(box).not.toBeNull();
  const point = {
    x: box!.x + box!.width / 2,
    y: box!.y + box!.height / 2,
  };
  await cover.evaluate(
    (element: any, params: any) => {
      const makeTouch = (x: number, y: number) =>
        new Touch({
          identifier: 1,
          target: element,
          clientX: x,
          clientY: y,
          pageX: x,
          pageY: y,
          screenX: x,
          screenY: y,
        });
      const start = makeTouch(params.x, params.y);
      element.dispatchEvent(
        new TouchEvent('touchstart', {
          bubbles: true,
          cancelable: true,
          touches: [start],
          targetTouches: [start],
          changedTouches: [start],
        })
      );
      const move = makeTouch(params.x, params.y + params.deltaY);
      element.dispatchEvent(
        new TouchEvent('touchmove', {
          bubbles: true,
          cancelable: true,
          touches: [move],
          targetTouches: [move],
          changedTouches: [move],
        })
      );
      element.dispatchEvent(
        new TouchEvent('touchend', {
          bubbles: true,
          cancelable: true,
          touches: [],
          targetTouches: [],
          changedTouches: [move],
        })
      );
    },
    { x: point.x, y: point.y, deltaY }
  );
}

test.describe('歌词页', () => {
  test('真实流程：首页 → 歌单 → 播放第一首 → 点击播放器进入歌词页并返回关闭', async ({
    page,
  }) => {
    await prepareLyricsPage(page, 390, 844, true);

    await expect(page.locator('html')).toHaveAttribute(
      'data-lyrics',
      'stacked'
    );
    await expect(page.locator('.lyrics-page')).toHaveClass(/is-stacked/);
    await expectPane(page, 'cover');
    await expectStackedExclusive(page, 'cover');
    await assertNoOverflow(page);

    await page.locator('.lyrics-page .close-button').first().click();
    await expect(page.locator('.lyrics-page')).toBeHidden();
    await expect(page.locator('[data-layout-block="main"]')).toBeVisible();
    await expect(page.locator('[data-layout-block="player"]')).toBeVisible();
  });

  test('stacked 封面态与歌词态互相切换', async ({ page }) => {
    await prepareLyricsPage(page, 390, 844);
    await expectPane(page, 'cover');
    await expectStackedExclusive(page, 'cover');
    await expect(page.locator('.lyrics-page .lyric-topbar')).toBeHidden();
    await expect(page.locator('.lyrics-page .more-button')).toBeVisible();

    await page.locator('.lyrics-page .left-side .cover').click();
    await expectPane(page, 'lyric');
    await expectStackedExclusive(page, 'lyric');
    await expect(page.locator('.lyrics-page .lyric-topbar')).toBeVisible();
    await expect(
      page.locator('.lyrics-page .lyric-topbar-title')
    ).not.toBeEmpty();
    await expect(
      page.locator('.lyrics-page .lyric-topbar-artist')
    ).not.toBeEmpty();
    await expect(page.locator('.lyrics-page .more-button')).toBeHidden();

    // 点击歌词区域的空白处返回封面态
    await clickBlankLyricsArea(page);
    await expectPane(page, 'cover');
    await expectStackedExclusive(page, 'cover');

    // 鼠标拖动超过阈值不应切换面板
    const cover = page.locator('.lyrics-page .left-side .cover');
    const box = await cover.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.mouse.down();
    await page.mouse.move(
      box!.x + box!.width / 2 + 40,
      box!.y + box!.height / 2 + 8,
      { steps: 5 }
    );
    await page.mouse.up();
    await expectPane(page, 'cover');
  });

  test('1024×768 与 1180×820 为分栏且两侧可见', async ({ page }) => {
    await prepareLyricsPage(page, 1024, 768);
    const first = await waitForExpectedLayout(page);
    expect(first.lyrics).toBe('split');
    await expect(page.locator('html')).toHaveAttribute('data-lyrics', 'split');
    await expect(page.locator('.lyrics-page')).not.toHaveClass(/is-stacked/);
    await expect(page.locator('.lyrics-page .lyric-topbar')).toBeHidden();
    const maxWidth = await page
      .locator('.lyrics-page .lyrics-container')
      .evaluate(element => getComputedStyle(element).maxWidth);
    expect(maxWidth).toBe('100%');
    await waitForTwoFrames(page);
    await expectSplitSidesVisible(page);
    await assertNoOverflow(page);

    // 分栏下点击封面不应切换面板状态
    const paneBefore = await page
      .locator('.lyrics-page')
      .getAttribute('data-pane');
    await page.locator('.lyrics-page .left-side .cover').click();
    await page.waitForTimeout(300);
    expect(await page.locator('.lyrics-page').getAttribute('data-pane')).toBe(
      paneBefore
    );

    await page.setViewportSize({ width: 1180, height: 820 });
    const second = await waitForExpectedLayout(page);
    expect(second.lyrics).toBe('split');
    await expect(page.locator('html')).toHaveAttribute('data-lyrics', 'split');
    await waitForTwoFrames(page);
    await expectSplitSidesVisible(page);
    await assertNoOverflow(page);
  });

  test('844×390 为 stacked 且只显示当前面板', async ({ page }) => {
    await prepareLyricsPage(page, 390, 844);
    await expectPane(page, 'cover');

    await page.setViewportSize({ width: 844, height: 390 });
    const metrics = await waitForExpectedLayout(page);
    expect(metrics.layout).toBe('compact');
    expect(metrics.lyrics).toBe('stacked');
    await expect(page.locator('html')).toHaveAttribute(
      'data-lyrics',
      'stacked'
    );
    await expect(page.locator('.lyrics-page')).toHaveClass(/is-stacked/);
    await expectPane(page, 'cover');
    await expectStackedExclusive(page, 'cover');
    await assertNoOverflow(page);
  });

  test('歌词态下从 390×844 改到 900×700 自动切分栏', async ({ page }) => {
    await prepareLyricsPage(page, 390, 844);
    await page.locator('.lyrics-page .left-side .cover').click();
    await expectPane(page, 'lyric');
    await expectStackedExclusive(page, 'lyric');

    await page.setViewportSize({ width: 900, height: 700 });
    const metrics = await waitForExpectedLayout(page);
    expect(metrics.lyrics).toBe('split');
    await expect(page.locator('html')).toHaveAttribute('data-lyrics', 'split');
    await expect(page.locator('.lyrics-page')).not.toHaveClass(/is-stacked/);
    await waitForTwoFrames(page);
    await expectSplitSidesVisible(page);
    await assertNoOverflow(page);
  });
});

test.describe('歌词页触摸手势', () => {
  test.use({ hasTouch: true });

  test('封面下滑关闭歌词页', async ({ page }) => {
    await prepareLyricsPage(page, 390, 844);
    await expectPane(page, 'cover');

    await dispatchCoverSwipe(page, 140);
    await expect(page.locator('.lyrics-page')).toBeHidden();
  });
});
