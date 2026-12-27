import { test, expect, type Page } from '@playwright/test';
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

async function expectSplitSidesVisible(page: Page) {
  await expect(page.locator('.lyrics-page .right-side')).toBeVisible();
  await expect(
    page.locator('.lyrics-page .right-side .lyrics-container')
  ).toBeVisible();
  const left = await page.locator('.lyrics-page .left-side').boundingBox();
  const right = await page.locator('.lyrics-page .right-side').boundingBox();
  expect(left, '分栏布局下左侧封面栏应有盒子').not.toBeNull();
  expect(right, '分栏布局下右侧歌词栏应有盒子').not.toBeNull();
  expect(left!.width).toBeGreaterThan(0);
  expect(left!.height).toBeGreaterThan(0);
  expect(right!.width).toBeGreaterThan(0);
  expect(right!.height).toBeGreaterThan(0);
  expect(left!.x + left!.width, '封面与歌词两栏之间应有间距').toBeLessThan(
    right!.x
  );
  expect(right!.x + right!.width).toBeLessThanOrEqual(
    page.viewportSize()!.width + 1
  );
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
  const findPosition = () =>
    body.evaluate((element: any) => {
      const bodyRect = element.getBoundingClientRect();
      if (bodyRect.width === 0 || bodyRect.height === 0) return null;
      const topbar = document.querySelector('.lyrics-page .lyric-topbar');
      const controls = document.querySelector('.lyrics-page .lyric-controls');
      const controlsVisible = Boolean(
        controls && controls.classList.contains('is-visible')
      );
      const minY =
        Math.max(
          bodyRect.top,
          topbar ? topbar.getBoundingClientRect().bottom : bodyRect.top
        ) + 6;
      const maxY =
        Math.min(
          bodyRect.bottom,
          controlsVisible
            ? controls.getBoundingClientRect().top
            : bodyRect.bottom
        ) - 6;
      if (maxY <= minY) return null;
      const player = document.querySelector('.amll-lyric-player');
      const lineRects = player
        ? Array.from(player.querySelectorAll('[class*="lyricLineWrapper"]'))
            .map(wrapper => wrapper.getBoundingClientRect())
            .filter(rect => rect.width > 0 && rect.height > 0)
        : [];
      const isBlocked = (x: number, y: number) => {
        const target = document.elementFromPoint(x, y);
        if (!target) return true;
        if (
          target.closest(
            '.lyric-topbar, .lyric-controls, .context-menu, button'
          )
        ) {
          return true;
        }
        const caret = document.caretRangeFromPoint(x, y);
        if (
          caret &&
          caret.startContainer.nodeType === Node.TEXT_NODE &&
          (caret.startContainer.textContent || '').trim()
        ) {
          const textParent = caret.startContainer.parentElement;
          if (
            textParent &&
            (target === textParent || textParent.contains(target))
          ) {
            return true;
          }
        }
        return false;
      };
      const xs = [
        bodyRect.left + 8,
        bodyRect.right - 8,
        bodyRect.left + bodyRect.width / 2,
      ];
      for (let y = minY + 2; y <= maxY - 2; y += 4) {
        const covered = lineRects.some(
          rect => y >= rect.top - 2 && y <= rect.bottom + 2
        );
        if (covered) continue;
        for (const x of xs) {
          if (!isBlocked(x, y)) {
            return { x: x - bodyRect.left, y: y - bodyRect.top };
          }
        }
      }
      for (let y = minY + 2; y <= maxY - 2; y += 6) {
        for (const x of xs) {
          if (!isBlocked(x, y)) {
            return { x: x - bodyRect.left, y: y - bodyRect.top };
          }
        }
      }
      return null;
    });
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const point = await findPosition();
    if (point) {
      await body.click({ position: point });
      return;
    }
    await page.waitForTimeout(100);
  }
  throw new Error('找不到可点击的歌词空白区域');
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
  test.use({ isMobile: true, hasTouch: true });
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

    // 歌词态控制栏默认隐藏：第一次点空白只显示控制栏，第二次才回封面
    await clickBlankLyricsArea(page);
    await expect(page.locator('.lyrics-page .lyric-controls')).toHaveClass(
      /is-visible/
    );
    await expectPane(page, 'lyric');
    await clickBlankLyricsArea(page);
    await expectPane(page, 'cover');
    await expectStackedExclusive(page, 'cover');
    // 等 Hero 动画结束再测封面拖拽，避免读到过渡中的封面位置
    await expect(page.locator('.lyrics-hero')).toHaveCount(0);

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

  test('手机横屏保持单面板，封面在左、播放控制在右', async ({ page }) => {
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
    const html = page.locator('html');
    await expect(html).toHaveAttribute('data-device', 'phone');
    await expect(html).toHaveAttribute('data-orientation', 'landscape');
    await expect(page.locator('.lyrics-page')).toHaveClass(/wide-cover/);
    await expect(page.locator('.lyrics-page')).not.toHaveClass(
      /slide-up-enter-active/
    );
    // 左侧面板自身有 0.5 秒过渡，横屏布局生效后再检查纵向溢出。
    await expect(page.locator('.lyrics-page .left-side')).toHaveCSS(
      'padding-top',
      '48px'
    );
    await waitForTwoFrames(page);
    const boxes = await page
      .locator('.lyrics-page .left-side')
      .evaluate(panel => {
        const read = (selector: string) => {
          const rect = panel.querySelector(selector)?.getBoundingClientRect();
          if (!rect) throw Error('找不到 ' + selector);
          return {
            top: rect.top,
            bottom: rect.bottom,
            left: rect.left,
            right: rect.right,
            width: rect.width,
            height: rect.height,
          };
        };
        return {
          art: read('.cover-container'),
          controls: read('.controls'),
          progress: read('.progress-bar'),
          play: read('#play'),
          queue: read('.media-queue-button'),
          columns: getComputedStyle(
            panel.firstElementChild!
          ).gridTemplateColumns.split(/\s+/).length,
          overflow: panel.scrollHeight - panel.clientHeight,
        };
      });
    expect(boxes.columns).toBe(2);
    expect(boxes.art.right).toBeLessThan(boxes.controls.left);
    expect(Math.abs(boxes.art.width - boxes.art.height)).toBeLessThanOrEqual(1);
    expect(
      Math.abs(boxes.art.width - Math.min(844 * 0.39, 390 - 66))
    ).toBeLessThanOrEqual(1);
    expect(boxes.progress.bottom).toBeLessThan(boxes.play.top);
    expect(boxes.play.bottom).toBeLessThan(boxes.queue.top);
    expect(boxes.queue.bottom).toBeLessThanOrEqual(390);
    expect(boxes.overflow).toBeLessThanOrEqual(1);
    await assertNoOverflow(page);
    await page.locator('.lyrics-page .left-side .cover').click();
    await expectPane(page, 'lyric');
    await expectStackedExclusive(page, 'lyric');
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(html).toHaveAttribute('data-orientation', 'portrait');
    await expect(page.locator('.lyrics-page')).not.toHaveClass(/wide-cover/);
    await expectPane(page, 'lyric');
    await expectStackedExclusive(page, 'lyric');
  });

  test('平板歌词态从 700×900 旋转到 900×700 并返回竖屏', async ({ page }) => {
    await prepareLyricsPage(page, 700, 900);
    await expect(page.locator('html')).toHaveAttribute('data-device', 'tablet');
    await expect(page.locator('.lyrics-page')).toHaveClass(/tablet-portrait/);
    const actions = page.locator(
      '.lyrics-page .left-side .media-controls.tablet-actions'
    );
    await expect(actions).toBeVisible();
    await actions.locator('.tablet-lyrics').tap();
    await expectPane(page, 'lyric');
    await expectStackedExclusive(page, 'lyric');

    await page.setViewportSize({ width: 900, height: 700 });
    const metrics = await waitForExpectedLayout(page);
    expect(metrics.lyrics).toBe('split');
    await expect(page.locator('html')).toHaveAttribute('data-lyrics', 'split');
    await expect(page.locator('.lyrics-page')).not.toHaveClass(/is-stacked/);
    await waitForTwoFrames(page);
    await expectSplitSidesVisible(page);
    await expect(actions).toBeHidden();
    await expect(page.locator('.lyrics-page')).toHaveClass(/tablet-split/);
    await expect(
      page.locator('.lyrics-page .media-queue-button')
    ).toBeVisible();
    await expect(page.locator('.lyrics-page .lyrics-container')).toHaveCSS(
      'max-width',
      'none'
    );
    await expect(page.locator('.lyrics-page .lyrics-container')).toHaveCSS(
      'padding-left',
      '0px'
    );
    await assertNoOverflow(page);
    await page.setViewportSize({ width: 700, height: 900 });
    await expect(page.locator('html')).toHaveAttribute(
      'data-lyrics',
      'stacked'
    );
    await expect(page.locator('.lyrics-page')).toHaveClass(/tablet-portrait/);
    await expectPane(page, 'lyric');
    await expectStackedExclusive(page, 'lyric');
    await assertNoOverflow(page);
    await page.locator('.lyrics-page .lyric-topbar-cover').tap();
    await expectPane(page, 'cover');
    await expectStackedExclusive(page, 'cover');
    await expect(actions).toBeVisible();
    await expect(actions.locator('.tablet-mode')).toBeEnabled();
  });
});

test.describe('歌词页触摸手势', () => {
  test.use({ hasTouch: true, isMobile: true });

  test('封面下滑关闭歌词页', async ({ page }) => {
    await prepareLyricsPage(page, 390, 844);
    await expectPane(page, 'cover');

    await dispatchCoverSwipe(page, 140);
    await expect(page.locator('.lyrics-page')).toBeHidden();
  });
});

test.describe('桌面歌词页', () => {
  test.use({ hasTouch: false, isMobile: false });
  test('1024×768 与 1180×820 为分栏且两侧可见', async ({ page }) => {
    await prepareLyricsPage(page, 1024, 768);
    await expect(page.locator('html')).toHaveAttribute(
      'data-device',
      'desktop'
    );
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
});
