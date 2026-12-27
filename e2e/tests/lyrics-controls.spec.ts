import { test, expect, type Locator, type Page } from '@playwright/test';
import {
  openHome,
  openPlaylistById,
  playFirstTrack,
  openLyricsPage,
  waitForTwoFrames,
} from './helpers';

// 本文件覆盖歌词页新增交互：返回按钮、暂停后点击歌词行、播放按钮居中、
// 底部控制栏规格，以及封面/歌词切换的 Hero 连续性。
// 全部用例走真实接口、真实播放与真实页面点击，不拦截网络、不使用假数据。
const VIEWPORT = { width: 390, height: 844 };
const PLAYLIST_ID = 5278068783;
const PLAYLIST_URL = new RegExp('/playlist/' + PLAYLIST_ID + '$');

// 应用语言按 navigator.language 初始化，用例需要断言“播放/暂停”文案
test.use({ locale: 'zh-CN' });

type HeroSample = {
  t: number;
  exists: boolean;
  heroRect: {
    x: number;
    y: number;
    width: number;
    height: number;
    cx: number;
    cy: number;
  } | null;
  transform: string | null;
  scale: number | null;
  tx: number | null;
  ty: number | null;
  borderRadius: number | null;
  target: {
    visibility: string;
    opacity: string;
    display: string;
    borderRadius: number;
    rect: {
      x: number;
      y: number;
      width: number;
      height: number;
      cx: number;
      cy: number;
    } | null;
  } | null;
};

type HeroTimeline = {
  samples: HeroSample[];
  clickTime: number | null;
};

type LyricTextPoint = {
  x: number;
  y: number;
  text: string;
  lineText: string;
  active: boolean;
};

async function expectPane(page: Page, pane: 'cover' | 'lyric') {
  await expect(page.locator('.lyrics-page')).toHaveAttribute('data-pane', pane);
}

/**
 * 进入固定歌单、播放第一首并通过播放器空白区域打开歌词页。
 * 从这里开始所有断言都基于真实的播放器状态与真实歌词接口数据。
 */
async function enterLyricsPage(
  page: Page,
  options: { fromHome?: boolean; viewport?: typeof VIEWPORT } = {}
) {
  await page.setViewportSize(options.viewport ?? VIEWPORT);
  if (options.fromHome) await openHome(page);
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

/** 点击封面面板的封面区域，进入歌词面板 */
async function switchToLyricPane(page: Page) {
  await page.locator('.lyrics-page .left-side .cover').click();
  await expectPane(page, 'lyric');
  await expect(page.locator('.lyrics-page .right-side')).toBeVisible();
  await expect(page.locator('.lyrics-page .lyric-topbar-back')).toBeVisible();
}

/** 等待 Hero 层与 hero-running 状态完全结束 */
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

/** 等待 AMLL 渲染出至少一条有实际尺寸的歌词行 */
async function waitForVisibleLyricLine(page: Page) {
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
    .toBeGreaterThan(0);
}

/**
 * 找一个应用会判定为空白的位置：优先歌词行之间的空隙，
 * 再退回行内没有文字的区域；文字判定与 onLyricClickCapture 保持一致。
 */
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

/** 点击歌词区域的空白处；切换面板的入场动画期间持续重试，直到找到空白点 */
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

/** 等控制栏 250ms 的滑入过渡结束，避免在位移过程中量到底部间距 */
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

/**
 * 在页面里用 elementFromPoint 与 caretRangeFromPoint 找一条真实文字上的坐标。
 * wantActive 为 true 时找当前播放行，为 false 时找非当前行。
 */
async function findLyricTextPoint(page: Page, wantActive: boolean) {
  return page.evaluate(
    ({ activeLine }) => {
      const player = document.querySelector('.amll-lyric-player');
      if (!player) throw new Error('找不到 AMLL 歌词组件');
      const wrappers = Array.from(
        player.querySelectorAll('[class*="lyricLineWrapper"]')
      );
      const isVisible = (element: Element) => {
        const rect = element.getBoundingClientRect();
        return (
          rect.width > 0 &&
          rect.height > 0 &&
          rect.bottom > 0 &&
          rect.top < window.innerHeight
        );
      };
      const readMain = (wrapper: Element) =>
        wrapper.querySelector('[class*="lyricMainLine"]');
      const isActive = (wrapper: Element) => {
        const main = readMain(wrapper);
        if (!main) return false;
        return main.className
          .split(/\s+/)
          .some(name => name.indexOf('active') >= 0);
      };
      const body = document.querySelector('.lyrics-page .lyrics-body');
      if (!body) throw new Error('找不到 .lyrics-body');
      const topbar = document.querySelector('.lyrics-page .lyric-topbar');
      const controls = document.querySelector('.lyrics-page .lyric-controls');
      const bodyRect = body.getBoundingClientRect();
      const minX = bodyRect.left + 8;
      const maxX = bodyRect.right - 8;
      const minY =
        Math.max(
          bodyRect.top,
          topbar ? topbar.getBoundingClientRect().bottom : bodyRect.top
        ) + 8;
      const maxY =
        Math.min(
          bodyRect.bottom,
          controls && controls.classList.contains('is-visible')
            ? controls.getBoundingClientRect().top
            : bodyRect.bottom
        ) - 8;
      const creditPrefixes = [
        '作词',
        '作曲',
        '编曲',
        '制作',
        '录音',
        '混音',
        '母带',
        '出品',
        '监制',
      ];
      const points = [];
      wrappers.forEach((wrapper, index) => {
        if (!isVisible(wrapper)) return;
        if (isActive(wrapper) !== activeLine) return;
        const main = readMain(wrapper);
        if (!main) return;
        if (!activeLine) {
          // 跳过开头多行高的作词/作曲 credit 行；当前行保留，保证 active 行可点
          if (wrapper.getBoundingClientRect().height > 180) return;
          const fullText = (main.textContent || '').replace(/\s+/g, '');
          if (!fullText) return;
          const upperText = fullText.toUpperCase();
          if (upperText.startsWith('OP') || upperText.startsWith('SP')) return;
          if (creditPrefixes.some(prefix => fullText.startsWith(prefix))) {
            return;
          }
        }
        const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
        let node = walker.nextNode();
        while (node) {
          const text = (node.textContent || '').trim();
          if (text.length >= 2) {
            const range = document.createRange();
            range.selectNodeContents(node);
            for (const rect of Array.from(range.getClientRects())) {
              if (rect.width < 8 || rect.height < 8) continue;
              const x = rect.left + rect.width / 2;
              const y = rect.top + rect.height / 2;
              if (x < minX || x > maxX || y < minY || y > maxY) continue;
              const hit = document.elementFromPoint(x, y);
              if (!hit || !main.contains(hit)) continue;
              const caret = document.caretRangeFromPoint(x, y);
              if (!caret || caret.startContainer.nodeType !== Node.TEXT_NODE) {
                continue;
              }
              if (!(caret.startContainer.textContent || '').trim()) continue;
              if (!main.contains(caret.startContainer)) continue;
              points.push({
                x,
                y,
                text,
                lineText: (main.textContent || '').replace(/\s+/g, ''),
                active: activeLine,
                index,
              });
            }
          }
          node = walker.nextNode();
        }
      });
      if (points.length === 0) {
        throw new Error(
          activeLine
            ? '找不到当前播放行的文字坐标'
            : '找不到非当前播放行的文字坐标'
        );
      }
      const centerY = (minY + maxY) / 2;
      if (!activeLine) {
        // 优先当前行下方、靠近当前行的正常歌词行；跳过开头的 credit 行
        const activeWrapper = wrappers.find(wrapper => isActive(wrapper));
        const activeRect = activeWrapper
          ? activeWrapper.getBoundingClientRect()
          : null;
        const activeCenter = activeRect
          ? activeRect.top + activeRect.height / 2
          : centerY;
        const below = points.filter(point => point.y > activeCenter + 20);
        const pool = below.length > 0 ? below : points;
        pool.sort(
          (a, b) => Math.abs(a.y - activeCenter) - Math.abs(b.y - activeCenter)
        );
        return pool[0];
      }
      points.sort((a, b) => Math.abs(b.y - centerY) - Math.abs(a.y - centerY));
      return points[0];
    },
    { activeLine: wantActive }
  ) as Promise<LyricTextPoint>;
}

/** 轮询等待指定行出现可点击的文字坐标 */
async function waitForLyricTextPoint(page: Page, wantActive: boolean) {
  let point: LyricTextPoint | null = null;
  await expect
    .poll(
      async () => {
        try {
          point = await findLyricTextPoint(page, wantActive);
          return true;
        } catch (error) {
          return false;
        }
      },
      {
        message: wantActive
          ? '应能定位当前播放行的文字'
          : '应能定位一条非当前行的文字',
        timeout: 15_000,
      }
    )
    .toBe(true);
  expect(point, '应取得歌词行文字坐标').not.toBeNull();
  return point as LyricTextPoint;
}

/** 找到坐标后确认鼠标下方仍是歌词行再点击，避免滚动动画导致点空 */
async function clickLyricTextPoint(page: Page, wantActive: boolean) {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const point = await waitForLyricTextPoint(page, wantActive);
    const stillOnLine = await page.evaluate(
      ({ x, y }) => {
        const hit = document.elementFromPoint(x, y);
        return Boolean(hit && hit.closest('[class*="lyricLineWrapper"]'));
      },
      { x: point.x, y: point.y }
    );
    if (stillOnLine) {
      await page.mouse.click(point.x, point.y);
      return point;
    }
    await page.waitForTimeout(120);
  }
  throw new Error('歌词行坐标在点击前失效');
}

/** 按歌词行的完整文本定位该行当前的文字坐标并点击 */
async function clickLyricLineByText(
  page: Page,
  text: string,
  requireActive = true
) {
  const wanted = text.replace(/\s+/g, '');
  for (let attempt = 0; attempt < 15; attempt += 1) {
    const point = await page.evaluate(
      ({ target, activeOnly }) => {
        const normalize = (value: string | null) =>
          (value || '').replace(/\s+/g, '');
        const player = document.querySelector('.amll-lyric-player');
        const body = document.querySelector('.lyrics-page .lyrics-body');
        if (!player || !body) return null;
        const bodyRect = body.getBoundingClientRect();
        if (bodyRect.width === 0 || bodyRect.height === 0) return null;
        const topbar = document.querySelector('.lyrics-page .lyric-topbar');
        const controls = document.querySelector('.lyrics-page .lyric-controls');
        const controlsVisible = Boolean(
          controls && controls.classList.contains('is-visible')
        );
        const minX = bodyRect.left + 8;
        const maxX = bodyRect.right - 8;
        const minY =
          Math.max(
            bodyRect.top,
            topbar ? topbar.getBoundingClientRect().bottom : bodyRect.top
          ) + 8;
        const maxY =
          Math.min(
            bodyRect.bottom,
            controlsVisible
              ? controls.getBoundingClientRect().top
              : bodyRect.bottom
          ) - 8;
        const wrappers = Array.from(
          player.querySelectorAll('[class*="lyricLineWrapper"]')
        );
        const wrapper = wrappers.find(element => {
          const main = element.querySelector('[class*="lyricMainLine"]');
          return Boolean(main && normalize(main.textContent).includes(target));
        });
        if (!wrapper) return null;
        const main = wrapper.querySelector('[class*="lyricMainLine"]');
        if (!main) return null;
        // 需要时等第一次点击的那一行成为当前播放行后再点它的文字
        if (activeOnly) {
          const isActive = main.className
            .split(/\s+/)
            .some(name => name.indexOf('active') >= 0);
          if (!isActive) return null;
        }
        const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
        let node = walker.nextNode();
        while (node) {
          const value = (node.textContent || '').trim();
          if (value.length >= 2) {
            const range = document.createRange();
            range.selectNodeContents(node);
            for (const rect of Array.from(range.getClientRects())) {
              if (rect.width < 8 || rect.height < 8) continue;
              const x = rect.left + rect.width / 2;
              const y = rect.top + rect.height / 2;
              if (x < minX || x > maxX || y < minY || y > maxY) continue;
              const hit = document.elementFromPoint(x, y);
              if (!hit || !main.contains(hit)) continue;
              const caret = document.caretRangeFromPoint(x, y);
              if (!caret || caret.startContainer.nodeType !== Node.TEXT_NODE) {
                continue;
              }
              if (!(caret.startContainer.textContent || '').trim()) continue;
              if (!main.contains(caret.startContainer)) continue;
              return { x, y };
            }
          }
          node = walker.nextNode();
        }
        return null;
      },
      { target: wanted, activeOnly: requireActive }
    );
    if (point) {
      await page.mouse.click(point.x, point.y);
      return;
    }
    await page.waitForTimeout(100);
  }
  throw new Error('找不到第一次点击的歌词行文字坐标: ' + text);
}

/** 在封面面板把播放进度拖到整首歌的指定比例，跳过开头 credit 段 */
async function seekToProgressRatio(page: Page, ratio: number) {
  // 等歌词页 slide-up 入场过渡结束，避免按坐标点击时布局还在移动
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const element = document.querySelector('.lyrics-page');
          if (!element) return false;
          const transform = getComputedStyle(element).transform;
          return (
            transform === 'none' || transform === 'matrix(1, 0, 0, 1, 0, 0)'
          );
        }),
      { message: '歌词页入场过渡应结束', timeout: 5_000 }
    )
    .toBe(true);
  const slider = page.locator(
    '.lyrics-page .left-side .progress-bar .vue-slider'
  );
  await slider.waitFor({ state: 'visible' });
  const box = await slider.boundingBox();
  expect(box, '封面面板进度条应完成布局').not.toBeNull();
  // locator.click 会等元素稳定后再按比例点击进度条
  await slider.click({
    position: { x: box!.width * ratio, y: box!.height / 2 },
  });
  await expect
    .poll(
      async () => {
        const text = await page
          .locator('.lyrics-page .left-side .progress-bar span')
          .first()
          .textContent();
        if (!text) return 0;
        const match = /(\d+):(\d+)/.exec(text.trim());
        if (!match) return 0;
        return Number(match[1]) * 60 + Number(match[2]);
      },
      { message: '播放进度应跳到歌曲中段', timeout: 10_000 }
    )
    .toBeGreaterThan(30);
}

/** 指定文字的歌词行是否已成为当前播放行 */
async function isLyricLineActive(page: Page, text: string) {
  return page.evaluate(target => {
    const normalize = (value: string | null) =>
      (value || '').replace(/\s+/g, '');
    const wanted = normalize(target);
    const player = document.querySelector('.amll-lyric-player');
    if (!player) return false;
    return Array.from(
      player.querySelectorAll('[class*="lyricLineWrapper"]')
    ).some(wrapper => {
      const main = wrapper.querySelector('[class*="lyricMainLine"]');
      if (!main) return false;
      if (normalize(main.textContent).indexOf(wanted) < 0) return false;
      return main.className
        .split(/\s+/)
        .some(name => name.indexOf('active') >= 0);
    });
  }, text);
}

/** 控制栏被自动隐藏后，先点空白把它重新显示出来 */
async function ensureLyricControlsVisible(page: Page) {
  const controls = page.locator('.lyrics-page .lyric-controls');
  const visible = await controls.evaluate(element =>
    element.classList.contains('is-visible')
  );
  if (visible) return;
  await clickBlankLyricsArea(page);
  await expect(controls).toHaveClass(/is-visible/);
}

/** 读取 svg-icon 实际引用的图标名；v-show 切换的多图标只取可见的那个 */
async function readIconHref(button: Locator) {
  return button.evaluate(element => {
    const icons = Array.from(element.querySelectorAll('svg'));
    const icon =
      icons.find(svg => getComputedStyle(svg).display !== 'none') || icons[0];
    const use = icon ? icon.querySelector('use') : null;
    if (!use) return '';
    return use.getAttribute('xlink:href') || use.getAttribute('href') || '';
  });
}

/** 在播放行里按可见图标找到循环或随机按钮 */
async function findBottomControlButton(page: Page, kind: 'repeat' | 'shuffle') {
  const buttons = page.locator('.lyrics-page .lyric-controls-buttons button');
  const index = await buttons.evaluateAll((elements, name) => {
    const iconOf = (element: Element) => {
      const icons = Array.from(element.querySelectorAll('svg'));
      const icon =
        icons.find(svg => getComputedStyle(svg).display !== 'none') || icons[0];
      const use = icon ? icon.querySelector('use') : null;
      if (!use) return '';
      return use.getAttribute('xlink:href') || use.getAttribute('href') || '';
    };
    return elements.findIndex(element => {
      if (element.getBoundingClientRect().width === 0) return false;
      const marker = iconOf(element);
      return name === 'repeat'
        ? marker.indexOf('repeat') >= 0
        : marker.indexOf('shuffle') >= 0;
    });
  }, kind);
  expect(index, '播放行里应能找到 ' + kind + ' 按钮').toBeGreaterThanOrEqual(0);
  return buttons.nth(index);
}

/** 安装逐帧采样器：记录 .lyrics-hero 是否可见、几何与 transform，以及目标元素状态 */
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
      (window as any).__heroSampler = state;
      const readRect = (element: Element) => {
        const rect = element.getBoundingClientRect();
        return {
          x: rect.x,
          y: rect.y,
          width: rect.width,
          height: rect.height,
          cx: rect.x + rect.width / 2,
          cy: rect.y + rect.height / 2,
        };
      };
      const readTarget = () => {
        const element = document.querySelector(state.targetSelector);
        if (!element) return null;
        const style = getComputedStyle(element);
        return {
          visibility: style.visibility,
          opacity: style.opacity,
          display: style.display,
          borderRadius: Number.parseFloat(style.borderTopLeftRadius),
          rect: readRect(element),
        };
      };
      const parseTransform = (value: string) => {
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
        return null;
      };
      const tick = () => {
        if (!state.running) return;
        const layer = document.querySelector('.lyrics-hero');
        const hero = layer?.getClientRects().length ? layer : null;
        let transform = null;
        let motion = null;
        if (hero) {
          transform = getComputedStyle(hero).transform;
          motion = parseTransform(transform);
        }
        state.samples.push({
          t: performance.now(),
          exists: Boolean(hero),
          heroRect: hero ? readRect(hero) : null,
          transform,
          scale: motion ? motion.scale : null,
          tx: motion ? motion.tx : null,
          ty: motion ? motion.ty : null,
          borderRadius: hero
            ? Number.parseFloat(getComputedStyle(hero).borderTopLeftRadius)
            : null,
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

/** 停止采样并取回逐帧记录 */
async function stopHeroSampler(page: Page) {
  return page.evaluate(() => {
    const state = (window as any).__heroSampler;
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
 * 校验 Hero 时间线：首帧出现、动画期间不连续缺失、单调推进无回弹、
 * 相邻帧位移受限、消失后的下一帧目标元素立即可见。
 */
function assertHeroTimeline(
  timeline: HeroTimeline,
  direction: 'shrink' | 'grow'
) {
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
        sample.heroRect &&
        typeof sample.scale === 'number' &&
        typeof sample.tx === 'number' &&
        typeof sample.ty === 'number'
    );
  expect(motion.length, 'Hero 运动帧应能读取 transform').toBeGreaterThan(3);

  const first = motion[0];
  const targetSample = samples[lastHero].target;
  expect(targetSample, 'Hero 结束时应能读取目标元素').not.toBeNull();
  expect(targetSample!.rect, 'Hero 结束时应能读取目标元素矩形').not.toBeNull();
  const total = Math.hypot(
    targetSample!.rect!.cx - first.heroRect!.cx,
    targetSample!.rect!.cy - first.heroRect!.cy
  );
  expect(total, 'Hero 起点到目标应有可见位移').toBeGreaterThan(20);

  const translateTolerance = 0.75;
  const scaleTolerance = 0.01;
  const last = motion[motion.length - 1];
  expect(typeof last.borderRadius, 'Hero 最后一帧应能读取动画层圆角').toBe(
    'number'
  );
  expect(
    Math.abs(last.borderRadius! * last.scale! - targetSample!.borderRadius),
    `Hero 最后一帧的视觉圆角应与目标元素圆角一致（动画层 ${
      last.borderRadius
    } × ${last.scale}，目标 ${targetSample!.borderRadius}）`
  ).toBeLessThanOrEqual(0.75);
  const xDirection = Math.sign(last.tx! - first.tx!);
  const yDirection = Math.sign(last.ty! - first.ty!);
  let maxStep = 0;
  for (let index = 1; index < motion.length; index += 1) {
    const prev = motion[index - 1];
    const curr = motion[index];
    if (direction === 'shrink') {
      expect(
        curr.scale!,
        'Hero scale 应单调不增（无回弹）'
      ).toBeLessThanOrEqual(prev.scale! + scaleTolerance);
    } else {
      expect(
        curr.scale!,
        'Hero scale 应单调不减（无回弹）'
      ).toBeGreaterThanOrEqual(prev.scale! - scaleTolerance);
    }
    if (xDirection !== 0) {
      expect(
        (curr.tx! - prev.tx!) * xDirection,
        'Hero 横向 translate 应沿实际位移方向单调推进'
      ).toBeGreaterThanOrEqual(-translateTolerance);
    }
    if (yDirection !== 0) {
      expect(
        (curr.ty! - prev.ty!) * yDirection,
        'Hero 纵向 translate 应沿实际位移方向单调推进'
      ).toBeGreaterThanOrEqual(-translateTolerance);
    }
    const step = Math.hypot(
      curr.heroRect!.cx - prev.heroRect!.cx,
      curr.heroRect!.cy - prev.heroRect!.cy
    );
    maxStep = Math.max(maxStep, step);
  }
  expect(maxStep, '相邻帧位移不应超过总距离的 35%').toBeLessThanOrEqual(
    total * 0.35 + 1
  );

  const afterIndex = lastHero + 1;
  expect(afterIndex, 'Hero 消失后应有下一帧采样').toBeLessThan(samples.length);
  const after = samples[afterIndex].target;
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
    'Hero 消失后目标元素应立即可见（opacity 为 1，不能从 0 淡入）'
  ).toBeGreaterThanOrEqual(0.99);
}

// 每一对数字均为按钮触摸区域和内部 SVG 的边长，单位为 CSS 像素。
type ControlSizes = {
  play: [number, number];
  skip: [number, number];
  aux: [number, number];
};
async function assertTouchMediaControls(page: Page, sizes: ControlSizes) {
  await expect(page.locator('.lyrics-page')).not.toHaveClass(
    /slide-up-enter-active/
  );
  await waitForTwoFrames(page);
  const mediaControls = page.locator('.lyrics-page .left-side .media-controls');
  await expect(mediaControls).toBeVisible();
  await expect(mediaControls.locator('.media-queue-button')).toBeVisible();

  const measurement = await mediaControls.evaluate(row => {
    const buttons = Array.from(row.querySelectorAll('button')).filter(
      button => button.getBoundingClientRect().width > 0
    );
    const iconOf = (element: Element) => {
      const icons = Array.from(element.querySelectorAll('svg'));
      const icon =
        icons.find(svg => getComputedStyle(svg).display !== 'none') || icons[0];
      const use = icon ? icon.querySelector('use') : null;
      return use
        ? use.getAttribute('xlink:href') || use.getAttribute('href') || ''
        : '';
    };
    const findIconButton = (name: string) =>
      buttons.find(button => iconOf(button).indexOf(name) >= 0) || null;
    const targets = {
      previous: findIconButton('previous'),
      play: row.querySelector('#play'),
      next: findIconButton('next'),
      repeat: findIconButton('repeat'),
      queue: row.querySelector('.media-queue-button'),
      shuffle: findIconButton('shuffle'),
    };
    const missing = Object.entries(targets)
      .filter(([, element]) => !element)
      .map(([name]) => name);
    if (missing.length > 0) {
      throw new Error('.media-controls 缺少按钮：' + missing.join(', '));
    }
    const read = (element: Element | null) => {
      if (!element) throw new Error('无法读取不存在的按钮');
      const rect = element.getBoundingClientRect();
      return {
        left: rect.left,
        right: rect.right,
        width: rect.width,
        height: rect.height,
        cx: rect.left + rect.width / 2,
        cy: rect.top + rect.height / 2,
      };
    };
    const measureButton = (button: Element | null) => {
      if (!button) throw new Error('缺少播放控制按钮');
      const icon = Array.from(button.querySelectorAll('svg')).find(
        svg => svg.getBoundingClientRect().width > 0
      );
      if (!icon) throw new Error('按钮没有可见图标');
      return { ...read(button), icon: read(icon), href: iconOf(button) };
    };
    const style = getComputedStyle(row);
    return {
      visibleButtons: buttons.length,
      display: style.display,
      columns: style.gridTemplateColumns.split(/\s+/).filter(Boolean).length,
      rows: style.gridTemplateRows.split(/\s+/).filter(Boolean).length,
      row: read(row),
      firstRow: [
        measureButton(targets.previous),
        measureButton(targets.play),
        measureButton(targets.next),
      ],
      secondRow: [
        measureButton(targets.repeat),
        measureButton(targets.queue),
        measureButton(targets.shuffle),
      ],
    };
  });

  expect(measurement.visibleButtons, '触摸布局普通播放时应有六个按钮').toBe(6);
  expect(measurement.display, '触摸布局的媒体控制应使用网格').toBe('grid');
  expect(measurement.columns, '媒体控制应有三列').toBe(3);
  expect(measurement.rows, '媒体控制应有两行').toBe(2);

  const [firstRow, secondRow] = [measurement.firstRow, measurement.secondRow];
  for (const [rowIndex, row] of [firstRow, secondRow].entries()) {
    expect(
      row[0].cx,
      '第 ' + (rowIndex + 1) + ' 行应按左、中、右排列'
    ).toBeLessThan(row[1].cx);
    expect(row[1].cx).toBeLessThan(row[2].cx);
    expect(
      Math.abs(row[0].cy - row[1].cy),
      '第 ' + (rowIndex + 1) + ' 行左中按钮应垂直居中'
    ).toBeLessThanOrEqual(1);
    expect(Math.abs(row[1].cy - row[2].cy)).toBeLessThanOrEqual(1);
  }
  for (let column = 0; column < 3; column += 1) {
    expect(
      Math.abs(firstRow[column].cx - secondRow[column].cx),
      '两行第 ' + (column + 1) + ' 列的水平中心应对齐'
    ).toBeLessThanOrEqual(1);
  }

  const [previous, play, next] = firstRow;
  expect(play.href).toMatch(/#icon-(play|pause)$/);
  expect(secondRow[1].href).toContain('list');
  expect(firstRow[1].cy + play.height / 2).toBeLessThan(
    secondRow[1].cy - secondRow[1].height / 2
  );
  for (const [button, [tap, icon]] of [
    [play, sizes.play],
    [previous, sizes.skip],
    [next, sizes.skip],
    ...secondRow.map(button => [button, sizes.aux] as const),
  ] as const) {
    for (const axis of ['width', 'height'] as const) {
      expect(
        Math.abs(button[axis] - tap),
        button.href + ' 触摸区域 ' + axis
      ).toBeLessThanOrEqual(0.55);
      expect(
        Math.abs(button.icon[axis] - icon),
        button.href + ' 图标 ' + axis
      ).toBeLessThanOrEqual(0.55);
    }
    expect(
      Math.abs(button.icon.cx - button.cx),
      button.href + ' 图标水平居中'
    ).toBeLessThanOrEqual(1);
    expect(
      Math.abs(button.icon.cy - button.cy),
      button.href + ' 图标垂直居中'
    ).toBeLessThanOrEqual(1);
  }
  expect(
    Math.abs(play.cx - measurement.row.cx),
    '#play 中心与整个媒体控制区中心偏差应不超过 1px'
  ).toBeLessThanOrEqual(1);
  expect(previous.right, '上一曲应向播放按钮左侧展开').toBeLessThan(play.left);
  expect(next.left, '下一曲应向播放按钮右侧展开').toBeGreaterThan(play.right);
  expect(previous.width, '上一曲按钮应大于原来的 48px').toBeGreaterThan(48);
  expect(previous.height).toBeGreaterThan(48);
  expect(next.width, '下一曲按钮应大于原来的 48px').toBeGreaterThan(48);
  expect(next.height).toBeGreaterThan(48);
}

test.describe('桌面歌词页', () => {
  test.use({ hasTouch: false, isMobile: false });
  test('桌面分栏保留三组媒体控制并隐藏队列入口', async ({ page }) => {
    await enterLyricsPage(page, { viewport: { width: 1024, height: 768 } });
    await expect(page.locator('html')).toHaveAttribute(
      'data-device',
      'desktop'
    );
    await expect(page.locator('.lyrics-page .fullscreen-button')).toBeVisible();
    await expect(page.locator('.lyrics-page .more-button')).toBeHidden();
    await expect(page.locator('html')).toHaveAttribute('data-lyrics', 'split');
    await expect(page.locator('.lyrics-page')).not.toHaveClass(/is-stacked/);
    await waitForTwoFrames(page);

    const mediaControls = page.locator(
      '.lyrics-page:not(.is-stacked) .left-side .media-controls'
    );
    await expect(mediaControls).toBeVisible();
    const structure = await mediaControls.evaluate(row => {
      const queue = row.querySelector('.media-queue-button');
      if (!queue) throw new Error('桌面媒体控制缺少队列按钮节点');
      return {
        children: Array.from(row.children).map(element => element.className),
        queueParent: queue.parentElement ? queue.parentElement.className : '',
        queueDisplay: getComputedStyle(queue).display,
      };
    });

    expect(structure.children).toEqual([
      'media-side-left',
      'middle',
      'media-side-right',
    ]);
    expect(structure.queueParent).toBe('middle');
    expect(structure.queueDisplay).toBe('none');
  });
});

test.describe('歌词页新增交互', () => {
  test.use({ hasTouch: true, isMobile: true });
  test('歌词态返回按钮关闭歌词页且路由停留在歌单地址', async ({ page }) => {
    await enterLyricsPage(page, { fromHome: true });
    await switchToLyricPane(page);

    await page.locator('.lyrics-page .lyric-topbar-back').click();

    await expect(page.locator('.lyrics-page')).toBeHidden({ timeout: 10_000 });
    await expect(page).toHaveURL(PLAYLIST_URL);
    await expect(page.locator('[data-layout-block="main"]')).toBeVisible();
    await expect(page.locator('[data-layout-block="player"]')).toBeVisible();
    // 歌单页内容仍在，歌词页没有退回封面面板
    await expect(page.locator('.playlist .playlist-info')).toBeVisible();
    await expect(page.locator('.lyrics-page .left-side')).toBeHidden();
  });

  test('暂停后点击非当前行歌词开始播放且不切回封面', async ({ page }) => {
    await enterLyricsPage(page);
    // 先 seek 到歌曲中段，保证可见歌词都是正常歌词而不是开头的 credit 行
    await seekToProgressRatio(page, 0.4);
    await switchToLyricPane(page);
    await waitForHeroIdle(page);
    await waitForVisibleLyricLine(page);

    const controls = page.locator('.lyrics-page .lyric-controls');
    const playButton = page.locator('#lyric-play');
    await expect(controls).not.toHaveClass(/is-visible/);

    // 空白点击只负责显示控制栏，不改变面板
    await clickBlankLyricsArea(page);
    await expect(controls).toHaveClass(/is-visible/);
    await expectPane(page, 'lyric');
    await expect(playButton).toHaveAttribute('title', '暂停', {
      timeout: 30_000,
    });

    // 暂停后标题变成“播放”
    await playButton.click();
    await expect(playButton).toHaveAttribute('title', '播放');

    // 找一条非当前行、真实文字上的坐标并点击
    await page.waitForTimeout(200);
    const inactivePoint = await clickLyricTextPoint(page, false);
    // 看到“暂停”就立即再次暂停，不等 active/控制栏的长轮询
    await expect(playButton).toHaveAttribute('title', '暂停', {
      timeout: 5_000,
    });
    await playButton.click();
    await expect(playButton).toHaveAttribute('title', '播放', {
      timeout: 10_000,
    });
    await expectPane(page, 'lyric');
    await expect(page.locator('.lyrics-page .left-side')).toBeHidden();
    await expect(page.locator('.lyrics-page .right-side')).toBeVisible();

    // 暂停后直接点击当前 active 行，验证当前行回封面
    await clickLyricTextPoint(page, true);
    await expectPane(page, 'cover');
    await expect(page.locator('.lyrics-page .left-side')).toBeVisible();
    await expect(page.locator('.lyrics-page .right-side')).toBeHidden();
    await expect(controls).not.toHaveClass(/is-visible/);
  });

  test('手机竖屏和横屏的媒体控制均为两行三列，图标和触摸范围适配方向', async ({
    page,
  }) => {
    await enterLyricsPage(page);
    const html = page.locator('html');
    await expect(html).toHaveAttribute('data-device', 'phone');
    await expect(html).toHaveAttribute('data-orientation', 'portrait');
    await assertTouchMediaControls(page, {
      play: [70, 47],
      skip: [56, 34],
      aux: [48, 26],
    });
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(html).toHaveAttribute('data-device', 'phone');
    await expect(html).toHaveAttribute('data-orientation', 'landscape');
    await expect(page.locator('.lyrics-page')).toHaveClass(/wide-cover/);
    await assertTouchMediaControls(page, {
      play: [62, 43],
      skip: [54, 33],
      aux: [48, 26],
    });
  });

  test('平板竖屏两排控制键的实际触摸范围、图标尺寸和播放模式菜单', async ({
    page,
  }) => {
    await enterLyricsPage(page, { viewport: { width: 640, height: 960 } });
    const panel = page.locator('.lyrics-page.tablet-portrait');
    await expect(panel).toBeVisible();
    await expect(panel).not.toHaveClass(/slide-up-enter-active/);
    const row = panel.locator('.left-side .media-controls.tablet-actions');
    await expect(row.locator('button:visible')).toHaveCount(6);
    const play = row.locator('#play');
    await expect(play).toHaveAttribute('title', '暂停');
    await waitForTwoFrames(page);

    const buttons = [
      ['.media-previous-button', 45, 26],
      ['#play', 32, 39],
      ['.media-next-button', 45, 26],
      ['.tablet-lyrics', 22, 21],
      ['.tablet-mode', 24, 23],
      ['.media-queue-button', 22, 17],
    ] as const;
    const boxes = [];
    for (const [selector, width, height] of buttons) {
      const button = row.locator(selector);
      await expect(button).toBeVisible();
      const rect = await button.boundingBox();
      const icon = await button.locator('svg').boundingBox();
      if (!rect || !icon) throw new Error('无法测量 ' + selector);
      const tap = boxes.length < 3 ? 60 : 48;
      expect(rect.width).toBeGreaterThanOrEqual(tap);
      expect(rect.height).toBeGreaterThanOrEqual(tap);
      expect(Math.round(icon.width)).toBe(width);
      expect(Math.round(icon.height)).toBe(height);
      const x = rect.x + rect.width / 2,
        y = rect.y + rect.height / 2;
      expect(Math.abs(icon.x + icon.width / 2 - x)).toBeLessThanOrEqual(1);
      expect(Math.abs(icon.y + icon.height / 2 - y)).toBeLessThanOrEqual(1);
      boxes.push({ x, y, rect });
    }
    for (let i = 0; i < 3; i++) {
      const top = boxes[i],
        bottom = boxes[i + 3];
      expect(Math.abs(top.x - bottom.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(top.y - boxes[1].y)).toBeLessThanOrEqual(1);
      expect(Math.abs(bottom.y - boxes[4].y)).toBeLessThanOrEqual(1);
      expect(top.rect.y + top.rect.height).toBeLessThan(bottom.rect.y);
      if (i > 0) {
        expect(boxes[i - 1].x).toBeLessThan(top.x);
        expect(boxes[i + 2].x).toBeLessThan(bottom.x);
      }
    }
    expect(Math.abs(boxes[1].x - 320)).toBeLessThanOrEqual(1);
    await expect.poll(() => readIconHref(play)).toContain('tablet-pause');
    await play.tap();
    await expect(play).toHaveAttribute('title', '播放');
    await expect.poll(() => readIconHref(play)).toContain('tablet-play');
    await expect
      .poll(async () => {
        const box = await play.locator('svg').boundingBox();
        return box && [Math.round(box.width), Math.round(box.height)];
      })
      .toEqual([32, 39]);

    const mode = row.locator('.tablet-mode');
    await expect(mode).toHaveAttribute('aria-haspopup', 'menu');
    const menu = panel.locator('.more-menu-anchor .menu:visible');
    const labels = ['顺序播放', '循环播放', '单曲循环', '随机播放'];
    for (const [choice, icon, active] of [
      ['循环播放', 'repeat', true],
      ['单曲循环', 'repeat-1', true],
      ['顺序播放', 'repeat', false],
      ['随机播放', 'shuffle', true],
      ['随机播放', 'repeat', false],
    ] as const) {
      await mode.tap();
      await expect(menu).toBeVisible();
      const items = menu.locator('.item');
      await expect(items).toHaveCount(labels.length);
      expect(
        (await items.allTextContents()).map(s =>
          s.replace(/^\s*✓?\s*/, '').trim()
        )
      ).toEqual(labels);
      await items.filter({ hasText: choice }).tap();
      await expect(menu).toBeHidden();
      await expect.poll(() => readIconHref(mode)).toBe('#icon-' + icon);
      await expect
        .poll(() => mode.evaluate(b => b.classList.contains('active')))
        .toBe(active);
      await expectPane(page, 'cover');
    }
    await row.locator('.tablet-lyrics').tap();
    await expectPane(page, 'lyric');
    await waitForHeroIdle(page);
    await waitForVisibleLyricLine(page);
    await expect(panel.locator('.left-side')).toBeHidden();
    await expect(panel.locator('.right-side')).toBeVisible();
  });

  test('平板横屏与低高度分栏都保留六个触摸按钮和队列入口', async ({ page }) => {
    await enterLyricsPage(page, { viewport: { width: 1024, height: 768 } });
    const html = page.locator('html');
    await expect(html).toHaveAttribute('data-device', 'tablet');
    await expect(html).toHaveAttribute('data-layout', 'regular');
    await expect(page.locator('.lyrics-page')).toHaveClass(/tablet-split/);
    await expect(page.locator('.lyrics-page .fullscreen-button')).toBeHidden();
    await expect(page.locator('.lyrics-page .more-button')).toBeVisible();
    await assertTouchMediaControls(page, {
      play: [84, 56],
      skip: [72, 42],
      aux: [56, 31],
    });
    await page.setViewportSize({ width: 800, height: 600 });
    await expect(html).toHaveAttribute('data-device', 'tablet');
    await expect(html).toHaveAttribute('data-layout', 'compact');
    await expect(html).toHaveAttribute('data-lyrics', 'split');
    await assertTouchMediaControls(page, {
      play: [60, 42],
      skip: [54, 32],
      aux: [48, 24],
    });
  });

  test('封面面板队列按钮使用列表图标并进入播放列表页', async ({ page }) => {
    await enterLyricsPage(page);

    const queue = page.locator(
      '.lyrics-page.is-stacked .left-side .media-queue-button'
    );
    await expect(queue).toBeVisible();
    await expect
      .poll(() => readIconHref(queue), {
        message: '队列按钮应使用 list 图标',
      })
      .toContain('list');

    await queue.click();

    await expect(page).toHaveURL(/\/next$/);
    await expect(page.locator('.lyrics-page')).toBeHidden({ timeout: 10_000 });
    await expect(page.locator('.next-tracks')).toBeVisible();
    await expect(
      page.locator('.next-tracks .track-list .track').first()
    ).toBeVisible();
  });

  test('歌词态控制栏的循环与随机按钮交互', async ({ page }) => {
    await enterLyricsPage(page);
    await switchToLyricPane(page);
    await waitForHeroIdle(page);
    await clickBlankLyricsArea(page);

    const controls = page.locator('.lyrics-page .lyric-controls');
    await expect(controls).toHaveClass(/is-visible/);
    await waitForLyricControlsSettled(page);
    await waitForTwoFrames(page);
    // 新布局把循环与随机并入播放行，单独的底部行不再存在
    await expect(
      page.locator('.lyrics-page .lyric-controls-bottom')
    ).toHaveCount(0);
    const visibleButtonCount = await page
      .locator('.lyrics-page .lyric-controls-buttons button')
      .evaluateAll(
        buttons =>
          buttons.filter(button => button.getBoundingClientRect().width > 0)
            .length
      );
    expect(visibleButtonCount, '普通播放时播放行应有 5 个按钮').toBe(5);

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
          cx: rect.left + rect.width / 2,
          cy: rect.top + rect.height / 2,
        };
      };
      const controlsElement = document.querySelector(
        '.lyrics-page .lyric-controls'
      );
      if (!controlsElement) throw new Error('找不到 .lyric-controls');
      const play = document.querySelector('#lyric-play');
      if (!play) throw new Error('找不到 #lyric-play');
      return {
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        controls: read(controlsElement),
        play: read(play),
      };
    });

    expect(
      Math.abs(metrics.controls.height - metrics.viewportHeight * 0.2),
      '.lyric-controls 高度应约等于视口高度的 20%（±3px）'
    ).toBeLessThanOrEqual(3);
    expect(
      metrics.play.width,
      '播放按钮宽度应不小于 64px'
    ).toBeGreaterThanOrEqual(64);
    expect(
      metrics.play.height,
      '播放按钮高度应不小于 64px'
    ).toBeGreaterThanOrEqual(64);
    const repeatButton = await findBottomControlButton(page, 'repeat');
    const shuffleButton = await findBottomControlButton(page, 'shuffle');

    await ensureLyricControlsVisible(page);
    await expect(repeatButton).not.toHaveClass(/active/);
    await repeatButton.click();
    await expect(repeatButton).toHaveClass(/active/);
    await repeatButton.click();
    await expect(repeatButton).toHaveClass(/active/);
    await expect
      .poll(() => readIconHref(repeatButton), {
        message: '第二次点击循环按钮后图标应切换为 repeat-1',
      })
      .toContain('repeat-1');
    await expect(repeatButton).toHaveAttribute('title', '单曲循环');

    await ensureLyricControlsVisible(page);
    await expect(shuffleButton).not.toHaveClass(/active/);
    await shuffleButton.click();
    await expect(shuffleButton).toHaveClass(/active/);
    await shuffleButton.click();
    await expect(shuffleButton).not.toHaveClass(/active/);
  });

  test('封面切歌词面板时 Hero 首帧出现且连续无回弹', async ({ page }) => {
    await enterLyricsPage(page);

    await startHeroSampler(page, '.lyrics-page .lyric-topbar-cover');
    await page.locator('.lyrics-page .left-side .cover').click();
    await page.waitForTimeout(750);
    const timeline = await stopHeroSampler(page);

    assertHeroTimeline(timeline, 'shrink');
    await expectPane(page, 'lyric');
    await expect(
      page.locator('.lyrics-page .lyric-topbar-cover')
    ).toBeVisible();
    await expect(page.locator('.lyrics-page .lyric-topbar-cover')).toHaveCSS(
      'opacity',
      '1'
    );
    await expect(page.locator('.lyrics-hero')).toBeHidden();
  });

  test('歌词缩略图切回封面时 Hero 首帧出现且连续无回弹', async ({ page }) => {
    await enterLyricsPage(page);
    await switchToLyricPane(page);
    await waitForHeroIdle(page);
    await expect(page.locator('.lyrics-page .lyric-topbar-cover')).toHaveCSS(
      'opacity',
      '1'
    );

    await startHeroSampler(
      page,
      '.lyrics-page .left-side .cover .cover-container'
    );
    await page.locator('.lyrics-page .lyric-topbar-cover').click();
    await page.waitForTimeout(750);
    const timeline = await stopHeroSampler(page);

    assertHeroTimeline(timeline, 'grow');
    await expectPane(page, 'cover');
    await expect(page.locator('.lyrics-page .left-side')).toBeVisible();
    await expect(page.locator('.lyrics-page .left-side .cover')).toHaveCSS(
      'opacity',
      '1'
    );
    await expect(page.locator('.lyrics-hero')).toBeHidden();
  });
});
