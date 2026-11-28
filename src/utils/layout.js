// 可用空间驱动的布局状态模块。
// 结构性切换的唯一依据是根元素上的 data-layout 与 data-lyrics；
// 组件样式只读取这两个属性，Vue 组件通过 @/mixins/viewport 订阅同一份状态。
// Electron 13 对应 Chromium 91，这里不使用容器查询与 dvh。

// 阈值以 16px 根字号写成基准像素，实际判断时按当前根字号换算
export const LAYOUT_THRESHOLDS = {
  compactBelow: 52 * 16,
  splitMinWidth: 54 * 16,
  splitMinHeight: 30 * 16,
};

// 布局状态变化事件，detail 里携带完整快照
export const LAYOUT_CHANGE_EVENT = 'layoutchange';

/**
 * 读取根元素当前字号，取不到时按 16 处理。
 * @returns {number}
 */
export function readRootFontSize() {
  const element = document.documentElement;
  if (!element || typeof window === 'undefined') return 16;
  const size = parseFloat(window.getComputedStyle(element).fontSize);
  return Number.isFinite(size) && size > 0 ? size : 16;
}

/**
 * 计算一行能放下的列数。
 * @param {number} width 容器可用宽度
 * @param {number} minItemWidth 单项最小宽度
 * @param {number} maxColumns 最大列数
 * @param {number} gap 列间距
 * @returns {number}
 */
export function countColumns(width, minItemWidth, maxColumns, gap = 0) {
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
 * 曲目栅格在不同宽度下的列数，返回 2、3 或 4。
 * @param {number} width 容器可用宽度
 * @param {number} rootFontSize 根字号
 * @returns {number}
 */
export function visibleTrackColumns(width, rootFontSize) {
  const rem =
    Number.isFinite(rootFontSize) && rootFontSize > 0
      ? rootFontSize
      : readRootFontSize();
  const minItemWidth = 12 * rem;
  const gap = 1 * rem;
  return Math.max(2, countColumns(width, minItemWidth, 4, gap));
}

function readViewportWidth() {
  return document.documentElement.clientWidth || window.innerWidth || 0;
}

function readViewportHeight() {
  const viewport = window.visualViewport;
  const height = (viewport && viewport.height) || window.innerHeight || 0;
  return Math.round(height);
}

/**
 * 把视口高度写入 --app-height，优先使用 visualViewport，回退 innerHeight。
 * @returns {number} 写入的高度
 */
export function syncAppHeight() {
  const height = readViewportHeight();
  document.documentElement.style.setProperty('--app-height', `${height}px`);
  return height;
}

/**
 * 由可用宽高与根字号推导布局状态。
 * @param {number} width
 * @param {number} height
 * @param {number} rootFontSize
 * @returns {{ mode: 'compact' | 'regular', lyrics: 'stacked' | 'split' }}
 */
export function computeLayout(width, height, rootFontSize) {
  const rem =
    Number.isFinite(rootFontSize) && rootFontSize > 0
      ? rootFontSize
      : readRootFontSize();
  const scale = rem / 16;
  const safeWidth = Number.isFinite(width) ? width : 0;
  const safeHeight = Number.isFinite(height) ? height : 0;
  // 矮屏幕同样放不下完整控件，例如手机横屏也按紧凑布局处理
  const compact =
    safeWidth < LAYOUT_THRESHOLDS.compactBelow * scale ||
    safeHeight < LAYOUT_THRESHOLDS.splitMinHeight * scale;
  const split =
    safeWidth >= LAYOUT_THRESHOLDS.splitMinWidth * scale &&
    safeHeight >= LAYOUT_THRESHOLDS.splitMinHeight * scale;
  return {
    mode: compact ? 'compact' : 'regular',
    lyrics: split ? 'split' : 'stacked',
  };
}

function readCoarsePointer() {
  return (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches
  );
}

function readLayoutMetrics() {
  const width = readViewportWidth();
  const height = readViewportHeight();
  const rootFontSize = readRootFontSize();
  const state = computeLayout(width, height, rootFontSize);
  return {
    mode: state.mode,
    lyrics: state.lyrics,
    width,
    height,
    rootFontSize,
    coarsePointer: readCoarsePointer(),
  };
}

/**
 * 把布局状态写入根元素，并广播变化事件。
 * 未传入的字段按当前视口重新计算。
 * @param {{ mode?: 'compact' | 'regular', lyrics?: 'stacked' | 'split' }} [state]
 * @returns {object} 本次写入的完整快照
 */
export function applyLayout(state) {
  const root = document.documentElement;
  const metrics = readLayoutMetrics();
  const mode = state && state.mode ? state.mode : metrics.mode;
  const lyrics = state && state.lyrics ? state.lyrics : metrics.lyrics;
  root.dataset.layout = mode;
  root.dataset.lyrics = lyrics;
  root.style.setProperty('--app-width', `${metrics.width}px`);
  syncAppHeight();
  const detail = {
    mode,
    lyrics,
    width: metrics.width,
    height: metrics.height,
    rootFontSize: metrics.rootFontSize,
    coarsePointer: metrics.coarsePointer,
  };
  window.dispatchEvent(new window.CustomEvent(LAYOUT_CHANGE_EVENT, { detail }));
  return detail;
}

/**
 * 监听元素尺寸变化，同一帧内合并多次回调。
 * 元素尺寸不变但根字号或视口变化时也会重新回调，调用方可以按 rem 重算。
 * @param {Element} element
 * @param {(size: { width: number, height: number }) => void} callback
 * @returns {() => void} 取消监听
 */
export function observeSize(element, callback) {
  if (!element || typeof callback !== 'function') return () => {};
  let frame = 0;
  let lastWidth = -1;
  let lastHeight = -1;

  const measure = () => {
    frame = 0;
    if (!element.isConnected) return;
    const rect = element.getBoundingClientRect();
    const width = Math.round(rect.width * 100) / 100;
    const height = Math.round(rect.height * 100) / 100;
    if (width === lastWidth && height === lastHeight) return;
    lastWidth = width;
    lastHeight = height;
    callback({ width, height });
  };
  const schedule = () => {
    if (frame) return;
    frame = window.requestAnimationFrame(measure);
  };
  const invalidate = () => {
    lastWidth = -1;
    lastHeight = -1;
    schedule();
  };

  const observer =
    typeof window.ResizeObserver === 'function'
      ? new window.ResizeObserver(schedule)
      : null;
  if (observer) observer.observe(element);
  window.addEventListener('resize', schedule);
  window.addEventListener(LAYOUT_CHANGE_EVENT, invalidate);
  schedule();

  return () => {
    if (observer) observer.disconnect();
    window.removeEventListener('resize', schedule);
    window.removeEventListener(LAYOUT_CHANGE_EVENT, invalidate);
    if (frame) window.cancelAnimationFrame(frame);
    frame = 0;
  };
}

/**
 * 在 App.vue 的 created 里安装一次，监听视口尺寸、根字号与指针类型变化。
 * @returns {() => void} 卸载函数
 */
export function installLayoutObserver() {
  let disposed = false;
  let frame = 0;
  let lastSignature = '';

  const refresh = () => {
    frame = 0;
    if (disposed) return;
    const metrics = readLayoutMetrics();
    const state = computeLayout(
      metrics.width,
      metrics.height,
      metrics.rootFontSize
    );
    const signature = [
      state.mode,
      state.lyrics,
      metrics.width,
      metrics.height,
      metrics.rootFontSize,
      metrics.coarsePointer ? 1 : 0,
    ].join('|');
    if (signature === lastSignature) return;
    lastSignature = signature;
    applyLayout(state);
  };
  const schedule = () => {
    if (disposed || frame) return;
    frame = window.requestAnimationFrame(refresh);
  };

  window.addEventListener('resize', schedule);
  window.addEventListener('orientationchange', schedule);
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', schedule);
    window.visualViewport.addEventListener('scroll', schedule);
  }

  const coarsePointerQuery = window.matchMedia('(pointer: coarse)');
  if (typeof coarsePointerQuery.addEventListener === 'function') {
    coarsePointerQuery.addEventListener('change', schedule);
  } else if (typeof coarsePointerQuery.addListener === 'function') {
    coarsePointerQuery.addListener(schedule);
  }

  // 根字号通常通过 html 的内联样式或 class 调整，属性变化时重新计算
  const mutationObserver = new window.MutationObserver(schedule);
  mutationObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['style', 'class'],
  });

  let resizeObserver = null;
  if (typeof window.ResizeObserver === 'function') {
    resizeObserver = new window.ResizeObserver(schedule);
    resizeObserver.observe(document.documentElement);
  }

  document.addEventListener('visibilitychange', schedule);
  refresh();

  return () => {
    disposed = true;
    if (frame) window.cancelAnimationFrame(frame);
    frame = 0;
    window.removeEventListener('resize', schedule);
    window.removeEventListener('orientationchange', schedule);
    if (window.visualViewport) {
      window.visualViewport.removeEventListener('resize', schedule);
      window.visualViewport.removeEventListener('scroll', schedule);
    }
    if (typeof coarsePointerQuery.addEventListener === 'function') {
      coarsePointerQuery.removeEventListener('change', schedule);
    } else if (typeof coarsePointerQuery.removeListener === 'function') {
      coarsePointerQuery.removeListener(schedule);
    }
    mutationObserver.disconnect();
    if (resizeObserver) resizeObserver.disconnect();
    document.removeEventListener('visibilitychange', schedule);
  };
}
