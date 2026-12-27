// Vue CLI 将这个无外部依赖的函数同样放入首屏 HTML，挂载前后使用同一套判定。
// Android 通过 smallestScreenWidthDp 提供设备尺寸。浏览器使用屏幕短边，
// 真实可用的窗口尺寸则决定能否分栏，两者在分屏和软键盘出现时会不同。
module.exports = function viewportPolicy(win, width, height, rem, limits) {
  const root = win.document.documentElement;
  const dp = Number(root.dataset.smallestWidthDp);
  const nav = win.navigator;
  const ua = nav.userAgent || '';
  const native = !!(
    win.androidBridge ||
    dp ||
    root.dataset.platform === 'android'
  );
  const ipad =
    /iPad/.test(ua) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
  const coarse = win.matchMedia && win.matchMedia('(pointer: coarse)').matches;
  const mobile = !!(native || ipad || coarse || /Android|iPhone|iPod/.test(ua));
  const screen = win.screen || {};
  const shortSide =
    dp || Math.min(screen.width || width, screen.height || height);
  const tablet = dp > 0 ? dp >= 600 : ipad || (mobile && shortSide >= 600);
  const device = tablet ? 'tablet' : mobile ? 'phone' : 'desktop';
  const scale = rem / 16;
  const landscape = width > height;
  const room =
    width >= limits.compactBelow * scale &&
    height >= limits.splitMinHeight * scale;
  const compact = !room || (mobile && (!tablet || !landscape));
  const split = mobile
    ? tablet &&
      landscape &&
      width >= limits.tabletSplitWidth * scale &&
      height >= limits.tabletSplitHeight * scale
    : width >= limits.splitMinWidth * scale &&
      height >= limits.splitMinHeight * scale;
  return {
    device,
    orientation: landscape ? 'landscape' : 'portrait',
    coarsePointer: !!(coarse || mobile),
    mode: compact ? 'compact' : 'regular',
    lyrics: split ? 'split' : 'stacked',
  };
};
