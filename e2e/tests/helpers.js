// Playwright 用例共用的尺寸矩阵、布局期望与真实页面流程工具。
// 布局期望取自 src/utils/layout.js 的公开契约，测试不重复实现应用侧逻辑。
const { readFileSync } = require('fs');
const path = require('path');
const { expect } = require('@playwright/test');

// 尺寸扫描矩阵：宽度与高度各自独立遍历，覆盖 14 × 7 组视口
const VIEWPORT_WIDTHS = [
  320, 360, 390, 414, 480, 600, 720, 768, 834, 900, 1024, 1180, 1280, 1440,
];
const VIEWPORT_HEIGHTS = [320, 390, 480, 640, 800, 900, 1180];

/**
 * 返回宽度与高度的笛卡尔积，每一项是可直接交给 setViewportSize 的尺寸。
 * @returns {{ width: number, height: number }[]}
 */
function sweepSizes() {
  const sizes = [];
  for (const width of VIEWPORT_WIDTHS) {
    for (const height of VIEWPORT_HEIGHTS) {
      sizes.push({ width, height });
    }
  }
  return sizes;
}

let cachedThresholds = null;

/**
 * 从 src/utils/viewportLimits.js 读取 LAYOUT_THRESHOLDS 的基准像素值。
 * 直接读取源码，阈值调整后测试会跟着变化，不会留下一份过期的副本。
 * @returns {{ compactBelow: number, splitMinWidth: number, splitMinHeight: number }}
 */
function readLayoutThresholds() {
  if (cachedThresholds) return cachedThresholds;
  const sourcePath = path.join(
    __dirname,
    '..',
    '..',
    'src',
    'utils',
    'viewportLimits.js'
  );
  const source = readFileSync(sourcePath, 'utf8');
  const readFactor = name => {
    const pattern = new RegExp(name + '\\s*:\\s*([0-9.]+)\\s*\\*\\s*([0-9.]+)');
    const match = pattern.exec(source);
    if (!match) {
      throw new Error(
        '无法从 src/utils/viewportLimits.js 读取 ' + name + ' 的阈值'
      );
    }
    return Number(match[1]) * Number(match[2]);
  };
  cachedThresholds = {
    compactBelow: readFactor('compactBelow'),
    splitMinWidth: readFactor('splitMinWidth'),
    splitMinHeight: readFactor('splitMinHeight'),
  };
  return cachedThresholds;
}

/**
 * 按布局契约计算期望状态，用于和根元素上的实际属性比对。
 * @param {number} width
 * @param {number} height
 * @param {number} rootFontSize
 * @returns {{ layout: 'compact' | 'regular', lyrics: 'stacked' | 'split' }}
 */
function computeExpectedLayout(width, height, rootFontSize) {
  const thresholds = readLayoutThresholds();
  const scale = rootFontSize / 16;
  const compact =
    width < thresholds.compactBelow * scale ||
    height < thresholds.splitMinHeight * scale;
  const split =
    width >= thresholds.splitMinWidth * scale &&
    height >= thresholds.splitMinHeight * scale;
  return {
    layout: compact ? 'compact' : 'regular',
    lyrics: split ? 'split' : 'stacked',
  };
}

/**
 * countColumns 的测试侧对照实现，用于独立复算列数。
 * @param {number} width
 * @param {number} minItemWidth
 * @param {number} maxColumns
 * @param {number} gap
 * @returns {number}
 */
function countColumns(width, minItemWidth, maxColumns, gap) {
  const safeWidth = Number.isFinite(width) && width > 0 ? width : 0;
  const safeMin =
    Number.isFinite(minItemWidth) && minItemWidth > 0 ? minItemWidth : 1;
  const safeMax = Math.max(1, Math.floor(maxColumns || 1));
  const safeGap = Number.isFinite(gap) && gap > 0 ? gap : 0;
  return Math.max(
    1,
    Math.min(safeMax, Math.floor((safeWidth + safeGap) / (safeMin + safeGap)))
  );
}

/**
 * visibleTrackColumns 的测试侧对照实现。
 * @param {number} width
 * @param {number} rootFontSize
 * @returns {number}
 */
function visibleTrackColumns(width, rootFontSize) {
  const rem =
    Number.isFinite(rootFontSize) && rootFontSize > 0 ? rootFontSize : 16;
  return Math.max(2, countColumns(width, 12 * rem, 4, rem));
}

/**
 * 读取当前视口与根元素布局状态。
 * @param {import('@playwright/test').Page} page
 */
async function readViewportMetrics(page) {
  return page.evaluate(() => {
    const root = document.documentElement;
    const viewport = window.visualViewport;
    return {
      width: root.clientWidth || window.innerWidth,
      height: Math.round((viewport && viewport.height) || window.innerHeight),
      rootFontSize: parseFloat(getComputedStyle(root).fontSize) || 16,
      layout: root.dataset.layout,
      lyrics: root.dataset.lyrics,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      scrollWidth: root.scrollWidth,
      clientWidth: root.clientWidth,
      scrollHeight: root.scrollHeight,
      clientHeight: root.clientHeight,
    };
  });
}

/**
 * 等待根元素布局状态稳定，并断言它等于按阈值算出的期望值。
 * @param {import('@playwright/test').Page} page
 */
async function waitForExpectedLayout(page) {
  // 视口变化后的重算在同一帧合并执行，轮询到实际属性与期望一致再断言
  await expect
    .poll(
      async () => {
        const metrics = await readViewportMetrics(page);
        const expected = computeExpectedLayout(
          metrics.width,
          metrics.height,
          metrics.rootFontSize
        );
        const actual = metrics.layout + '/' + metrics.lyrics;
        const wanted = expected.layout + '/' + expected.lyrics;
        return actual === wanted ? 'ok' : '实际 ' + actual + '，期望 ' + wanted;
      },
      {
        message: 'data-layout/data-lyrics 应跟上视口与根字号变化',
        timeout: 10_000,
      }
    )
    .toBe('ok');

  const metrics = await readViewportMetrics(page);
  const expected = computeExpectedLayout(
    metrics.width,
    metrics.height,
    metrics.rootFontSize
  );
  expect(metrics.layout, 'data-layout 与 LAYOUT_THRESHOLDS 计算一致').toBe(
    expected.layout
  );
  expect(metrics.lyrics, 'data-lyrics 与 LAYOUT_THRESHOLDS 计算一致').toBe(
    expected.lyrics
  );
  return { ...metrics, expected };
}

/**
 * 断言页面没有横向溢出：根滚动宽度不超过可视宽度，并检查所有布局区块的横向边界。
 * @param {import('@playwright/test').Page} page
 */
/**
 * 滚动到底部检查最后一个内容块不被播放器遮挡，随后恢复滚动位置。
 * 页面内容不足一屏、没有播放器或歌词页打开时跳过。
 * @param {import('@playwright/test').Page} page
 */
async function assertContentAbovePlayer(page) {
  const playerVisible = await page
    .locator('[data-layout-block="player"]')
    .isVisible()
    .catch(() => false);
  if (!playerVisible) return false;
  const lyricsVisible = await page
    .locator('.lyrics-page')
    .isVisible()
    .catch(() => false);
  if (lyricsVisible) return false;

  const scrollInfo = await page.evaluate(() => {
    const main = document.querySelector('[data-layout-block="main"]');
    if (!main) return null;
    return {
      scrollHeight: main.scrollHeight,
      clientHeight: main.clientHeight,
    };
  });
  if (!scrollInfo) return false;
  if (scrollInfo.scrollHeight <= scrollInfo.clientHeight + 1) return false;

  await page.evaluate(() => {
    const main = document.querySelector('[data-layout-block="main"]');
    main.scrollTop = main.scrollHeight;
  });
  await waitForTwoFrames(page);

  const measurement = await page.evaluate(() => {
    const main = document.querySelector('[data-layout-block="main"]');
    const player = document.querySelector('[data-layout-block="player"]');
    const isVisible = element => {
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return (
        style.display !== 'none' &&
        style.visibility !== 'hidden' &&
        rect.width > 0 &&
        rect.height > 0
      );
    };
    const preferred = Array.from(
      main.querySelectorAll(
        '[data-layout-block="cover-row"], [data-layout-block="track-list"]'
      )
    ).filter(isVisible);
    let target = null;
    if (preferred.length > 0) {
      target = preferred[preferred.length - 1];
    } else {
      const pageRoot = main.firstElementChild;
      if (pageRoot) {
        const children = Array.from(pageRoot.children).filter(isVisible);
        if (children.length > 0) target = children[children.length - 1];
      }
    }
    return {
      playerTop: player ? player.getBoundingClientRect().top : null,
      contentBottom: target ? target.getBoundingClientRect().bottom : null,
      targetName: target
        ? target.dataset.layoutBlock ||
          String(target.className || target.tagName).trim()
        : '',
    };
  });

  if (measurement.playerTop !== null && measurement.contentBottom !== null) {
    expect(
      measurement.contentBottom,
      '滚到底部后最后内容块（' +
        measurement.targetName +
        '）的底部不应被播放器遮挡'
    ).toBeLessThanOrEqual(measurement.playerTop + 1);
  }

  await page.evaluate(() => {
    const main = document.querySelector('[data-layout-block="main"]');
    main.scrollTop = 0;
  });
  await waitForTwoFrames(page);
  return true;
}

/**
 * 断言页面没有横向溢出与固定区遮挡：
 * 根滚动宽度不超过可视宽度；布局区块在视口内；main 的内边距让出导航与播放器；
 * 播放器与 tab bar 不重叠；滚到底部时最后内容块不被播放器遮挡。
 * @param {import('@playwright/test').Page} page
 */
async function assertNoOverflow(page) {
  await assertContentAbovePlayer(page);

  const result = await page.evaluate(() => {
    const root = document.documentElement;
    const readBlock = element => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return {
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        left: rect.left,
        width: rect.width,
        height: rect.height,
        visible:
          style.display !== 'none' &&
          style.visibility !== 'hidden' &&
          rect.width > 0 &&
          rect.height > 0,
      };
    };
    const blocks = {};
    document.querySelectorAll('[data-layout-block]').forEach(element => {
      const name = element.dataset.layoutBlock;
      if (!name) throw new Error('data-layout-block 缺少 block 名称');
      blocks[name] = readBlock(element);
    });
    const main = document.querySelector('[data-layout-block="main"]');
    const mainStyle = main ? getComputedStyle(main) : null;
    const pageContent = main ? main.firstElementChild : null;
    return {
      scrollWidth: root.scrollWidth,
      clientWidth: root.clientWidth,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      blocks,
      main: main
        ? {
            paddingTop: parseFloat(mainStyle.paddingTop),
            paddingBottom: parseFloat(mainStyle.paddingBottom),
            scrollTop: main.scrollTop,
          }
        : null,
      content: pageContent
        ? {
            top: pageContent.getBoundingClientRect().top,
            name: String(pageContent.className || pageContent.tagName).trim(),
          }
        : null,
    };
  });

  expect(
    result.scrollWidth,
    'documentElement.scrollWidth 不应超过 clientWidth'
  ).toBeLessThanOrEqual(result.clientWidth + 1);

  const viewportWidth = result.clientWidth || result.innerWidth;
  const fixedChrome = ['nav', 'player', 'tabbar'];
  for (const [name, block] of Object.entries(result.blocks)) {
    if (!block.visible) continue;
    expect(block.left, name + ' 的左边界不应超出视口').toBeGreaterThanOrEqual(
      -1
    );
    expect(block.right, name + ' 的右边界不应超出视口').toBeLessThanOrEqual(
      viewportWidth + 1
    );
    if (fixedChrome.includes(name)) {
      expect(block.top, name + ' 的上边界不应超出视口').toBeGreaterThanOrEqual(
        -1
      );
      expect(block.bottom, name + ' 的下边界不应超出视口').toBeLessThanOrEqual(
        result.innerHeight + 1
      );
    }
  }

  const { main, nav, player, tabbar } = result.blocks;

  // main 用内边距让出固定导航与底部播放器，页面容器在滚动到顶部时位于导航下方
  if (result.main && main && main.visible) {
    if (nav && nav.visible) {
      expect(
        result.main.paddingTop,
        'main 的 paddingTop 应不小于导航高度'
      ).toBeGreaterThanOrEqual(nav.height - 1);
      if (result.content) {
        expect(
          result.content.top,
          result.content.name + ' 的顶部不应被顶部导航遮挡'
        ).toBeGreaterThanOrEqual(nav.bottom - 1);
      }
    }
    const bottomChromeHeight =
      (player && player.visible ? player.height : 0) +
      (tabbar && tabbar.visible ? tabbar.height : 0);
    expect(
      result.main.paddingBottom,
      'main 的 paddingBottom 应让出播放器与 tab bar 的高度'
    ).toBeGreaterThanOrEqual(bottomChromeHeight - 1);
  }

  // 紧凑布局下播放器与底部 tab bar 不能互相重叠
  if (player && player.visible && tabbar && tabbar.visible) {
    expect(player.bottom, '播放器与 tab bar 不应重叠').toBeLessThanOrEqual(
      tabbar.top + 1
    );
  }

  return result;
}
/**
 * 打开首页并等待真实推荐数据渲染完成。
 * @param {import('@playwright/test').Page} page
 */
async function openHome(page) {
  let lastError = null;
  // 首页推荐依赖真实接口，上游偶发 502 时刷新一次重试
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      if (attempt === 1) {
        await page.goto('/', { waitUntil: 'domcontentloaded' });
      } else {
        await page.reload({ waitUntil: 'domcontentloaded' });
      }
      await page.waitForSelector('.home', {
        state: 'visible',
        timeout: 60_000,
      });
      await page.waitForSelector('.home .cover-row .item', {
        state: 'visible',
        timeout: 60_000,
      });
      await expect
        .poll(() => page.locator('.home .cover-row .item').count(), {
          message: '首页推荐歌单应加载出卡片',
        })
        .toBeGreaterThan(0);
      return;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

/**
 * 等歌单曲目列表渲染完成；/playlist/detail 响应慢时重新加载一次。
 * @param {import('@playwright/test').Page} page
 */
async function waitForPlaylistTracks(page) {
  try {
    await page.waitForSelector('.playlist .track-list .track', {
      timeout: 90_000,
    });
  } catch (error) {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.playlist .track-list .track', {
      timeout: 90_000,
    });
  }
  await expect
    .poll(() => page.locator('.playlist .track-list .track').count())
    .toBeGreaterThan(0);
}

/**
 * 从首页进入第一个歌单，并等待真实曲目列表渲染完成。
 * @param {import('@playwright/test').Page} page
 */
async function openFirstPlaylist(page) {
  // 点击卡片标题进入歌单；点击封面中心会命中悬停后出现的播放按钮
  await page.locator('.home .cover-row .item .title a').first().click();
  // vue-router 的 pushState 不产生 load 事件，直接轮询地址栏变化
  await expect
    .poll(() => page.url(), { timeout: 60_000 })
    .toMatch(/\/playlist\/\d+/);
  await waitForPlaylistTracks(page);
}

/**
 * 直接打开固定歌单，跳过首页推荐数据，供非“真实流程”用例使用。
 * @param {import('@playwright/test').Page} page
 * @param {number} id
 */
async function openPlaylistById(page, id = 5278068783) {
  await page.goto('/playlist/' + id, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.playlist', {
    state: 'visible',
    timeout: 60_000,
  });
  await waitForPlaylistTracks(page);
}

/**
 * 播放歌单第一首曲目，等待播放器出现并处于可见状态。
 * @param {import('@playwright/test').Page} page
 */
async function playFirstTrack(page) {
  const playButton = page.locator('.playlist-info .buttons button').first();
  let playerAppeared = false;
  try {
    await expect
      .poll(
        async () => {
          const box = await playButton.boundingBox().catch(() => null);
          return box ? box.width : 0;
        },
        { message: '歌单头部的播放按钮应完成布局' }
      )
      .toBeGreaterThan(0);
    await playButton.click({ timeout: 15_000 });
    await page.waitForSelector('.player', {
      state: 'visible',
      timeout: 90_000,
    });
    playerAppeared = true;
  } catch (error) {
    // 头部按钮偶发不可用时退回双击曲目行；TrackList 已改成单列纵向列表
    playerAppeared = false;
  }

  if (!playerAppeared) {
    const firstTrack = page.locator('.playlist .track-list .track').first();
    await firstTrack.scrollIntoViewIfNeeded();
    await firstTrack.dblclick({ position: { x: 2, y: 2 } });
    await page.waitForSelector('.player', {
      state: 'visible',
      timeout: 90_000,
    });
  }

  await expect(
    page.locator('.player .playing .track-info .name')
  ).not.toBeEmpty();
  // 等播放器的 slide-up 过渡结束，避免按 rect 测量时读到过渡中的位置
  await page.waitForFunction(
    () => {
      const player = document.querySelector('.player');
      if (!player) return false;
      const transform = getComputedStyle(player).transform;
      return transform === 'none' || transform === 'matrix(1, 0, 0, 1, 0, 0)';
    },
    { timeout: 5_000 }
  );
}

/**
 * 点击播放器空白区域打开歌词页，等待歌词页可见。
 * @param {import('@playwright/test').Page} page
 */
async function openLyricsPage(page) {
  await page.locator('.player .playing .blank').first().click();
  await expect(page.locator('.lyrics-page')).toBeVisible({ timeout: 15_000 });
}

/**
 * 读取首页所有 CoverRow 的实际列数与首行列数。
 * @param {import('@playwright/test').Page} page
 */
async function readCoverRows(page) {
  return page.locator('.home .cover-row').evaluateAll(rows =>
    rows.map((row, index) => {
      const items = Array.from(row.querySelectorAll('.item'));
      const tops = items.map(item =>
        Math.round(item.getBoundingClientRect().top)
      );
      const firstTop = tops.length > 0 ? tops[0] : null;
      return {
        index,
        width: row.getBoundingClientRect().width,
        columns: Number(row.dataset.columns),
        maxColumns: row.dataset.maxColumns
          ? Number(row.dataset.maxColumns)
          : null,
        itemCount: items.length,
        firstRowCount:
          firstTop === null
            ? 0
            : tops.filter(top => Math.abs(top - firstTop) <= 1).length,
      };
    })
  );
}

/**
 * 断言 CoverRow 的 data-columns、首行实际列数与 countColumns 复算结果一致。
 * @param {import('@playwright/test').Page} page
 * @param {number} rootFontSize
 */
async function assertCoverRowColumns(page, rootFontSize) {
  const rows = await readCoverRows(page);
  expect(rows.length, '首页应至少有一个 CoverRow').toBeGreaterThan(0);
  for (const row of rows) {
    if (row.itemCount === 0) continue;
    expect(Number.isInteger(row.columns), 'CoverRow 应写入 data-columns').toBe(
      true
    );
    expect(row.columns, 'CoverRow 列数至少为 1').toBeGreaterThanOrEqual(1);
    expect(
      row.firstRowCount,
      '第 ' + row.index + ' 个 CoverRow 首行卡片数应等于 data-columns'
    ).toBe(Math.min(row.columns, row.itemCount));

    if (row.maxColumns) {
      const expected = countColumns(
        row.width,
        8.25 * rootFontSize,
        row.maxColumns,
        24
      );
      expect(
        row.columns,
        '第 ' + row.index + ' 个 CoverRow 列数应等于 countColumns 结果'
      ).toBe(expected);
    } else {
      // 没有 data-max-columns 时至少验证列数不超过按容器宽度算出的上限
      const unclamped = countColumns(
        row.width,
        8.25 * rootFontSize,
        Number.MAX_SAFE_INTEGER,
        24
      );
      expect(
        row.columns,
        'CoverRow 列数不应超过容器可容量'
      ).toBeLessThanOrEqual(unclamped);
      if (unclamped <= 5) {
        expect(
          row.columns,
          '未触发列数上限时 CoverRow 列数应等于 countColumns 结果'
        ).toBe(unclamped);
      }
    }
  }
  return rows;
}

/**
 * 断言 TrackList 根元素的 data-columns 与容器宽度、根字号复算结果一致。
 * @param {import('@playwright/test').Page} page
 */
async function assertTrackListColumns(page, rootFontSize) {
  const info = await page
    .locator('.track-list')
    .first()
    .evaluate(element => {
      const rect = element.getBoundingClientRect();
      return {
        columns: Number(element.dataset.columns),
        maxColumns: Number(element.dataset.maxColumns) || 4,
        width: rect.width,
      };
    });
  const metrics = await readViewportMetrics(page);
  expect(Number.isInteger(info.columns), 'TrackList 应写入 data-columns').toBe(
    true
  );
  expect(
    Number.isInteger(info.maxColumns),
    'TrackList 应写入 data-max-columns'
  ).toBe(true);
  const rem =
    typeof rootFontSize === 'number' && rootFontSize > 0
      ? rootFontSize
      : metrics.rootFontSize;
  const expected = Math.min(
    info.maxColumns,
    visibleTrackColumns(info.width, rem)
  );
  expect(
    info.columns,
    'TrackList 的 data-columns 应等于 visibleTrackColumns(容器宽度, 根字号)'
  ).toBe(expected);
  return info;
}

/**
 * 等待两帧，让 observeSize 与布局观察器完成一次合并后的重算。
 * @param {import('@playwright/test').Page} page
 */
async function waitForTwoFrames(page) {
  await page.evaluate(
    () =>
      new Promise(resolve => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve(null)));
      })
  );
}

/**
 * 设置根字号并等待布局观察器重算完成。
 * @param {import('@playwright/test').Page} page
 * @param {number} fontSize
 */
async function setRootFontSize(page, fontSize) {
  await page.evaluate(size => {
    document.documentElement.style.fontSize = size + 'px';
  }, fontSize);
  await waitForTwoFrames(page);
}

module.exports = {
  VIEWPORT_WIDTHS,
  VIEWPORT_HEIGHTS,
  sweepSizes,
  readLayoutThresholds,
  computeExpectedLayout,
  countColumns,
  visibleTrackColumns,
  readViewportMetrics,
  waitForExpectedLayout,
  assertNoOverflow,
  openHome,
  openFirstPlaylist,
  openPlaylistById,
  playFirstTrack,
  openLyricsPage,
  readCoverRows,
  assertCoverRowColumns,
  assertTrackListColumns,
  waitForTwoFrames,
  setRootFontSize,
};
