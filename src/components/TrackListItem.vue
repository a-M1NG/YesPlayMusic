<template>
  <div
    class="track"
    :class="trackClass"
    :style="trackStyle"
    :title="showUnavailableSongInGreyStyle ? track.reason : ''"
    @mouseover="hover = true"
    @mouseleave="hover = false"
    @touchstart="handleTouchStart"
    @touchmove="handleTouchMove"
    @touchend="handleTouchEnd"
    @touchcancel="handleTouchEnd"
  >
    <img
      v-if="!isAlbum"
      :src="imgUrl"
      loading="lazy"
      :class="{ hover: focus }"
      @click="goToAlbum"
    />
    <div v-if="showOrderNumber" class="no">
      <button v-show="focus && playable && !isPlaying" @click="playTrack">
        <svg-icon
          icon-class="play"
          style="height: 14px; width: 14px"
        ></svg-icon>
      </button>
      <span v-show="(!focus || !playable) && !isPlaying">{{ trackNo }}</span>
      <button v-show="isPlaying">
        <svg-icon
          icon-class="volume"
          style="height: 16px; width: 16px"
        ></svg-icon>
      </button>
    </div>
    <div class="title-and-artist">
      <div class="container">
        <div class="title">
          {{ track.name }}
          <span v-if="isSubTitle" :title="subTitle" class="sub-title">
            ({{ subTitle }})
          </span>
          <span v-if="isAlbum" class="featured">
            <ArtistsInLine
              :artists="track.ar"
              :exclude="$parent.albumObject.artist.name"
              prefix="-"
          /></span>
          <span
            v-if="isAlbum && (track.mark & 1048576) === 1048576"
            class="explicit-symbol"
            ><ExplicitSymbol
          /></span>
        </div>
        <div v-if="!isAlbum" class="artist">
          <span
            v-if="(track.mark & 1048576) === 1048576"
            class="explicit-symbol before-artist"
            ><ExplicitSymbol :size="15"
          /></span>
          <ArtistsInLine :artists="artists" />
          <span v-if="showAlbumName && albumName" class="artist-album"
            >&nbsp;- {{ albumName }}</span
          >
        </div>
      </div>
      <div></div>
    </div>

    <div v-if="showAlbumName" class="album">
      <router-link v-if="album && album.id" :to="`/album/${album.id}`">{{
        album.name
      }}</router-link>
      <div></div>
    </div>

    <div v-if="showLikeButton" class="actions">
      <button @click="likeThisSong">
        <svg-icon
          icon-class="heart"
          :style="{
            visibility: focus && !isLiked ? 'visible' : 'hidden',
          }"
        ></svg-icon>
        <svg-icon v-show="isLiked" icon-class="heart-solid"></svg-icon>
      </button>
    </div>
    <div v-if="showTrackTime" class="time">
      {{ track.dt | formatTime }}
    </div>

    <div v-if="track.playCount" class="count"> {{ track.playCount }}</div>
  </div>
</template>

<script>
import ArtistsInLine from '@/components/ArtistsInLine.vue';
import ExplicitSymbol from '@/components/ExplicitSymbol.vue';
import { mapState } from 'vuex';
import { isNil } from 'lodash';

// 长按打开菜单的判定时间与允许的手指移动距离
const LONG_PRESS_DELAY = 500;
const LONG_PRESS_MOVE = 10;

export default {
  name: 'TrackListItem',
  components: { ArtistsInLine, ExplicitSymbol },

  props: {
    trackProp: Object,
    trackNo: Number,
    highlightPlayingTrack: {
      type: Boolean,
      default: true,
    },
    // 紧凑布局下触摸单行需要长按才能打开菜单
    compactLayout: {
      type: Boolean,
      default: false,
    },
  },

  data() {
    return {
      hover: false,
      trackStyle: {},
      longPressTimer: null,
      longPressTriggered: false,
      pressStart: null,
    };
  },

  computed: {
    ...mapState(['settings']),
    track() {
      return this.type === 'cloudDisk'
        ? this.trackProp.simpleSong
        : this.trackProp;
    },
    playable() {
      return this.track?.privilege?.pl > 0 || this.track?.playable;
    },
    imgUrl() {
      let image =
        this.track?.al?.picUrl ??
        this.track?.album?.picUrl ??
        'https://p2.music.126.net/UeTuwE7pvjBpypWLudqukA==/3132508627578625.jpg';
      return image + '?param=224y224';
    },
    artists() {
      const { ar, artists } = this.track;
      if (!isNil(ar)) return ar;
      if (!isNil(artists)) return artists;
      return [];
    },
    album() {
      return this.track.album || this.track.al || this.track?.simpleSong?.al;
    },
    albumName() {
      return this.album && this.album.name ? this.album.name : '';
    },
    subTitle() {
      let tn = undefined;
      if (
        this.track?.tns?.length > 0 &&
        this.track.name !== this.track.tns[0]
      ) {
        tn = this.track.tns[0];
      }

      //优先显示alia
      if (this.$store.state.settings.subTitleDefault) {
        return this.track?.alia?.length > 0 ? this.track.alia[0] : tn;
      } else {
        return tn === undefined ? this.track.alia[0] : tn;
      }
    },
    type() {
      return this.$parent.type;
    },
    isAlbum() {
      return this.type === 'album';
    },
    isSubTitle() {
      return (
        (this.track?.tns?.length > 0 &&
          this.track.name !== this.track.tns[0]) ||
        this.track.alia?.length > 0
      );
    },
    isPlaylist() {
      return this.type === 'playlist';
    },
    isLiked() {
      return this.$parent.liked.songs.includes(this.track?.id);
    },
    isPlaying() {
      return this.$store.state.player.currentTrack.id === this.track?.id;
    },
    trackClass() {
      let trackClass = [this.type];
      if (!this.playable && this.showUnavailableSongInGreyStyle)
        trackClass.push('disable');
      if (this.isPlaying && this.highlightPlayingTrack)
        trackClass.push('playing');
      if (this.focus) trackClass.push('focus');
      return trackClass;
    },
    isMenuOpened() {
      return this.$parent.rightClickedTrack.id === this.track.id ? true : false;
    },
    focus() {
      return (
        (this.hover && this.$parent.rightClickedTrack.id === 0) ||
        this.isMenuOpened
      );
    },
    showUnavailableSongInGreyStyle() {
      return process.env.IS_ELECTRON
        ? !this.$store.state.settings.enableUnblockNeteaseMusic
        : true;
    },
    showLikeButton() {
      return this.type !== 'tracklist' && this.type !== 'cloudDisk';
    },
    showOrderNumber() {
      return this.type === 'album';
    },
    showAlbumName() {
      return this.type !== 'album' && this.type !== 'tracklist';
    },
    showTrackTime() {
      return this.type !== 'tracklist';
    },
  },

  beforeDestroy() {
    this.clearLongPress();
  },

  methods: {
    goToAlbum() {
      if (this.track.al.id === 0) return;
      this.$router.push({ path: '/album/' + this.track.al.id });
    },
    playTrack() {
      this.$parent.playThisList(this.track.id);
    },
    likeThisSong() {
      this.$parent.likeATrack(this.track.id);
    },
    handleTouchStart(event) {
      if (!this.compactLayout) return;
      this.clearLongPress();
      this.longPressTriggered = false;
      this.pressStart = null;
      if (event.touches.length !== 1) return;
      const touch = event.touches[0];
      const target = event.target;
      // 链接、按钮与封面在长按时保留各自的原有行为
      if (target instanceof Element && target.closest('a, button, img')) {
        return;
      }
      this.pressStart = { x: touch.clientX, y: touch.clientY };
      this.longPressTimer = setTimeout(() => {
        this.longPressTimer = null;
        this.longPressTriggered = true;
        this.openContextMenu(touch.clientX, touch.clientY);
      }, LONG_PRESS_DELAY);
    },
    handleTouchMove(event) {
      if (this.longPressTimer === null || !this.pressStart) return;
      const touch = event.touches[0];
      if (!touch) return;
      if (
        Math.abs(touch.clientX - this.pressStart.x) > LONG_PRESS_MOVE ||
        Math.abs(touch.clientY - this.pressStart.y) > LONG_PRESS_MOVE
      ) {
        this.clearLongPress();
      }
    },
    handleTouchEnd(event) {
      const triggered = this.longPressTriggered;
      this.clearLongPress();
      this.longPressTriggered = false;
      this.pressStart = null;
      if (!triggered) return;
      // 菜单已经打开，取消浏览器在手指离开后补发的 click
      if (event.cancelable) event.preventDefault();
    },
    clearLongPress() {
      if (this.longPressTimer === null) return;
      clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    },
    // 复用父级的 contextmenu 处理流程，坐标取长按时的触点
    openContextMenu(clientX, clientY) {
      this.$el.dispatchEvent(
        new MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          clientX,
          clientY,
          button: 2,
        })
      );
    },
  },
};
</script>

<style lang="scss" scoped>
button {
  display: flex;
  justify-content: center;
  align-items: center;
  padding: 8px;
  background: transparent;
  border-radius: 25%;
  transition: transform 0.2s;
  .svg-icon {
    height: 16px;
    width: 16px;
    color: var(--color-primary);
  }
  &:hover {
    transform: scale(1.12);
  }
  &:active {
    transform: scale(0.96);
  }
}

.track {
  display: flex;
  align-items: center;
  min-width: 0;
  padding: clamp(6px, 0.5vw + 4px, 10px);
  border-radius: var(--radius-md);
  user-select: none;
  -webkit-touch-callout: none;
  // 去掉双击缩放等待，触摸单行可以立刻响应
  touch-action: manipulation;

  .no {
    display: flex;
    justify-content: center;
    align-items: center;
    border-radius: 8px;
    margin: 0 clamp(8px, 1.5vw, 20px) 0 clamp(4px, 0.8vw, 10px);
    width: 12px;
    color: var(--color-text);
    cursor: default;
    span {
      opacity: 0.58;
    }
  }

  .explicit-symbol {
    opacity: 0.28;
    color: var(--color-text);
    .svg-icon {
      margin-bottom: -3px;
    }
  }

  .explicit-symbol.before-artist {
    .svg-icon {
      margin-bottom: -3px;
    }
  }

  img {
    flex: 0 0 auto;
    border-radius: 8px;
    height: clamp(2.25rem, 1.75rem + 1.5vw, 2.875rem);
    width: clamp(2.25rem, 1.75rem + 1.5vw, 2.875rem);
    margin-right: clamp(10px, 1.5vw, 20px);
    border: 1px solid rgba(0, 0, 0, 0.04);
    cursor: pointer;
    object-fit: cover;
  }

  img.hover {
    filter: drop-shadow(100 200 0 black);
  }

  .title-and-artist {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    .container {
      display: flex;
      flex-direction: column;
      min-width: 0;
    }
    .title {
      font-size: clamp(0.9375rem, 0.9rem + 0.3vw, 1.125rem);
      font-weight: 600;
      color: var(--color-text);
      cursor: default;
      padding-right: clamp(6px, 1vw, 16px);
      display: -webkit-box;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 1;
      overflow: hidden;
      word-break: break-all;
      .featured {
        margin-right: 2px;
        font-weight: 500;
        font-size: 14px;
        opacity: 0.72;
      }
      .sub-title {
        color: #7a7a7a;
        opacity: 0.7;
        margin-left: 4px;
      }
    }
    .artist {
      margin-top: 2px;
      font-size: clamp(0.75rem, 0.72rem + 0.2vw, 0.8125rem);
      opacity: 0.68;
      color: var(--color-text);
      display: -webkit-box;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 1;
      overflow: hidden;
      a {
        span {
          margin-right: 3px;
          opacity: 0.8;
        }
        &:hover {
          text-decoration: underline;
          cursor: pointer;
        }
      }
    }
  }
  .album {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    font-size: var(--font-body);
    opacity: 0.88;
    color: var(--color-text);
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    overflow: hidden;
  }
  .time,
  .count {
    flex: 0 0 auto;
    font-size: var(--font-body);
    min-width: 2.75rem;
    cursor: default;
    display: flex;
    justify-content: flex-end;
    margin-right: clamp(4px, 0.8vw, 10px);
    font-variant-numeric: tabular-nums;
    opacity: 0.88;
    color: var(--color-text);
  }
  .count {
    font-weight: bold;
    font-size: clamp(1.125rem, 1rem + 0.6vw, 1.375rem);
    line-height: 1.2;
  }
}

.track.focus {
  transition: all 0.3s;
  background: var(--color-secondary-bg);
}

.track.disable {
  img {
    filter: grayscale(1) opacity(0.6);
  }
  .title,
  .artist,
  .album,
  .time,
  .no,
  .featured {
    opacity: 0.28 !important;
  }
  &:hover {
    background: none;
  }
}

.track.tracklist {
  img {
    height: clamp(2rem, 1.75rem + 0.8vw, 2.25rem);
    width: clamp(2rem, 1.75rem + 0.8vw, 2.25rem);
    border-radius: 6px;
    margin-right: clamp(8px, 1vw, 14px);
    cursor: pointer;
  }
  .title {
    font-size: clamp(0.875rem, 0.85rem + 0.2vw, 1rem);
  }
  .artist {
    font-size: clamp(0.6875rem, 0.65rem + 0.2vw, 0.75rem);
  }
}

.track.album {
  min-height: 2rem;
}

.actions {
  flex: 0 0 auto;
  min-width: 2.5rem;
  display: flex;
  justify-content: flex-end;
}

.track.playing {
  background: var(--color-primary-bg);
  color: var(--color-primary);
  .title,
  .album,
  .time,
  .title-and-artist .sub-title {
    color: var(--color-primary);
  }
  .title .featured,
  .artist,
  .explicit-symbol,
  .count {
    color: var(--color-primary);
    opacity: 0.88;
  }
  .no span {
    color: var(--color-primary);
    opacity: 0.78;
  }
}

// 专辑名默认独立成列；紧凑布局把它并入歌手行，格式为“歌手 - 专辑”
.artist-album {
  display: none;
}

html[data-layout='compact'] .artist-album {
  display: inline;
}

html[data-layout='compact'] .album {
  display: none;
}

// 紧凑布局保证每行的触摸目标不小于 44px
html[data-layout='compact'] .track {
  min-height: 2.75rem;
}
</style>
