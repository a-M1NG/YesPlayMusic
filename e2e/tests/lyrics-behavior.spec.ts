import { test, expect, type Page } from '@playwright/test';
import {
  openHome,
  openFirstPlaylist,
  openPlaylistById,
  playFirstTrack,
  openLyricsPage,
  waitForTwoFrames,
} from './helpers';

// 真实触摸布局下的面板记忆、封面与控制区尺寸、歌词入场及拖动后的模糊恢复。
const VIEWPORT = { width: 390, height: 844 };
const PLAYLIST_ID = 5278068783;

test.use({ locale: 'zh-CN', hasTouch: true, isMobile: true });

type HeroSample = {
  t: number;
  exists: boolean;
  scale: number | null;
  tx: number | null;
  ty: number | null;
  target: {
    display: string;
    visibility: string;
    opacity: string;
  } | null;
};

type HeroTimeline = {
  samples: HeroSample[];
  clickTime: number | null;
};

type LyricLineTop = {
  text: string;
  top: number;
  bottom: number;
  height: number;
};

type LineTopSample = {
  target: number;
  at: number;
  lines: LyricLineTop[];
};

async function expectPane(page: Page, pane: 'cover' | 'lyric') {
  await expect(page.locator('.lyrics-page')).toHaveAttribute('data-pane', pane);
}

async function enterFromPlaylist(page: Page, viewport = VIEWPORT) {
  await page.setViewportSize(viewport);
  await openPlaylistById(page, PLAYLIST_ID);
  await playFirstTrack(page);
  await openLyricsPage(page);
  await expect(page.locator('.lyrics-page')).toBeVisible();
  await expectPane(page, 'cover');
  await expect(page.locator('.lyrics-page .left-side')).toBeVisible();
  await expect(page.locator('.lyrics-page .lyric-controls')).not.toHaveClass(
    /is-visible/
  );
}

/** 真实流程：首页 → 第一个歌单 → 播放 → 播放器空白处进入歌词页 */
async function enterFromHome(page: Page) {
  await page.setViewportSize(VIEWPORT);
  await openHome(page);
  await openFirstPlaylist(page);
  await playFirstTrack(page);
  await openLyricsPage(page);
  await expect(page.locator('.lyrics-page')).toBeVisible();
  await expectPane(page, 'cover');
  await expect(page.locator('.lyrics-page .left-side')).toBeVisible();
}

async function switchToLyricPane(page: Page) {
  await page.locator('.lyrics-page .left-side .cover').click();
  await expectPane(page, 'lyric');
  await expect(page.locator('.lyrics-page .right-side')).toBeVisible();
  await expect(page.locator('.lyrics-page .lyric-topbar-back')).toBeVisible();
}

async function waitForHeroIdle(page: Page) {
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const hero = document.querySelector('.lyrics-hero');
          const pageElement = document.querySelector('.lyrics-page');
          const running = Boolean(
            pageElement && pageElement.classList.contains('hero-running')
          );
          return !hero?.getClientRects().length && !running;
        }),
      { message: 'Hero 动画应结束', timeout: 10_000 }
    )
    .toBe(true);
}

async function waitForVisibleLyricLines(page: Page, minimum = 1) {
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const player = document.querySelector('.amll-lyric-player');
          if (!player) return 0;
          return Array.from(
            player.querySelectorAll('[class*="lyricLineWrapper"]')
          ).filter(element => {
            const rect = element.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0;
          }).length;
        }),
      { message: '歌词行应完成渲染', timeout: 30_000 }
    )
    .toBeGreaterThanOrEqual(minimum);
}

/** 找一个应用会判定为空白的位置：优先歌词行之间的空隙，再退回行内无文字区域 */
async function findBlankLyricPosition(page: Page) {
  return page.locator('.lyrics-page .lyrics-body').evaluate(element => {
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
        controlsVisible ? controls.getBoundingClientRect().top : bodyRect.bottom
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
        target.closest('.lyric-topbar, .lyric-controls, .context-menu, button')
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
}

async function clickBlankLyricsArea(page: Page) {
  const body = page.locator('.lyrics-page .lyrics-body');
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const position = await findBlankLyricPosition(page);
    if (position) {
      await body.click({ position });
      return;
    }
    await page.waitForTimeout(100);
  }
  throw new Error('找不到可点击的歌词空白区域');
}

async function waitForLyricControlsSettled(page: Page) {
  await expect
    .poll(
      () =>
        page.locator('.lyrics-page .lyric-controls').evaluate(element => {
          const style = getComputedStyle(element);
          if (Number.parseFloat(style.opacity) < 1) return false;
          const matrix =
            style.transform === 'none'
              ? new DOMMatrixReadOnly()
              : new DOMMatrixReadOnly(style.transform);
          return Math.abs(matrix.m42) < 0.5;
        }),
      { message: '控制栏滑入过渡应结束', timeout: 5_000 }
    )
    .toBe(true);
}

/** 安装 Hero 采样器：记录 .lyrics-hero 是否可见、transform 与目标元素状态 */
async function startHeroSampler(page: Page, targetSelector: string) {
  await page.evaluate(
    ({ selector }) => {
      const state: any = {
        samples: [],
        clickTime: null,
        running: true,
        targetSelector: selector,
        onClick: null,
      };
      (window as any).__lyricsHeroSampler = state;
      const parse = (value: string) => {
        const matrix = /^matrix\(([^)]+)\)$/.exec(value);
        if (matrix) {
          const parts = matrix[1].split(',').map(Number);
          return {
            scale: Math.hypot(parts[0], parts[1]),
            tx: parts[4],
            ty: parts[5],
          };
        }
        const matrix3d = /^matrix3d\(([^)]+)\)$/.exec(value);
        if (matrix3d) {
          const parts = matrix3d[1].split(',').map(Number);
          return {
            scale: Math.hypot(parts[0], parts[1]),
            tx: parts[12],
            ty: parts[13],
          };
        }
        return { scale: null, tx: null, ty: null };
      };
      const readTarget = () => {
        const element = document.querySelector(state.targetSelector);
        if (!element) return null;
        const style = getComputedStyle(element);
        return {
          display: style.display,
          visibility: style.visibility,
          opacity: style.opacity,
        };
      };
      const tick = () => {
        if (!state.running) return;
        const layer = document.querySelector('.lyrics-hero');
        const hero = layer?.getClientRects().length ? layer : null;
        const motion = hero
          ? parse(getComputedStyle(hero).transform)
          : { scale: null, tx: null, ty: null };
        state.samples.push({
          t: performance.now(),
          exists: Boolean(hero),
          scale: motion.scale,
          tx: motion.tx,
          ty: motion.ty,
          target: readTarget(),
        });
        requestAnimationFrame(tick);
      };
      state.onClick = () => {
        if (state.clickTime === null) state.clickTime = performance.now();
      };
      window.addEventListener('click', state.onClick, true);
      requestAnimationFrame(tick);
    },
    { selector: targetSelector }
  );
}

async function stopHeroSampler(page: Page) {
  return page.evaluate(() => {
    const state = (window as any).__lyricsHeroSampler;
    if (!state) throw new Error('Hero 采样器未安装');
    state.running = false;
    if (state.onClick) {
      window.removeEventListener('click', state.onClick, true);
      state.onClick = null;
    }
    return { samples: state.samples, clickTime: state.clickTime };
  }) as Promise<HeroTimeline>;
}

/**
 * Hero 连续性：点击首帧存在、动画期间不连续缺失、transform 单调无回弹、
 * 消失后的下一帧目标元素立即可见。逐帧 35% 位移判据由专门的 Hero 用例覆盖，
 * 这里不重复，避免把入场稳定性用例变成掉帧敏感用例。
 */
function assertHeroContinuous(timeline: HeroTimeline) {
  const { samples, clickTime } = timeline;
  expect(clickTime, '应捕获到切换面板的点击事件').not.toBeNull();
  const clickIndex = samples.findIndex(
    sample => sample.t >= (clickTime as number)
  );
  expect(clickIndex, '点击之后应有帧采样').toBeGreaterThanOrEqual(0);
  const firstAfterClick = samples[clickIndex];
  const within25ms = samples
    .slice(clickIndex)
    .find(sample => sample.exists && sample.t - (clickTime as number) <= 25);
  expect(
    firstAfterClick.exists || Boolean(within25ms),
    '点击后的第 1 个采样帧（或 25ms 内）应显示 .lyrics-hero'
  ).toBe(true);

  const heroIndexes = samples.reduce<number[]>((list, sample, index) => {
    if (sample.exists) list.push(index);
    return list;
  }, []);
  expect(heroIndexes.length, '应采样到 .lyrics-hero 的动画帧').toBeGreaterThan(
    2
  );
  const firstHero = heroIndexes[0];
  const lastHero = heroIndexes[heroIndexes.length - 1];
  let gap = 0;
  let maxGap = 0;
  for (let index = firstHero; index <= lastHero; index += 1) {
    if (samples[index].exists) {
      gap = 0;
    } else {
      gap += 1;
      maxGap = Math.max(maxGap, gap);
    }
  }
  expect(
    maxGap,
    '.lyrics-hero 在动画期间不应连续缺失 2 帧'
  ).toBeLessThanOrEqual(1);

  const motion = samples
    .slice(firstHero, lastHero + 1)
    .filter(
      sample =>
        sample.exists &&
        typeof sample.scale === 'number' &&
        typeof sample.tx === 'number' &&
        typeof sample.ty === 'number'
    );
  expect(motion.length, 'Hero 运动帧应能读取 transform').toBeGreaterThan(3);
  const first = motion[0];
  const xDirection = Math.sign(motion[motion.length - 1].tx! - first.tx!);
  const yDirection = Math.sign(motion[motion.length - 1].ty! - first.ty!);
  for (let index = 1; index < motion.length; index += 1) {
    const prev = motion[index - 1];
    const curr = motion[index];
    expect(curr.scale!, 'Hero scale 应单调不增（无回弹）').toBeLessThanOrEqual(
      prev.scale! + 0.01
    );
    if (xDirection !== 0) {
      expect(
        (curr.tx! - prev.tx!) * xDirection,
        'Hero 横向 translate 应沿实际位移方向单调推进'
      ).toBeGreaterThanOrEqual(-0.75);
    }
    if (yDirection !== 0) {
      expect(
        (curr.ty! - prev.ty!) * yDirection,
        'Hero 纵向 translate 应沿实际位移方向单调推进'
      ).toBeGreaterThanOrEqual(-0.75);
    }
  }

  const after = samples[lastHero + 1] ? samples[lastHero + 1].target : null;
  expect(after, 'Hero 消失后下一帧应能读取目标元素').not.toBeNull();
  expect(after!.display, 'Hero 消失后目标元素不应是 display:none').not.toBe(
    'none'
  );
  expect(
    after!.visibility,
    'Hero 消失后目标元素 visibility 不应是 hidden'
  ).not.toBe('hidden');
  expect(
    parseFloat(after!.opacity),
    'Hero 消失后目标元素应立即可见（opacity 为 1）'
  ).toBeGreaterThanOrEqual(0.99);
}

/** 安装歌词行 top 采样器：点击后第 200ms 与第 900ms 各取一次可见行 */
async function startLineTopSampler(page: Page) {
  await page.evaluate(() => {
    const state: any = {
      start: null,
      samples: [],
      running: true,
      onClick: null,
    };
    (window as any).__lyricLineTopSampler = state;
    const normalize = (value: string | null) =>
      (value || '').replace(/\s+/g, '');
    const read = () => {
      const player = document.querySelector('.amll-lyric-player');
      if (!player) return [];
      return Array.from(player.querySelectorAll('[class*="lyricLineWrapper"]'))
        .map(wrapper => {
          const rect = wrapper.getBoundingClientRect();
          const main = wrapper.querySelector('[class*="lyricMainLine"]');
          return {
            text: normalize(main ? main.textContent : ''),
            top: rect.top,
            bottom: rect.bottom,
            height: rect.height,
          };
        })
        .filter(
          line =>
            line.text &&
            line.height > 0 &&
            line.bottom > 0 &&
            line.top < window.innerHeight
        );
    };
    state.onClick = () => {
      if (state.start === null) state.start = performance.now();
    };
    window.addEventListener('click', state.onClick, true);
    const tick = () => {
      if (!state.running) return;
      if (state.start !== null) {
        const elapsed = performance.now() - state.start;
        if (state.samples.length === 0 && elapsed >= 200) {
          state.samples.push({ target: 200, at: elapsed, lines: read() });
        }
        if (state.samples.length === 1 && elapsed >= 900) {
          state.samples.push({ target: 900, at: elapsed, lines: read() });
        }
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

async function stopLineTopSampler(page: Page) {
  return page.evaluate(() => {
    const state = (window as any).__lyricLineTopSampler;
    if (!state) throw new Error('歌词行采样器未安装');
    state.running = false;
    if (state.onClick) {
      window.removeEventListener('click', state.onClick, true);
      state.onClick = null;
    }
    return { samples: state.samples };
  }) as Promise<{ samples: LineTopSample[] }>;
}

/** 读取非当前行与当前行的 computed filter */
async function readLyricFilters(page: Page) {
  return page.evaluate(() => {
    const player = document.querySelector('.amll-lyric-player');
    if (!player) {
      return { lines: [], nonActive: 0, blurred: 0, active: 0 };
    }
    const lines = Array.from(
      player.querySelectorAll('[class*="lyricLineWrapper"]')
    )
      .map(wrapper => {
        const rect = wrapper.getBoundingClientRect();
        const main = wrapper.querySelector('[class*="lyricMainLine"]');
        const line = wrapper.querySelector(
          '[class*="lyricLine"]:not([class*="Wrapper"])'
        );
        const active = Boolean(
          main &&
            main.className
              .split(/\s+/)
              .some(name => name.indexOf('active') >= 0)
        );
        return {
          text: (main ? main.textContent : '').trim().slice(0, 30),
          active,
          height: rect.height,
          top: Math.round(rect.top),
          wrapperFilter: getComputedStyle(wrapper).filter,
          lineFilter: line ? getComputedStyle(line).filter : 'none',
        };
      })
      .filter(
        line =>
          line.text &&
          line.height > 0 &&
          line.top < window.innerHeight &&
          line.top + line.height > 0
      );
    const nonActive = lines.filter(line => !line.active);
    return {
      lines,
      nonActive: nonActive.length,
      blurred: nonActive.filter(
        line =>
          line.lineFilter.indexOf('blur(') >= 0 ||
          line.wrapperFilter.indexOf('blur(') >= 0
      ).length,
      unblurred: nonActive.filter(
        line =>
          line.lineFilter.indexOf('blur(') < 0 &&
          line.wrapperFilter.indexOf('blur(') < 0
      ).length,
      active: lines.filter(line => line.active).length,
    };
  });
}

/** 播放器空白处重新打开歌词页（关闭整页后使用） */
async function reopenLyricsPage(page: Page) {
  await page.locator('.player .playing .blank').first().click();
  await expect(page.locator('.lyrics-page')).toBeVisible({ timeout: 15_000 });
}

test.describe('歌词页面板记忆', () => {
  test('从歌词面板关闭整页后重新打开仍停在歌词面板', async ({ page }) => {
    await enterFromHome(page);
    await switchToLyricPane(page);
    await waitForHeroIdle(page);

    await page.locator('.lyrics-page .lyric-topbar-back').click();
    await expect(page.locator('.lyrics-page')).toBeHidden({ timeout: 10_000 });

    await reopenLyricsPage(page);
    await waitForHeroIdle(page);
    await expectPane(page, 'lyric');
    await expect(page.locator('.lyrics-page .right-side')).toBeVisible();
    await expect(page.locator('.lyrics-page .left-side')).toBeHidden();
  });

  test('从封面面板关闭整页后重新打开仍停在封面面板', async ({ page }) => {
    await enterFromHome(page);
    // 先经过歌词面板，再回到封面面板，确保记住的是最后一次面板
    await switchToLyricPane(page);
    await waitForHeroIdle(page);
    await page.locator('.lyrics-page .lyric-topbar-cover').click();
    await expectPane(page, 'cover');
    await waitForHeroIdle(page);

    await page.locator('.lyrics-page .close-button.back-button').click();
    await expect(page.locator('.lyrics-page')).toBeHidden({ timeout: 10_000 });

    await reopenLyricsPage(page);
    await waitForHeroIdle(page);
    await expectPane(page, 'cover');
    await expect(page.locator('.lyrics-page .left-side')).toBeVisible();
    await expect(page.locator('.lyrics-page .right-side')).toBeHidden();
  });
});

test.describe('歌词页布局', () => {
  test('歌词态控制栏 5 个按钮的顺序、居中与尺寸', async ({ page }) => {
    await enterFromPlaylist(page);
    await switchToLyricPane(page);
    await waitForHeroIdle(page);
    await clickBlankLyricsArea(page);

    const controls = page.locator('.lyrics-page .lyric-controls');
    await expect(controls).toHaveClass(/is-visible/);
    await waitForLyricControlsSettled(page);
    await waitForTwoFrames(page);

    // 循环/随机并入播放行后，单独的底部行不再存在
    await expect(
      page.locator('.lyrics-page .lyric-controls-bottom')
    ).toHaveCount(0);

    const metrics = await page.evaluate(() => {
      const read = (element: Element) => {
        const rect = element.getBoundingClientRect();
        return {
          left: rect.left,
          right: rect.right,
          top: rect.top,
          bottom: rect.bottom,
          width: rect.width,
          height: rect.height,
        };
      };
      const controlsElement = document.querySelector(
        '.lyrics-page .lyric-controls'
      );
      const row = document.querySelector(
        '.lyrics-page .lyric-controls-buttons'
      );
      const play = document.querySelector('#lyric-play');
      if (!controlsElement || !row || !play) {
        throw new Error('找不到控制栏、播放行或播放按钮');
      }
      const visibleIcon = (button: Element) => {
        const icons = Array.from(button.querySelectorAll('svg'));
        const icon =
          icons.find(svg => getComputedStyle(svg).display !== 'none') ||
          icons[0];
        const use = icon ? icon.querySelector('use') : null;
        if (!use) return '';
        return use.getAttribute('xlink:href') || use.getAttribute('href') || '';
      };
      const buttons = Array.from(row.querySelectorAll('button'))
        .filter(button => button.getBoundingClientRect().width > 0)
        .map(button => ({
          id: button.id,
          icon: visibleIcon(button),
          rect: read(button),
        }))
        .sort((a, b) => a.rect.left - b.rect.left);
      return {
        viewport: { width: window.innerWidth, height: window.innerHeight },
        controls: read(controlsElement),
        row: read(row),
        play: read(play),
        buttons,
      };
    });

    expect(metrics.buttons.length, '普通播放时播放行应恰好 5 个按钮').toBe(5);
    const kinds = metrics.buttons.map(button => {
      if (button.id === 'lyric-play') return 'play';
      if (button.icon.indexOf('shuffle') >= 0) return 'shuffle';
      if (button.icon.indexOf('repeat') >= 0) return 'repeat';
      if (button.icon.indexOf('previous') >= 0) return 'previous';
      if (button.icon.indexOf('next') >= 0) return 'next';
      return 'unknown';
    });
    expect(kinds, '按钮顺序应为循环、上一曲、播放、下一曲、随机').toEqual([
      'repeat',
      'previous',
      'play',
      'next',
      'shuffle',
    ]);

    expect(
      Math.abs(
        metrics.play.left +
          metrics.play.width / 2 -
          (metrics.row.left + metrics.row.width / 2)
      ),
      '播放按钮中心与播放行中心偏差应不超过 1px'
    ).toBeLessThanOrEqual(1);

    expect(
      Math.abs(metrics.controls.height - metrics.viewport.height * 0.2),
      '.lyric-controls 高度应约等于视口高度的 20%（±3px）'
    ).toBeLessThanOrEqual(3);

    const repeat = metrics.buttons[0].rect;
    const shuffle = metrics.buttons[4].rect;
    for (const [name, rect] of [
      ['循环', repeat],
      ['随机', shuffle],
    ] as const) {
      expect(rect.width, name + '按钮宽度应不小于 40px').toBeGreaterThanOrEqual(
        40
      );
      expect(
        rect.height,
        name + '按钮高度应不小于 40px'
      ).toBeGreaterThanOrEqual(40);
    }
  });

  test('手机竖屏的封面和控制区共用中心线，辅助行保留底部空间', async ({
    page,
  }) => {
    await enterFromPlaylist(page);
    await expect(page.locator('html')).toHaveAttribute('data-device', 'phone');
    await expect(page.locator('html')).toHaveAttribute(
      'data-orientation',
      'portrait'
    );
    await expect(page.locator('.lyrics-page')).not.toHaveClass(
      /slide-up-enter-active/
    );
    await waitForTwoFrames(page);

    const metrics = await page.evaluate(() => {
      const query = (selector: string) => {
        const element = document.querySelector(selector);
        if (!element) throw new Error('找不到 ' + selector);
        return element;
      };
      const read = (element: Element) => {
        const rect = element.getBoundingClientRect();
        return {
          width: rect.width,
          height: rect.height,
          top: rect.top,
          bottom: rect.bottom,
          left: rect.left,
        };
      };
      const cover = query('.lyrics-page .left-side .cover .cover-container');
      const topPart = query('.lyrics-page .left-side .controls .top-part');
      const progress = query('.lyrics-page .left-side .controls .progress-bar');
      const controls = query('.lyrics-page .left-side .controls');
      const media = query('.lyrics-page .left-side .controls .media-controls');
      const leftSide = query('.lyrics-page .left-side');
      const play = query('.lyrics-page .left-side .controls #play');
      const queue = query(
        '.lyrics-page .left-side .controls .media-queue-button'
      );
      const slider = query(
        '.lyrics-page .left-side .controls .progress-bar .slider'
      );
      const elapsed = query(
        '.lyrics-page .left-side .controls .progress-bar .elapsed'
      );
      return {
        viewport: { width: window.innerWidth, height: window.innerHeight },
        cover: read(cover),
        topPart: read(topPart),
        progress: read(progress),
        leftSide: read(leftSide),
        media: read(media),
        play: read(play),
        queue: read(queue),
        slider: read(slider),
        elapsed: read(elapsed),
        controls: read(controls),
        topPadding: parseFloat(getComputedStyle(leftSide).paddingTop),
        bottomPadding: parseFloat(getComputedStyle(leftSide).paddingBottom),
      };
    });

    const { width, height } = metrics.viewport;
    const expectedCover = Math.min(
      width * 0.82,
      width - 32,
      Math.max(130, height - 372),
      height * 0.44
    );
    const expectedControls = Math.min(
      width - 32,
      Math.max(expectedCover, width * 0.85),
      36 * 16
    );
    function near(actual: number, expected: number, message: string) {
      expect(Math.abs(actual - expected), message).toBeLessThanOrEqual(1);
    }
    near(
      metrics.cover.width,
      expectedCover,
      '封面宽度受视口宽高及控制区剩余空间约束'
    );
    near(metrics.cover.height, expectedCover, '封面保持正方形');
    near(
      metrics.cover.left + metrics.cover.width / 2,
      width / 2,
      '封面水平居中'
    );
    for (const [name, rect] of [
      ['控制区', metrics.controls],
      ['信息行', metrics.topPart],
      ['进度条', metrics.progress],
      ['播放行', metrics.media],
    ] as const) {
      near(rect.width, expectedControls, name + '宽度符合手机竖屏比例');
      near(rect.left + rect.width / 2, width / 2, name + '中心与封面中心一致');
    }
    expect(metrics.topPart.width).toBeGreaterThan(metrics.cover.width);
    expect(metrics.cover.top / height).toBeGreaterThanOrEqual(0.04);
    expect(metrics.cover.top / height).toBeLessThanOrEqual(0.16);
    near(
      metrics.topPart.top - metrics.cover.bottom,
      height * 0.045,
      '封面与信息行的间距为 4.5vh'
    );
    near(
      metrics.progress.top - metrics.topPart.bottom,
      height * 0.02,
      '信息行与进度条的间距为 2vh'
    );
    expect(
      metrics.elapsed.top,
      '播放时间位于进度条下方'
    ).toBeGreaterThanOrEqual(metrics.slider.bottom);
    near(
      metrics.media.top - metrics.progress.bottom,
      height * 0.04,
      '进度条和播放控制之间保留 4vh'
    );
    near(
      metrics.queue.top - metrics.play.bottom,
      height * 0.035,
      '辅助行与播放行相隔 3.5vh'
    );
    near(
      metrics.queue.bottom,
      metrics.media.bottom,
      '队列按钮底边位于辅助行底部'
    );
    const above = metrics.cover.top - metrics.leftSide.top - metrics.topPadding;
    const below =
      metrics.leftSide.bottom - metrics.media.bottom - metrics.bottomPadding;
    expect(above).toBeGreaterThanOrEqual(0);
    expect(below).toBeGreaterThanOrEqual(0);
    near(above, below, '内容在上下安全区内居中');
    expect(height - metrics.queue.bottom).toBeLessThanOrEqual(height * 0.16);
  });

  test('封面面板直接子容器在四档手机宽度下无横向溢出', async ({ page }) => {
    await enterFromPlaylist(page);

    for (const width of [320, 360, 390, 414]) {
      await page.setViewportSize({ width, height: 844 });
      await expect(page.locator('html')).toHaveAttribute(
        'data-layout',
        'compact'
      );
      await expect(page.locator('.lyrics-page')).toHaveClass(/is-stacked/);
      await waitForTwoFrames(page);

      const metrics = await page
        .locator('.lyrics-page.is-stacked .left-side')
        .evaluate(panel => {
          const child = panel.firstElementChild;
          if (!child) throw new Error('封面面板缺少直接子容器');
          const panelStyle = getComputedStyle(panel);
          const contentWidth =
            panel.clientWidth -
            Number.parseFloat(panelStyle.paddingLeft) -
            Number.parseFloat(panelStyle.paddingRight);
          return {
            clientWidth: panel.clientWidth,
            scrollWidth: panel.scrollWidth,
            childWidth: child.getBoundingClientRect().width,
            expectedChildWidth: Math.min(
              window.innerWidth * 0.85,
              contentWidth
            ),
            coverWidth: panel
              .querySelector('.cover-container')!
              .getBoundingClientRect().width,
          };
        });

      expect(
        metrics.scrollWidth,
        width + 'px 视口下 left-side.scrollWidth 不应超过 clientWidth + 1'
      ).toBeLessThanOrEqual(metrics.clientWidth + 1);
      expect(
        Math.abs(metrics.childWidth - metrics.expectedChildWidth),
        width + 'px 视口下控制区宽度应为 min(85vw, 100%)'
      ).toBeLessThanOrEqual(1);
      expect(Math.abs(metrics.coverWidth - width * 0.82)).toBeLessThanOrEqual(
        1
      );
    }
  });

  test('平板竖屏 640×960 顶部安全区 40px 时，封面居中且标题、辅助按钮与进度条不重叠', async ({
    page,
  }) => {
    await enterFromPlaylist(page, { width: 640, height: 960 });
    await expect(page.locator('html')).toHaveAttribute('data-device', 'tablet');
    await expect(page.locator('html')).toHaveAttribute(
      'data-orientation',
      'portrait'
    );
    await expect(page.locator('.lyrics-page')).toHaveClass(/tablet-portrait/);
    await expect(page.locator('.lyrics-page')).not.toHaveClass(
      /slide-up-enter-active/
    );
    await expect(page.locator('html')).toHaveAttribute(
      'data-layout',
      'compact'
    );
    await expect(page.locator('.lyrics-page')).toHaveClass(/is-stacked/);
    await page.evaluate(() => {
      const root = document.documentElement;
      root.style.setProperty('--safe-top', '40px');
      root.style.setProperty('--safe-bottom', '0px');
    });
    await expect
      .poll(async () =>
        Math.round(
          (
            await page
              .locator('.lyrics-page .left-side .cover-container')
              .boundingBox()
          )?.y ?? 0
        )
      )
      .toBe(72);
    await waitForTwoFrames(page);

    const metrics = await page
      .locator('.lyrics-page.tablet-portrait .left-side')
      .evaluate(panel => {
        const query = (selector: string) => {
          const element = panel.querySelector(selector);
          if (!element) throw new Error('找不到 ' + selector);
          const rect = element.getBoundingClientRect();
          return {
            left: rect.left,
            right: rect.right,
            top: rect.top,
            width: rect.width,
            height: rect.height,
            bottom: rect.bottom,
          };
        };
        return {
          cover: query('.cover-container'),
          topPart: query('.controls .top-part'),
          title: query('.controls .track-info'),
          favorite: query('.controls .tablet-favorite'),
          more: query('.controls .tablet-more'),
          progress: query('.controls .progress-bar'),
          elapsed: query('.progress-bar .elapsed'),
          play: query('#play'),
          queue: query('.media-queue-button'),
          viewport: { width: window.innerWidth, height: window.innerHeight },
          scrollWidth: panel.scrollWidth,
          clientWidth: panel.clientWidth,
          overflowY: panel.scrollHeight - panel.clientHeight,
        };
      });
    expect(Math.abs(metrics.cover.width - 460)).toBeLessThanOrEqual(1);
    expect(Math.abs(metrics.cover.height - 460)).toBeLessThanOrEqual(1);
    expect(Math.abs(metrics.cover.top - 72)).toBeLessThanOrEqual(1);
    expect(
      Math.abs(
        (metrics.cover.left + metrics.cover.right - metrics.viewport.width) / 2
      )
    ).toBeLessThanOrEqual(1);
    for (const section of [metrics.topPart, metrics.progress]) {
      expect(Math.abs(section.left - metrics.cover.left)).toBeLessThanOrEqual(
        1
      );
      expect(Math.abs(section.width - metrics.cover.width)).toBeLessThanOrEqual(
        1
      );
    }
    for (const button of [metrics.favorite, metrics.more]) {
      expect(button.width).toBeGreaterThanOrEqual(44);
      expect(button.height).toBeGreaterThanOrEqual(44);
    }
    expect(metrics.title.right).toBeLessThanOrEqual(metrics.favorite.left + 1);
    expect(metrics.favorite.right).toBeLessThanOrEqual(metrics.more.left + 1);
    expect(metrics.more.right).toBeLessThanOrEqual(metrics.viewport.width);
    expect(metrics.topPart.top).toBeGreaterThan(metrics.cover.bottom);
    expect(metrics.progress.top).toBeGreaterThanOrEqual(metrics.topPart.bottom);
    expect(metrics.elapsed.bottom).toBeLessThanOrEqual(metrics.play.top);
    expect(metrics.queue.top).toBeGreaterThan(metrics.play.bottom);
    expect(metrics.queue.bottom).toBeLessThanOrEqual(metrics.viewport.height);
    expect(
      Math.abs(metrics.viewport.height - metrics.queue.bottom - 22)
    ).toBeLessThanOrEqual(1);
    expect(metrics.overflowY).toBeLessThanOrEqual(1);
    expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1);
  });
});

test.describe('歌词入场稳定与 Hero 连续', () => {
  test('暂停后切到歌词面板：200ms 与 900ms 行位置稳定且 Hero 连续', async ({
    page,
  }) => {
    await enterFromPlaylist(page);

    const playButton = page.locator('#play');
    await expect(playButton).toHaveAttribute('title', '暂停', {
      timeout: 30_000,
    });
    await playButton.click();
    await expect(playButton).toHaveAttribute('title', '播放');

    await startHeroSampler(page, '.lyrics-page .lyric-topbar-cover');
    await startLineTopSampler(page);
    await page.locator('.lyrics-page .left-side .cover').click();
    await page.waitForTimeout(1100);

    const timeline = await stopHeroSampler(page);
    const { samples } = await stopLineTopSampler(page);

    assertHeroContinuous(timeline);
    await expectPane(page, 'lyric');
    await expect(page.locator('.lyrics-hero')).toBeHidden();

    expect(samples.length, '应取得 200ms 与 900ms 两次行位置采样').toBe(2);
    expect(samples[0].at, '第一次采样应落在 200ms 之后').toBeGreaterThanOrEqual(
      200
    );
    expect(samples[1].at, '第二次采样应落在 900ms 之后').toBeGreaterThanOrEqual(
      900
    );

    const countTexts = (lines: LineTopSample['lines']) => {
      const counts = new Map<string, number>();
      for (const line of lines) {
        if (!line.text) continue;
        counts.set(line.text, (counts.get(line.text) || 0) + 1);
      }
      return counts;
    };
    const firstCounts = countTexts(samples[0].lines);
    const secondCounts = countTexts(samples[1].lines);
    const unique = (line: LyricLineTop) =>
      Boolean(
        line.text &&
          firstCounts.get(line.text) === 1 &&
          secondCounts.get(line.text) === 1
      );
    const uniqueFirst = new Map(
      samples[0].lines.filter(unique).map(line => [line.text, line] as const)
    );
    const uniqueSecond = new Map(
      samples[1].lines.filter(unique).map(line => [line.text, line] as const)
    );
    const deviations: {
      text: string;
      firstTop: number;
      secondTop: number;
      deviation: number;
    }[] = [];
    for (const [text, first] of uniqueFirst) {
      const second = uniqueSecond.get(text);
      if (!second) continue;
      deviations.push({
        text: text.slice(0, 20),
        firstTop: first.top,
        secondTop: second.top,
        deviation: Math.abs(second.top - first.top),
      });
    }
    expect(
      deviations.length,
      '200ms 与 900ms 都应看到同一批唯一非空歌词行（至少 2 行）'
    ).toBeGreaterThanOrEqual(2);
    const maxDeviation = Math.max(...deviations.map(item => item.deviation));
    expect(
      maxDeviation,
      '同一歌词行 200ms 与 900ms 的 top 偏差应不超过 2px，实际: ' +
        JSON.stringify(deviations.filter(item => item.deviation > 2))
    ).toBeLessThanOrEqual(2);
  });
});

test.describe('触摸设备歌词模糊恢复', () => {
  test('触摸拖动结束后非当前行恢复 blur 滤镜', async ({ page, context }) => {
    await enterFromPlaylist(page);
    await switchToLyricPane(page);
    await waitForHeroIdle(page);
    await waitForVisibleLyricLines(page, 3);

    const center = await page.evaluate(() => {
      const player = document.querySelector('.amll-lyric-player');
      if (!player) throw new Error('找不到 AMLL 歌词组件');
      const rect = player.getBoundingClientRect();
      return {
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height * 0.55,
      };
    });

    const cdp = await context.newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: center.x, y: center.y }],
    });
    for (let step = 1; step <= 6; step += 1) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: center.x, y: center.y - step * 18 }],
      });
      await page.waitForTimeout(30);
    }
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    });

    // 第一段：松手后视图仍停在手动滚动位置，非当前行不应有模糊
    let manualMetrics = await readLyricFilters(page);
    for (let attempt = 0; attempt < 30; attempt += 1) {
      manualMetrics = await readLyricFilters(page);
      if (
        manualMetrics.nonActive > 0 &&
        manualMetrics.unblurred === manualMetrics.nonActive
      ) {
        break;
      }
      await page.waitForTimeout(100);
    }
    expect(
      manualMetrics.nonActive,
      '应存在非当前播放行的歌词行'
    ).toBeGreaterThan(0);
    expect(
      manualMetrics.unblurred,
      '松手后仍停在手动滚动位置时非当前行不应有 blur，实际: ' +
        JSON.stringify(manualMetrics.lines.filter(line => !line.active))
    ).toBe(manualMetrics.nonActive);

    // 第二段：等待滚动静止 10s 后自动归位回当前行，模糊随后恢复
    let restored = await readLyricFilters(page);
    for (let attempt = 0; attempt < 150; attempt += 1) {
      restored = await readLyricFilters(page);
      if (restored.nonActive > 0 && restored.blurred === restored.nonActive) {
        break;
      }
      await page.waitForTimeout(100);
    }
    expect(
      restored.blurred,
      '自动归位回当前播放行后非当前行应恢复 blur(，实际: ' +
        JSON.stringify(restored.lines.filter(line => !line.active))
    ).toBe(restored.nonActive);
  });
});
