// Electron 主进程与渲染进程共用的平台判定
export const isWindows = process.platform === 'win32';
export const isMac = process.platform === 'darwin';
export const isLinux = process.platform === 'linux';
export const isDevelopment = process.env.NODE_ENV === 'development';

// Electron 主进程按平台决定是否创建托盘与 MPRIS
export const isCreateTray = isWindows || isLinux || isDevelopment;
export const isCreateMpris = isLinux;

// Capacitor 原生壳会在页面脚本执行前注入桥对象：
// Android 为 window.androidBridge，iOS 为 window.webkit.messageHandlers.bridge。
const detectPlatform = () => {
  if (typeof window === 'undefined') return 'web';
  if (window.androidBridge) return 'android';
  const webkit = window.webkit;
  if (webkit && webkit.messageHandlers && webkit.messageHandlers.bridge) {
    return 'ios';
  }
  return 'web';
};

export const platformName = detectPlatform();
export const isNativePlatform = platformName !== 'web';

// 在根元素标记运行容器，供需要区分浏览器、Electron 与原生壳的脚本读取
export function initPlatform() {
  let container = 'web';
  if (isNativePlatform) {
    container = platformName;
  } else if (process.env.IS_ELECTRON) {
    container = 'electron';
  }
  document.documentElement.dataset.platform = container;
}
