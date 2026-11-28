<template>
  <div id="app" :class="{ 'user-select-none': userSelectNone }">
    <ApiSetup v-if="needsApiSetup" />
    <template v-else>
      <Scrollbar v-show="!showLyrics" ref="scrollbar" />
      <Navbar v-show="showNavbar" ref="navbar" />
      <MobileTabBar v-show="showNavbar" />
      <main
        ref="main"
        data-layout-block="main"
        :style="{ overflow: enableScrolling ? 'auto' : 'hidden' }"
        @scroll="handleScroll"
      >
        <keep-alive :max="3">
          <router-view v-if="$route.meta.keepAlive"></router-view>
        </keep-alive>
        <router-view v-if="!$route.meta.keepAlive"></router-view>
      </main>
      <transition name="slide-up">
        <Player v-if="enablePlayer" v-show="showPlayer" ref="player" />
      </transition>
      <Toast />
      <ModalAddTrackToPlaylist v-if="isAccountLoggedIn" />
      <ModalNewPlaylist v-if="isAccountLoggedIn" />
      <transition v-if="enablePlayer" name="slide-up">
        <!-- 窗口可见性只经 :active 下发，元素不随最小化进入 display:none，恢复时不会重放上滑过渡，尺寸也不会归零 -->
        <Lyrics
          v-if="lyricsMounted"
          v-show="showLyrics"
          :active="lyricsActive"
        />
      </transition>
    </template>
  </div>
</template>

<script>
import ApiSetup from './components/ApiSetup.vue';
import ModalAddTrackToPlaylist from './components/ModalAddTrackToPlaylist.vue';
import ModalNewPlaylist from './components/ModalNewPlaylist.vue';
import Scrollbar from './components/Scrollbar.vue';
import Navbar from './components/Navbar.vue';
import MobileTabBar from './components/MobileTabBar.vue';
import Player from './components/Player.vue';
import Toast from './components/Toast.vue';
import { ipcRenderer } from './electron/ipcRenderer';
import { isAccountLoggedIn, isLooseLoggedIn } from '@/utils/auth';
import { installLayoutObserver } from '@/utils/layout';
import { isNativePlatform } from '@/utils/platform';
import { setLyricsStatusBar } from '@/utils/nativeShell';
import { initNativeMediaSession } from '@/utils/mediaSession';
import Lyrics from './views/lyrics.vue';
import { mapState } from 'vuex';

export default {
  name: 'App',
  components: {
    ApiSetup,
    Navbar,
    Player,
    Toast,
    ModalAddTrackToPlaylist,
    ModalNewPlaylist,
    Lyrics,
    Scrollbar,
    MobileTabBar,
  },
  data() {
    return {
      isElectron: process.env.IS_ELECTRON, // true || undefined
      userSelectNone: false,
      windowVisible: !document.hidden,
      nativeWindowVisible: true,
      lyricsMounted: false,
    };
  },
  computed: {
    ...mapState(['showLyrics', 'settings', 'player', 'enableScrolling']),
    isAccountLoggedIn() {
      return isAccountLoggedIn();
    },
    showPlayer() {
      return (
        [
          'mv',
          'loginUsername',
          'login',
          'loginAccount',
          'lastfmCallback',
        ].includes(this.$route.name) === false
      );
    },
    enablePlayer() {
      return this.player.enabled && this.$route.name !== 'lastfmCallback';
    },
    lyricsActive() {
      return this.showLyrics && this.windowVisible;
    },
    showNavbar() {
      return this.$route.name !== 'lastfmCallback';
    },
    // 原生壳首次启动没有接口地址时先显示连接引导，避免页面空白
    // 内置接口服务的版本直接使用 127.0.0.1，不需要首次引导
    needsApiSetup() {
      if (!isNativePlatform) return false;
      if (process.env.VUE_APP_EMBEDDED_API === '1') return false;
      return !String(this.settings.apiBaseUrl || '').trim();
    },
  },
  watch: {
    showLyrics(show) {
      if (show) this.lyricsMounted = true;
      this.$store.commit('enableScrolling', !show);
      this.syncStatusBar();
    },
    'settings.lyricsBackground'() {
      this.syncStatusBar();
    },
  },
  created() {
    if (this.isElectron) ipcRenderer(this);
    window.addEventListener('keydown', this.handleKeydown);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    // 布局状态由此处安装的观察器统一写入，子组件只读取 data-layout / data-lyrics
    this.uninstallLayoutObserver = installLayoutObserver();
    this.uninstallMediaSession = initNativeMediaSession(this.player);
    this.fetchData();
  },
  beforeDestroy() {
    window.removeEventListener('keydown', this.handleKeydown);
    document.removeEventListener(
      'visibilitychange',
      this.handleVisibilityChange
    );
    if (this.uninstallLayoutObserver) this.uninstallLayoutObserver();
    if (this.uninstallMediaSession) this.uninstallMediaSession();
  },
  methods: {
    // 歌词页的渐变与 AMLL 背景是深色底，状态栏图标需要随之切换；
    // 其余背景与应用页面跟随当前主题，退出歌词页时恢复
    syncStatusBar() {
      if (!isNativePlatform) return;
      this.$nextTick(() => {
        let background = null;
        if (this.showLyrics) {
          // 歌词页的渐变与 AMLL 背景是深色底，其余背景跟随应用主题
          const setting = this.settings.lyricsBackground;
          background = setting === true || setting === 'amll' ? 'dark' : null;
        }
        setLyricsStatusBar(this.showLyrics, background);
      });
    },
    handleVisibilityChange() {
      // Electron 13 在 Win11 上的页面可见性可能在最小化和恢复后都不准确。
      const nativeWindows =
        this.isElectron && window.require('os').platform() === 'win32';
      this.windowVisible =
        this.nativeWindowVisible && (nativeWindows || !document.hidden);
    },
    handleKeydown(e) {
      if (e.code === 'Space') {
        if (e.target.tagName === 'INPUT') return false;
        if (this.$route.name === 'mv') return false;
        e.preventDefault();
        this.player.playOrPause();
      }
    },
    fetchData() {
      if (!isLooseLoggedIn()) return;
      this.$store.dispatch('fetchLikedSongs');
      this.$store.dispatch('fetchLikedSongsWithDetails');
      this.$store.dispatch('fetchLikedPlaylist');
      if (isAccountLoggedIn()) {
        this.$store.dispatch('fetchLikedAlbums');
        this.$store.dispatch('fetchLikedArtists');
        this.$store.dispatch('fetchLikedMVs');
        this.$store.dispatch('fetchCloudDisk');
      }
    },
    handleScroll() {
      this.$refs.scrollbar.handleScroll();
    },
  },
};
</script>

<style lang="scss">
#app {
  width: 100%;
  min-height: var(--app-height, 100%);
  transition: all 0.4s;
}

main {
  position: fixed;
  top: 0;
  bottom: 0;
  right: 0;
  left: 0;
  overflow: auto;
  padding: calc(var(--nav-height) + var(--safe-top) + clamp(1rem, 2vw, 2rem))
    calc(var(--gutter) + var(--safe-right))
    calc(var(--player-height) + var(--safe-bottom) + clamp(1.5rem, 2vw, 2.5rem))
    calc(var(--gutter) + var(--safe-left));
  box-sizing: border-box;
  scrollbar-width: none; // firefox
}

// 紧凑布局的底部同时有播放器与 tab bar，内容区让出两层高度
[data-layout='compact'] main {
  padding-bottom: calc(
    var(--player-height) + var(--tabbar-height) + var(--safe-bottom) +
      clamp(1.5rem, 2vw, 2.5rem)
  );
}

main::-webkit-scrollbar {
  width: 0px;
}

// 非紧凑布局的播放器直接贴底，系统栏透明后需要让出底部手势条与三键导航栏
html:not([data-layout='compact']) #app > .player {
  bottom: var(--safe-bottom);
}

.slide-up-enter-active,
.slide-up-leave-active {
  transition: transform 0.4s;
}
.slide-up-enter,
.slide-up-leave-to {
  transform: translateY(100%);
}
</style>
