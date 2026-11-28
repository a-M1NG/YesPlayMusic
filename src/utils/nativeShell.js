// 原生壳的返回键与状态栏行为。浏览器与 Electron 下不注册任何平台调用。
import { Capacitor } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import { StatusBar, Style } from '@capacitor/status-bar';

const isNative = Capacitor.isNativePlatform();

// 应用主题由 themechange 事件维护；歌词页的深色背景单独标记，
// 因为歌词页的渐变与 AMLL 动态背景不跟随系统主题。
let appTheme = 'light';
let lyricsOpen = false;
let lyricsBackground = null; // 'dark' | 'light' | null（null 表示跟随应用主题）

const isDarkBackground = () => {
  if (!lyricsOpen || lyricsBackground === null) return appTheme === 'dark';
  return lyricsBackground === 'dark';
};

const applyStatusBar = async () => {
  if (!isNative) return;
  const darkBackground = isDarkBackground();
  try {
    // 内容延伸到状态栏下方，状态栏本身保持透明，由页面背景填充，
    // 避免歌词页顶部出现整条与页面无关的黑边
    await StatusBar.setOverlaysWebView({ overlay: true });
    await StatusBar.setBackgroundColor({ color: '#00000000' });
    // Style.Dark 对应浅色图标，Style.Light 对应深色图标
    await StatusBar.setStyle({
      style: darkBackground ? Style.Dark : Style.Light,
    });
  } catch (error) {
    console.log('[native] 状态栏设置失败', error && error.message);
  }
};

/**
 * 让状态栏颜色跟随主题。背景由页面绘制，状态栏只负责图标明暗。
 * @param {'light' | 'dark'} theme
 */
export async function updateStatusBar(theme) {
  appTheme = theme === 'dark' ? 'dark' : 'light';
  await applyStatusBar();
}

/**
 * 歌词页打开或关闭时切换状态栏图标，退出后恢复到当前主题。
 * @param {boolean} open 歌词页是否打开
 * @param {'dark' | 'light' | null} background 歌词页顶栏背景的明暗，null 表示跟随主题
 */
export function setLyricsStatusBar(open, background = null) {
  if (!isNative) return;
  const nextBackground = open ? background : null;
  if (lyricsOpen === open && lyricsBackground === nextBackground) return;
  lyricsOpen = open;
  lyricsBackground = nextBackground;
  applyStatusBar();
}

/**
 * 注册返回键处理：歌词页先关闭，其次回退路由，首页最小化。
 * @param {{ router: import('vue-router').default, store: import('vuex').default }} options
 * @returns {() => void} 取消注册
 */
export function initNativeShell({ router, store }) {
  if (!isNative) return () => {};

  let backListener = null;
  let disposed = false;
  CapacitorApp.addListener('backButton', () => {
    if (store.state.showLyrics) {
      store.commit('toggleLyrics');
      return;
    }
    if (router.currentRoute.name === 'home') {
      CapacitorApp.minimizeApp();
      return;
    }
    if (window.history.length > 1) {
      router.back();
      return;
    }
    CapacitorApp.minimizeApp();
  })
    .then(handle => {
      if (disposed) {
        handle.remove();
        return;
      }
      backListener = handle;
    })
    .catch(error => {
      // 浏览器里预览原生布局时没有插件代理，这里只记录，不影响页面
      console.log('[native] 返回键监听注册失败', error && error.message);
    });

  const handleThemeChange = event => updateStatusBar(event.detail);
  window.addEventListener('themechange', handleThemeChange);
  updateStatusBar(document.body.getAttribute('data-theme') || 'light');

  return () => {
    disposed = true;
    if (backListener) backListener.remove();
    window.removeEventListener('themechange', handleThemeChange);
  };
}
