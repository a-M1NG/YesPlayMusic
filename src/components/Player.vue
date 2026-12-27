<template>
  <div
    ref="player"
    class="player"
    data-layout-block="player"
    @click="handleClick"
    @mousedown="handleMouseDown"
  >
    <div
      class="progress-bar"
      :class="{
        nyancat: settings.nyancatStyle,
        'nyancat-stop': settings.nyancatStyle && !player.playing,
      }"
      @click.stop
    >
      <vue-slider
        v-model="player.sliderProgress"
        :min="0"
        :max="player.currentTrackDuration"
        :interval="1"
        :drag-on-click="true"
        :duration="0"
        :dot-size="12"
        :height="2"
        :tooltip-formatter="formatTrackTime"
        :lazy="true"
        :silent="true"
      ></vue-slider>
    </div>
    <div class="controls">
      <div class="playing">
        <div class="container" @click.stop>
          <img
            :src="currentTrack.al && currentTrack.al.picUrl | resizeImage(224)"
            loading="lazy"
            @click="goToAlbum"
          />
          <div class="track-info" :title="audioSource">
            <div
              :class="['name', { 'has-list': hasList() }]"
              @click="hasList() && goToList()"
            >
              {{ currentTrack.name }}
            </div>
            <div class="artist">
              <span
                v-for="(ar, index) in currentTrack.ar"
                :key="ar.id"
                @click="ar.id && goToArtist(ar.id)"
              >
                <span :class="{ ar: ar.id }"> {{ ar.name }} </span
                ><span v-if="index !== currentTrack.ar.length - 1">, </span>
              </span>
            </div>
          </div>
          <div class="like-button">
            <button-icon
              :title="
                player.isCurrentTrackLiked
                  ? $t('player.unlike')
                  : $t('player.like')
              "
              @click.native="likeATrack(player.currentTrack.id)"
            >
              <svg-icon
                v-show="!player.isCurrentTrackLiked"
                icon-class="heart"
              ></svg-icon>
              <svg-icon
                v-show="player.isCurrentTrackLiked"
                icon-class="heart-solid"
              ></svg-icon>
            </button-icon>
          </div>
        </div>
        <div class="blank"></div>
      </div>
      <div class="middle-control-buttons">
        <div class="blank"></div>
        <div class="container" @click.stop>
          <button-icon
            v-show="!player.isPersonalFM"
            :title="$t('player.previous')"
            @click.native="playPrevTrack"
            ><svg-icon icon-class="previous"
          /></button-icon>
          <button-icon
            v-show="player.isPersonalFM"
            title="不喜欢"
            @click.native="moveToFMTrash"
            ><svg-icon icon-class="thumbs-down"
          /></button-icon>
          <button-icon
            class="play"
            :title="$t(player.playing ? 'player.pause' : 'player.play')"
            @click.native="playOrPause"
          >
            <svg-icon :icon-class="player.playing ? 'pause' : 'play'"
          /></button-icon>
          <button-icon :title="$t('player.next')" @click.native="playNextTrack"
            ><svg-icon icon-class="next"
          /></button-icon>
        </div>
        <div class="blank"></div>
      </div>
      <div class="right-control-buttons">
        <div class="blank"></div>
        <div class="container" @click.stop>
          <button-icon
            class="queue-button"
            :title="$t('player.nextUp')"
            :class="{
              active: $route.name === 'next',
              disabled: player.isPersonalFM,
            }"
            @click.native="goToNextTracksPage"
            ><svg-icon icon-class="list"
          /></button-icon>
          <button-icon
            :class="{
              active: player.repeatMode !== 'off',
              disabled: player.isPersonalFM,
            }"
            :title="
              player.repeatMode === 'one'
                ? $t('player.repeatTrack')
                : $t('player.repeat')
            "
            @click.native="switchRepeatMode"
          >
            <svg-icon
              v-show="player.repeatMode !== 'one'"
              icon-class="repeat"
            />
            <svg-icon
              v-show="player.repeatMode === 'one'"
              icon-class="repeat-1"
            />
          </button-icon>
          <button-icon
            :class="{ active: player.shuffle, disabled: player.isPersonalFM }"
            :title="$t('player.shuffle')"
            @click.native="switchShuffle"
            ><svg-icon icon-class="shuffle"
          /></button-icon>
          <button-icon
            v-if="settings.enableReversedMode"
            :class="{ active: player.reversed, disabled: player.isPersonalFM }"
            :title="$t('player.reversed')"
            @click.native="switchReversed"
            ><svg-icon icon-class="sort-up"
          /></button-icon>
          <div class="volume-control">
            <button-icon :title="$t('player.mute')" @click.native="mute">
              <svg-icon v-show="volume > 0.5" icon-class="volume" />
              <svg-icon v-show="volume === 0" icon-class="volume-mute" />
              <svg-icon
                v-show="volume <= 0.5 && volume !== 0"
                icon-class="volume-half"
              />
            </button-icon>
            <div class="volume-bar">
              <vue-slider
                v-model="volume"
                :min="0"
                :max="1"
                :interval="0.01"
                :drag-on-click="true"
                :duration="0"
                tooltip="none"
                :dot-size="12"
              ></vue-slider>
            </div>
          </div>

          <button-icon
            class="lyrics-button"
            title="歌词"
            @click.native="toggleLyrics"
            ><svg-icon icon-class="arrow-up"
          /></button-icon>
        </div>
      </div>
    </div>
  </div>
</template>

<script>
import { mapState, mapMutations, mapActions } from 'vuex';
import '@/assets/css/slider.css';

import ButtonIcon from '@/components/ButtonIcon.vue';
import VueSlider from 'vue-slider-component';
import { goToListSource, hasListSource } from '@/utils/playList';
import { formatTrackTime } from '@/utils/common';
import viewport from '@/mixins/viewport';
import { animateTrackSkip } from '@/utils/trackSkipMotion';

// 胶囊左右边缘拦截系统返回手势的感应宽度与最小移动距离
const EDGE_GUARD_ZONE = 16;
const EDGE_GUARD_MOVE = 4;

export default {
  name: 'Player',
  components: {
    ButtonIcon,
    VueSlider,
  },
  mixins: [viewport],
  data() {
    return {
      mouseDownTarget: null,
    };
  },
  computed: {
    ...mapState(['player', 'settings', 'data']),
    currentTrack() {
      return this.player.currentTrack;
    },
    volume: {
      get() {
        return this.player.volume;
      },
      set(value) {
        this.player.volume = value;
      },
    },
    playing() {
      return this.player.playing;
    },
    audioSource() {
      return this.player._howler?._src.includes('kuwo.cn')
        ? '音源来自酷我音乐'
        : '';
    },
  },
  mounted() {
    this.setupMediaControls();
    window.addEventListener('keydown', this.handleKeydown);
    // 位移与边界值不参与渲染，直接挂在实例上避免进入响应式系统
    this.playerElement = this.$refs.player || null;
    this.edgeTouch = null;
    this.attachEdgeGuard();
  },
  beforeDestroy() {
    window.removeEventListener('keydown', this.handleKeydown);
    this.detachEdgeGuard();
  },
  methods: {
    ...mapMutations(['toggleLyrics']),
    ...mapActions(['showToast', 'likeATrack']),
    handleClick(event) {
      if (event.target == this.mouseDownTarget) {
        this.toggleLyrics();
      }
    },
    handleMouseDown(event) {
      this.mouseDownTarget = event.target;
    },

    attachEdgeGuard() {
      const element = this.playerElement;
      if (!element) return;
      // touchmove 必须以 passive: false 注册，才能取消系统手势与随之产生的滚动
      element.addEventListener('touchstart', this.handleEdgeTouchStart, {
        passive: true,
      });
      element.addEventListener('touchmove', this.handleEdgeTouchMove, {
        passive: false,
      });
    },
    detachEdgeGuard() {
      const element = this.playerElement;
      if (!element) return;
      element.removeEventListener('touchstart', this.handleEdgeTouchStart);
      element.removeEventListener('touchmove', this.handleEdgeTouchMove);
      this.playerElement = null;
      this.edgeTouch = null;
    },
    handleEdgeTouchStart(event) {
      this.edgeTouch = null;
      if (!this.isCompact) return;
      const touch = event.touches[0];
      const element = this.playerElement;
      if (!touch || !element) return;
      const rect = element.getBoundingClientRect();
      if (
        touch.clientX - rect.left > EDGE_GUARD_ZONE &&
        rect.right - touch.clientX > EDGE_GUARD_ZONE
      ) {
        return;
      }
      this.edgeTouch = { x: touch.clientX, y: touch.clientY };
    },
    handleEdgeTouchMove(event) {
      if (!this.edgeTouch) return;
      const touch = event.touches[0];
      if (!touch) return;
      if (
        Math.abs(touch.clientX - this.edgeTouch.x) < EDGE_GUARD_MOVE &&
        Math.abs(touch.clientY - this.edgeTouch.y) < EDGE_GUARD_MOVE
      ) {
        return;
      }
      event.preventDefault();
    },

    playPrevTrack(event) {
      if (this.isPhone || this.isTablet) animateTrackSkip(event, -1);
      this.player.playPrevTrack();
    },
    playOrPause() {
      this.player.playOrPause();
    },
    playNextTrack(event) {
      if (this.isPhone || this.isTablet) animateTrackSkip(event, 1);
      if (this.player.isPersonalFM) {
        this.player.playNextFMTrack();
      } else {
        this.player.playNextTrack();
      }
    },
    goToNextTracksPage() {
      if (this.player.isPersonalFM) return;
      this.$route.name === 'next'
        ? this.$router.go(-1)
        : this.$router.push({ name: 'next' });
    },
    formatTrackTime(value) {
      return formatTrackTime(value);
    },
    hasList() {
      return hasListSource();
    },
    goToList() {
      goToListSource();
    },
    goToAlbum() {
      if (this.player.currentTrack.al.id === 0) return;
      this.$router.push({ path: '/album/' + this.player.currentTrack.al.id });
    },
    goToArtist(id) {
      this.$router.push({ path: '/artist/' + id });
    },
    moveToFMTrash() {
      this.player.moveToFMTrash();
    },
    switchRepeatMode() {
      this.player.switchRepeatMode();
    },
    switchShuffle() {
      this.player.switchShuffle();
    },
    switchReversed() {
      this.player.switchReversed();
    },
    mute() {
      this.player.mute();
    },

    setupMediaControls() {
      if ('mediaSession' in navigator) {
        navigator.mediaSession.setActionHandler('play', () => {
          this.playOrPause();
        });
        navigator.mediaSession.setActionHandler('pause', () => {
          this.playOrPause();
        });
        navigator.mediaSession.setActionHandler('previoustrack', () => {
          this.playPrevTrack();
        });
        navigator.mediaSession.setActionHandler('nexttrack', () => {
          this.playNextTrack();
        });
      }
    },

    handleKeydown(event) {
      switch (event.code) {
        case 'MediaPlayPause':
          this.playOrPause();
          break;
        case 'MediaTrackPrevious':
          this.playPrevTrack();
          break;
        case 'MediaTrackNext':
          this.playNextTrack();
          break;
        default:
          break;
      }
    },
  },
};
</script>

<style lang="scss" scoped>
.player {
  position: fixed;
  bottom: 0;
  right: 0;
  left: 0;
  display: flex;
  flex-direction: column;
  justify-content: space-around;
  height: var(--player-height);
  backdrop-filter: saturate(180%) blur(30px);
  // background-color: rgba(255, 255, 255, 0.86);
  background-color: var(--color-navbar-bg);
  z-index: 100;
}

@supports (-moz-appearance: none) {
  .player {
    background-color: var(--color-body-bg);
  }
}

.progress-bar {
  margin-top: -6px;
  margin-bottom: -6px;
  width: 100%;
}

.controls {
  display: grid;
  // 左右两侧由内容决定，中间控制区固定，左侧播放信息吸收剩余宽度
  grid-template-columns: minmax(0, 1fr) auto auto;
  height: 100%;
  min-width: 0;
  padding: 0 max(var(--gutter), var(--safe-right)) 0
    max(var(--gutter), var(--safe-left));
}

.blank {
  flex-grow: 1;
}

.playing {
  display: flex;
  min-width: 0;
}

.playing .container {
  display: flex;
  align-items: center;
  min-width: 0;
  img {
    flex: 0 0 auto;
    height: clamp(2.25rem, 1.9rem + 1.2vw, 2.875rem);
    width: auto;
    aspect-ratio: 1 / 1;
    object-fit: cover;
    // 与播放器胶囊、歌词页大封面使用同一套 0.75rem 圆角
    border-radius: 0.75rem;
    box-shadow: 0 6px 8px -2px rgba(0, 0, 0, 0.16);
    cursor: pointer;
    user-select: none;
  }
  .track-info {
    height: clamp(2.25rem, 1.9rem + 1.2vw, 2.875rem);
    min-width: 0;
    margin-left: clamp(8px, 1vw, 12px);
    display: flex;
    flex-direction: column;
    justify-content: center;
    .name {
      font-weight: 600;
      font-size: clamp(0.875rem, 0.82rem + 0.3vw, 1rem);
      opacity: 0.88;
      color: var(--color-text);
      margin-bottom: 4px;
      display: -webkit-box;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 1;
      overflow: hidden;
      word-break: break-all;
    }
    .has-list {
      cursor: pointer;
      &:hover {
        text-decoration: underline;
      }
    }
    .artist {
      font-size: clamp(0.6875rem, 0.66rem + 0.2vw, 0.75rem);
      opacity: 0.58;
      color: var(--color-text);
      display: -webkit-box;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 1;
      overflow: hidden;
      word-break: break-all;
      span.ar {
        cursor: pointer;
        &:hover {
          text-decoration: underline;
        }
      }
    }
  }
}

.middle-control-buttons {
  display: flex;
  flex: 0 0 auto;
}

.middle-control-buttons .container {
  flex: 1;
  display: flex;
  justify-content: center;
  align-items: center;
  padding: 0 clamp(4px, 0.6vw, 8px);
  .button-icon {
    margin: 0 clamp(3px, 0.6vw, 8px);
  }
  .play {
    height: clamp(2.25rem, 2rem + 0.8vw, 2.625rem);
    width: clamp(2.25rem, 2rem + 0.8vw, 2.625rem);
    .svg-icon {
      width: 24px;
      height: 24px;
    }
  }
}

.right-control-buttons {
  display: flex;
  flex: 0 0 auto;
}

.right-control-buttons .container {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  .expand {
    margin-left: 24px;
    .svg-icon {
      height: 24px;
      width: 24px;
    }
  }
  .active .svg-icon {
    color: var(--color-primary);
  }
  .volume-control {
    margin-left: 4px;
    display: flex;
    align-items: center;
    .volume-bar {
      width: clamp(3.5rem, 6vw, 5.25rem);
    }
  }
}

.like-button {
  margin-left: clamp(8px, 1.2vw, 16px);
}

.button-icon.disabled {
  cursor: default;
  opacity: 0.38;
  &:hover {
    background: none;
  }
  &:active {
    transform: unset;
  }
}

// 紧凑布局：底部播放栏改为悬浮胶囊。
// 高度由 --player-height 决定，控制行 40px 与进度条热区 24px 正好填满胶囊。
html[data-layout='compact'] .player {
  right: 12px;
  left: 12px;
  bottom: calc(var(--tabbar-height) + var(--safe-bottom) + 8px);
  flex-direction: column-reverse;
  justify-content: flex-start;
  // 与封面、歌词页大封面统一为 0.75rem，不再使用单独的 24px 胶囊圆角
  border-radius: 0.75rem;
  // 让封面等子元素贴合胶囊的圆角
  overflow: hidden;
  background-color: rgba(255, 255, 255, 0.72);
  backdrop-filter: saturate(180%) blur(24px);
  box-shadow: 0 12px 28px -12px rgba(0, 0, 0, 0.32),
    0 2px 6px -2px rgba(0, 0, 0, 0.12), inset 0 0 0 1px rgba(255, 255, 255, 0.4);
}

html[data-layout='compact'] body[data-theme='dark'] .player {
  background-color: rgba(28, 28, 30, 0.72);
  box-shadow: 0 12px 28px -12px rgba(0, 0, 0, 0.56),
    0 2px 6px -2px rgba(0, 0, 0, 0.32),
    inset 0 0 0 1px rgba(255, 255, 255, 0.08);
}

html[data-layout='compact'] .player .controls {
  flex: 0 0 40px;
  height: 40px;
  padding: 0 6px 0 10px;
}

// 进度条拖动热区至少 24px：滑块本体 2px 加上下各 11px 内边距
html[data-layout='compact'] .player .progress-bar {
  flex: 0 0 24px;
  box-sizing: border-box;
  height: 24px;
  margin: 0;
  padding: 0 14px;
  touch-action: none;
}

// 滑块容器的 width 由组件写成内联 auto，块级布局下会填满进度条宽度
html[data-layout='compact'] .player .progress-bar .vue-slider {
  height: 2px !important;
  padding: 11px 0 !important;
  touch-action: none;
}

html[data-layout='compact'] .player .button-icon {
  min-height: 2.5rem;
}

// 胶囊里重新显示上一曲
html[data-layout='compact']
  .player
  .middle-control-buttons
  .container
  > .button-icon:first-child {
  display: flex;
}

// 胶囊只保留歌词入口，队列与循环等控制在常规布局中使用
html[data-layout='compact']
  .player
  .controls
  .right-control-buttons
  .button-icon:not(.lyrics-button) {
  display: none;
}

html[data-layout='compact'] .player .lyrics-button {
  margin-left: 2px;
}
</style>

<style lang="scss">
// 紧凑布局的播放器是悬浮胶囊，该变量同时决定 main 的底部内边距
html[data-layout='compact'] {
  --player-height: 64px;
}
</style>
