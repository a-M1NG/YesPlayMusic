// 布局状态的 Vue 订阅层。
// 组件只读取 isCompact / lyricsSplit / coarsePointer / appHeight，
// 不在组件里自行判断窗口宽度。
import { LAYOUT_CHANGE_EVENT, readRootFontSize } from '@/utils/layout';

const COARSE_POINTER_QUERY = '(pointer: coarse)';

function readStoredNumber(root, property, fallback) {
  const value = parseFloat(root.style.getPropertyValue(property));
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function createInitialState() {
  const root = document.documentElement;
  const viewport = window.visualViewport;
  const viewportHeight = Math.round(
    (viewport && viewport.height) || window.innerHeight || 0
  );
  return {
    device: root.dataset.device || 'desktop',
    orientation: root.dataset.orientation,
    mode: root.dataset.layout === 'compact' ? 'compact' : 'regular',
    lyrics: root.dataset.lyrics === 'split' ? 'split' : 'stacked',
    coarsePointer:
      ['phone', 'tablet'].includes(root.dataset.device) ||
      (typeof window.matchMedia === 'function' &&
        window.matchMedia(COARSE_POINTER_QUERY).matches),
    appHeight: readStoredNumber(root, '--app-height', viewportHeight),
    width: root.clientWidth || window.innerWidth || 0,
    rootFontSize: readRootFontSize(),
  };
}

export default {
  data() {
    return {
      layoutState: createInitialState(),
    };
  },
  computed: {
    isPhone() {
      return this.layoutState.device === 'phone';
    },
    isTablet() {
      return this.layoutState.device === 'tablet';
    },
    isLandscape() {
      return this.layoutState.orientation === 'landscape';
    },
    isCompact() {
      return this.layoutState.mode === 'compact';
    },
    lyricsSplit() {
      return this.layoutState.lyrics === 'split';
    },
    coarsePointer() {
      return this.layoutState.coarsePointer;
    },
    appHeight() {
      return this.layoutState.appHeight;
    },
    rootFontSize() {
      return this.layoutState.rootFontSize;
    },
  },
  created() {
    this.handleViewportLayoutChange = event => {
      const detail = event && event.detail;
      if (!detail) return;
      this.layoutState.device = detail.device;
      this.layoutState.orientation = detail.orientation;
      if (detail.mode) this.layoutState.mode = detail.mode;
      if (detail.lyrics) this.layoutState.lyrics = detail.lyrics;
      this.layoutState.coarsePointer = !!detail.coarsePointer;
      if (detail.height) this.layoutState.appHeight = detail.height;
      if (detail.width) this.layoutState.width = detail.width;
      if (detail.rootFontSize) {
        this.layoutState.rootFontSize = detail.rootFontSize;
      }
    };
    window.addEventListener(
      LAYOUT_CHANGE_EVENT,
      this.handleViewportLayoutChange
    );
  },
  beforeDestroy() {
    window.removeEventListener(
      LAYOUT_CHANGE_EVENT,
      this.handleViewportLayoutChange
    );
  },
};
