<template>
  <transition name="slide-up">
    <div
      class="lyrics-page"
      :class="{
        'no-lyric': noLyric,
        'is-stacked': !lyricsSplit,
        'tablet-split': isTablet && lyricsSplit,
        'tablet-portrait': tabletPortrait,
        'wide-cover': !lyricsSplit && isLandscape,
        'pane-cover': mobilePane === 'cover',
        'pane-lyric': mobilePane === 'lyric',
        'hero-running': heroRunning,
        'hero-flying': heroFlying,
        'hero-settling': heroSettling,
      }"
      :data-pane="mobilePane"
      :data-theme="theme"
    >
      <div
        v-if="
          (settings.lyricsBackground === 'blur') |
            (settings.lyricsBackground === 'dynamic')
        "
        class="lyrics-background"
        :class="{
          'dynamic-background':
            settings.lyricsBackground === 'dynamic' &&
            !settings.lowResourceMode,
        }"
      >
        <FadeImage class="top-right" :src="bgImageUrl" />
        <FadeImage class="bottom-left" :src="bgImageUrl" />
      </div>
      <div v-if="showGradientBackground" class="gradient-background">
        <div
          class="gradient-layer"
          :class="{ 'is-visible': gradientLayer === 0 }"
          :style="{ background: layerBackgrounds[0] }"
        ></div>
        <div
          class="gradient-layer"
          :class="{ 'is-visible': gradientLayer === 1 }"
          :style="{ background: layerBackgrounds[1] }"
        ></div>
      </div>
      <!-- 隐藏暂停两张画布，暂停播放时仍允许显示新的封面。 -->
      <AmllBackgroundRender
        v-if="showAmllBackground"
        :album="bgImageUrl"
        :visible="active"
        :playing="player.playing"
        :has-lyric="!noLyric"
        :fps="Number(settings.amllBackgroundFPS) || 30"
        :render-scale="Number(settings.amllBackgroundRenderScale) || 0.5"
      />

      <!-- 两段式布局的封面面板，split 布局下与歌词面板并排常显 -->
      <div
        v-show="lyricsSplit || mobilePane === 'cover' || heroRunning"
        class="left-side"
        @mousedown="recordPress"
        @click="onCoverClick"
        @touchstart.passive="onCoverTouchStart"
        @touchmove.passive="onCoverTouchMove"
        @touchend.passive="onCoverTouchEnd"
      >
        <div>
          <div v-if="settings.showLyricsTime" class="date">
            {{ date }}
          </div>
          <div class="cover">
            <div
              ref="coverArt"
              class="cover-container"
              :class="{
                'mobile-cover': mobilePlayback,
                'cover-paused':
                  mobilePlayback && (hero ? hero.paused : !player.playing),
              }"
            >
              <div class="cover-image">
                <FadeImage :src="imageUrl" @load="onCoverLoad" />
              </div>
              <div class="shadow">
                <FadeImage :src="imageUrl" @load="onCoverLoad" />
              </div>
              <LoadingSpinner v-if="coverLoading && hasCoverImage" />
            </div>
          </div>
          <div class="controls">
            <div class="top-part">
              <div class="track-info">
                <div class="title" :title="currentTrack.name">
                  <router-link
                    v-if="hasList()"
                    :to="`${getListPath()}`"
                    @click.native="toggleLyrics"
                    >{{ currentTrack.name }}
                  </router-link>
                  <span v-else>
                    {{ currentTrack.name }}
                  </span>
                </div>
                <div class="subtitle">
                  <router-link
                    v-if="artist.id !== 0"
                    :to="`/artist/${artist.id}`"
                    @click.native="toggleLyrics"
                    >{{ artist.name }}
                  </router-link>
                  <span v-else>
                    {{ artist.name }}
                  </span>
                  <span v-if="album.id !== 0" class="album">
                    -
                    <router-link
                      :to="`/album/${album.id}`"
                      :title="album.name"
                      @click.native="toggleLyrics"
                      >{{ album.name }}
                    </router-link>
                  </span>
                </div>
              </div>
              <div v-if="tabletPortrait" class="tablet-meta">
                <button
                  class="tablet-favorite"
                  :class="{ active: player.isCurrentTrackLiked }"
                  :aria-pressed="player.isCurrentTrackLiked"
                  :aria-label="
                    $t(
                      player.isCurrentTrackLiked
                        ? 'player.unlike'
                        : 'player.like'
                    )
                  "
                  @click.stop="likeATrack(player.currentTrack.id)"
                >
                  <span
                    ><svg-icon
                      :icon-class="
                        player.isCurrentTrackLiked ? 'heart-solid' : 'heart'
                      "
                  /></span>
                </button>
                <button
                  class="tablet-more"
                  aria-haspopup="menu"
                  :aria-label="$t('artist.showMore')"
                  @click.stop="openMoreMenu"
                  ><span><svg-icon icon-class="tablet-more" /></span
                ></button>
              </div>
              <div v-else class="top-right">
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
                <div class="buttons">
                  <button-icon
                    :title="$t('player.like')"
                    @click.native="likeATrack(player.currentTrack.id)"
                  >
                    <svg-icon
                      :icon-class="
                        player.isCurrentTrackLiked ? 'heart-solid' : 'heart'
                      "
                    />
                  </button-icon>
                  <button-icon
                    :title="$t('contextMenu.addToPlaylist')"
                    @click.native="addToPlaylist"
                  >
                    <svg-icon icon-class="plus" />
                  </button-icon>
                  <!-- <button-icon @click.native="openMenu" title="Menu"
                    ><svg-icon icon-class="more"
                  /></button-icon> -->
                </div>
              </div>
            </div>
            <div class="progress-bar">
              <span class="progress-time elapsed">{{
                formatTrackTime(player.progress) || '0:00'
              }}</span>
              <div
                class="slider"
                :class="{ 'has-progress': player.progress > 0 }"
              >
                <vue-slider
                  v-model="player.progress"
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
              <span class="progress-time remaining"
                >-{{
                  formatTrackTime(
                    Math.max(0, player.currentTrackDuration - player.progress)
                  )
                }}</span
              >
            </div>
            <div
              v-if="mobilePlayback"
              class="media-controls"
              :class="tabletPortrait ? 'tablet-actions' : 'mobile-actions'"
            >
              <button
                class="primary-action media-previous-button"
                :aria-label="
                  $t(player.isPersonalFM ? 'player.dislike' : 'player.previous')
                "
                @click.stop="
                  player.isPersonalFM ? moveToFMTrash() : playPrevTrack($event)
                "
              >
                <svg-icon
                  :icon-class="
                    player.isPersonalFM
                      ? 'thumbs-down'
                      : tabletPortrait
                      ? 'tablet-previous'
                      : 'previous'
                  "
                />
              </button>
              <button
                id="play"
                class="primary-action"
                :aria-label="
                  $t(player.playing ? 'player.pause' : 'player.play')
                "
                :title="$t(player.playing ? 'player.pause' : 'player.play')"
                @click.stop="playOrPause"
              >
                <svg-icon
                  :icon-class="
                    (tabletPortrait ? 'tablet-' : '') +
                    (player.playing ? 'pause' : 'play')
                  "
                />
              </button>
              <button
                class="primary-action media-next-button"
                :aria-label="$t('player.next')"
                @click.stop="playNextTrack"
                ><svg-icon
                  :icon-class="tabletPortrait ? 'tablet-next' : 'next'"
              /></button>
              <button
                class="secondary-action tablet-lyrics"
                :disabled="lyricsSplit && noLyric"
                :aria-label="
                  $t(lyricsSplit ? 'player.currentLine' : 'settings.lyric')
                "
                @click.stop="openMobileLyric"
                ><svg-icon icon-class="tablet-lyrics"
              /></button>
              <button
                class="secondary-action tablet-mode playback-mode"
                :disabled="player.isPersonalFM"
                :class="{ active: playbackModeIndex !== 0 }"
                :aria-label="playbackModeHint"
                :title="playbackModeLabel"
                @click.stop="cyclePlaybackMode"
              >
                <svg-icon :icon-class="playbackModeIcon" />
                <span
                  v-if="!player.isPersonalFM"
                  :key="playbackModeIndex"
                  class="mode-caption"
                  aria-hidden="true"
                  >{{ playbackModeLabel }}</span
                >
              </button>
              <button
                class="secondary-action media-queue-button"
                :disabled="player.isPersonalFM"
                :aria-label="$t('player.nextUp')"
                :title="$t('player.nextUp')"
                @click.stop="goToNextTracksPage"
                ><svg-icon
                  :icon-class="tabletPortrait ? 'tablet-queue' : 'list'"
              /></button>
            </div>
            <div v-else class="media-controls">
              <div class="media-side-left">
                <button-icon
                  v-show="!player.isPersonalFM"
                  :title="
                    player.repeatMode === 'one'
                      ? $t('player.repeatTrack')
                      : $t('player.repeat')
                  "
                  :class="{ active: player.repeatMode !== 'off' }"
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
              </div>
              <div class="middle">
                <button-icon
                  v-show="!player.isPersonalFM"
                  class="media-previous-button"
                  :title="$t('player.previous')"
                  @click.native="playPrevTrack"
                >
                  <svg-icon icon-class="previous" />
                </button-icon>
                <button-icon
                  v-show="player.isPersonalFM"
                  class="media-previous-button"
                  title="不喜欢"
                  @click.native="moveToFMTrash"
                >
                  <svg-icon icon-class="thumbs-down" />
                </button-icon>
                <button-icon
                  id="play"
                  :title="$t(player.playing ? 'player.pause' : 'player.play')"
                  @click.native="playOrPause"
                >
                  <svg-icon :icon-class="player.playing ? 'pause' : 'play'" />
                </button-icon>
                <button-icon
                  class="media-next-button"
                  :title="$t('player.next')"
                  @click.native="playNextTrack"
                >
                  <svg-icon icon-class="next" />
                </button-icon>
                <button-icon
                  class="media-queue-button"
                  :title="$t('player.nextUp')"
                  :class="{
                    active: $route.name === 'next',
                    disabled: player.isPersonalFM,
                  }"
                  @click.native="goToNextTracksPage"
                >
                  <svg-icon icon-class="list" />
                </button-icon>
              </div>
              <div class="media-side-right">
                <button-icon
                  v-show="!player.isPersonalFM"
                  :title="$t('player.shuffle')"
                  :class="{ active: player.shuffle }"
                  @click.native="switchShuffle"
                >
                  <svg-icon icon-class="shuffle" />
                </button-icon>
                <button-icon
                  v-show="
                    isShowLyricTypeSwitch &&
                    $store.state.settings.showLyricsTranslation &&
                    lyricType === 'translation'
                  "
                  :title="$t('player.translationLyric')"
                  @click.native="switchLyricType"
                >
                  <span class="lyric-switch-icon">译</span>
                </button-icon>
                <button-icon
                  v-show="
                    isShowLyricTypeSwitch &&
                    $store.state.settings.showLyricsTranslation &&
                    lyricType === 'romaPronunciation'
                  "
                  :title="$t('player.PronunciationLyric')"
                  @click.native="switchLyricType"
                >
                  <span class="lyric-switch-icon">音</span>
                </button-icon>
              </div>
            </div>
          </div>
        </div>
      </div>
      <!-- 两段式布局的歌词面板，只显示当前面板但保留 AMLL 实例（v-show） -->
      <div
        v-show="lyricsSplit || mobilePane === 'lyric' || heroRunning"
        class="right-side"
        :class="{ 'has-controls': controlsVisible }"
      >
        <div
          class="lyric-topbar"
          @click="resetControlsAutoHide"
          @touchstart.passive="resetControlsAutoHide"
        >
          <button
            class="lyric-topbar-back"
            title="返回"
            @click.stop="closeLyricsPage"
          >
            <svg-icon icon-class="arrow-left" />
          </button>
          <div
            v-if="hasCoverImage"
            ref="topbarCover"
            class="lyric-topbar-cover"
            @click.stop="returnToCover"
          >
            <img :src="imageUrl" alt="" />
          </div>
          <div class="lyric-topbar-info" @click.stop="returnToCover">
            <div class="lyric-topbar-title">{{ currentTrack.name }}</div>
            <div class="lyric-topbar-artist">{{ artist.name }}</div>
          </div>
          <button
            class="lyric-topbar-action"
            :title="
              player.isCurrentTrackLiked
                ? $t('player.unlike')
                : $t('player.like')
            "
            @click.stop="likeATrack(player.currentTrack.id)"
          >
            <svg-icon
              :icon-class="player.isCurrentTrackLiked ? 'heart-solid' : 'heart'"
            />
          </button>
          <button
            class="lyric-topbar-action"
            title="更多"
            @click.stop="openMoreMenu"
          >
            <svg-icon icon-class="more" />
          </button>
        </div>
        <!-- 触摸拖动交给 AMLL 滚动，这里只用 passive 监听判断点击与拖动 -->
        <div
          class="lyrics-body"
          @mousedown="recordPress"
          @touchstart.passive="onLyricTouchStart"
          @touchmove.capture.passive="onLyricTouchMove"
          @touchend.passive="onLyricTouchEnd"
          @click.capture="onLyricClickCapture"
        >
          <transition name="slide-fade">
            <div v-show="!noLyric" class="lyrics-container">
              <!-- 隐藏期间保留实例，靠 disabled 停掉帧循环，恢复时由组件做轻量重同步 -->
              <!-- 关闭歌词页或切到封面面板都会把容器设成 display:none，AMLL 因此把歌词行
                   高度写成 0 并取消观察，所以要让它知道这次停用来自面板隐藏，恢复时重建 -->
              <AmllLyricPlayer
                v-if="!noLyric && (lyricPlayerActive || suspendedLines)"
                ref="amllLyricPlayer"
                :lines="lyricPlayerActive ? lyricToShow : suspendedLines"
                :time-source="getPlaybackTime"
                :playing="player.playing"
                :disabled="!lyricPlayerActive || noLyric"
                :page-closed="pageClosed"
                :fps="amllFps"
                :font-size="lyricFontSizePx"
                :align-position="amllAlignPosition"
                :enable-spring="amllEnableSpring"
                :enable-blur="amllEnableBlur"
                :enable-scale="amllEnableScale"
                :hide-passed-lines="settings.amllHidePassedLines"
                @line-click="onLyricLineClick"
                @line-dblclick="onLyricLineDblClick"
                @line-contextmenu="onLyricLineContextMenu"
              />
              <ContextMenu v-if="!noLyric" ref="lyricMenu">
                <div class="item" @click="copyLyric(false)">{{
                  $t('contextMenu.copyLyric')
                }}</div>
                <div
                  v-if="
                    rightClickLyric &&
                    rightClickLyric.hasTranslation &&
                    $store.state.settings.showLyricsTranslation
                  "
                  class="item"
                  @click="copyLyric(true)"
                  >{{ $t('contextMenu.copyLyricWithTranslation') }}</div
                >
              </ContextMenu>
            </div>
          </transition>
        </div>
        <!-- 歌词态底部控制栏：与封面面板共用播放器状态和同一套播放方法 -->
        <div
          class="lyric-controls"
          :class="{ 'is-visible': controlsVisible }"
          @click="resetControlsAutoHide"
          @touchstart.passive="resetControlsAutoHide"
        >
          <div class="lyric-progress">
            <span>{{ formatTrackTime(player.progress) || '0:00' }}</span>
            <div
              class="slider"
              :class="{ 'has-progress': player.progress > 0 }"
            >
              <vue-slider
                v-model="player.progress"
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
            <span>{{ formatTrackTime(player.currentTrackDuration) }}</span>
          </div>
          <div class="lyric-controls-buttons">
            <button-icon
              v-if="mobilePlayback"
              class="lyric-controls-mode playback-mode"
              :disabled="player.isPersonalFM"
              :class="{ active: playbackModeIndex !== 0 }"
              :aria-label="playbackModeHint"
              :title="playbackModeLabel"
              @click.native.stop="cyclePlaybackMode"
            >
              <svg-icon :icon-class="playbackModeIcon" />
            </button-icon>
            <button-icon
              v-else
              v-show="!player.isPersonalFM"
              class="lyric-controls-repeat"
              :title="
                player.repeatMode === 'one'
                  ? $t('player.repeatTrack')
                  : $t('player.repeat')
              "
              :class="{ active: player.repeatMode !== 'off' }"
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
              v-show="!player.isPersonalFM"
              :title="$t('player.previous')"
              @click.native="playPrevTrack"
            >
              <svg-icon icon-class="previous" />
            </button-icon>
            <button-icon
              v-show="player.isPersonalFM"
              title="不喜欢"
              @click.native="moveToFMTrash"
            >
              <svg-icon icon-class="thumbs-down" />
            </button-icon>
            <button-icon
              id="lyric-play"
              :title="$t(player.playing ? 'player.pause' : 'player.play')"
              @click.native="onLyricPlayButton"
            >
              <svg-icon :icon-class="player.playing ? 'pause' : 'play'" />
            </button-icon>
            <button-icon
              :title="$t('player.next')"
              @click.native="playNextTrack"
            >
              <svg-icon icon-class="next" />
            </button-icon>
            <button-icon
              v-if="mobilePlayback"
              class="lyric-controls-queue"
              :disabled="player.isPersonalFM"
              :title="$t('player.nextUp')"
              :aria-label="$t('player.nextUp')"
              @click.native.stop="goToNextTracksPage"
            >
              <svg-icon icon-class="list" />
            </button-icon>
            <button-icon
              v-else
              v-show="!player.isPersonalFM"
              class="lyric-controls-shuffle"
              :title="$t('player.shuffle')"
              :class="{ active: player.shuffle }"
              @click.native="switchShuffle"
            >
              <svg-icon icon-class="shuffle" />
            </button-icon>
          </div>
        </div>
      </div>
      <!-- 封面在缩略图与大封面之间移动的 Hero 动画层 -->
      <div
        v-if="hasCoverImage && !lyricsSplit"
        v-show="heroRunning"
        ref="heroLayer"
        class="lyrics-hero"
        :style="hero && hero.style"
        @transitionend="onHeroTransitionEnd"
      >
        <img ref="heroImage" :src="imageUrl" alt="" />
      </div>
      <!-- 关闭歌词页的返回按钮：封面态与分栏布局下显示，歌词态由顶部信息条返回封面 -->
      <div
        v-show="lyricsSplit || mobilePane === 'cover' || heroRunning"
        class="close-button back-button"
        @click="toggleLyrics"
      >
        <button aria-label="关闭歌词">
          <svg-icon icon-class="arrow-down" />
        </button>
      </div>
      <!-- 桌面分栏提供全屏切换，触屏使用返回与更多菜单。 -->
      <div
        v-show="lyricsSplit && !isTablet"
        class="close-button fullscreen-button"
        style="left: 24px"
        @click="fullscreen"
      >
        <button>
          <svg-icon v-if="isFullscreen" icon-class="fullscreen-exit" />
          <svg-icon v-else icon-class="fullscreen" />
        </button>
      </div>
      <!-- 封面面板右上角的更多入口，触摸设备上承担喜欢与收藏操作 -->
      <div
        v-show="
          !tabletPortrait &&
          ((isTablet && lyricsSplit) ||
            (!lyricsSplit && (mobilePane === 'cover' || heroRunning)))
        "
        class="more-button"
        @click.stop="openMoreMenu"
      >
        <button aria-label="更多">
          <svg-icon icon-class="more" />
        </button>
      </div>
      <button
        v-if="
          !tabletPortrait &&
          ((isTablet && lyricsSplit) ||
            (!lyricsSplit && mobilePane === 'cover')) &&
          isShowLyricTypeSwitch &&
          settings.showLyricsTranslation
        "
        class="language-button"
        :title="
          $t(
            lyricType === 'translation'
              ? 'player.translationLyric'
              : 'player.PronunciationLyric'
          )
        "
        @click.stop="switchLyricType"
        >{{ lyricType === 'translation' ? '译' : '音' }}</button
      >
      <!-- 零尺寸锚点：ContextMenu 的根节点铺满父级，不能让它参与歌词页的布局 -->
      <div class="more-menu-anchor">
        <ContextMenu ref="moreMenu">
          <div
            v-if="
              tabletPortrait &&
              isShowLyricTypeSwitch &&
              settings.showLyricsTranslation
            "
            class="item"
            @click="switchLyricType"
            >{{
              $t(
                lyricType === 'translation'
                  ? 'player.PronunciationLyric'
                  : 'player.translationLyric'
              )
            }}</div
          >
          <div v-if="canDownloadTrack" class="item" @click="downloadCurrent">
            {{ $t('contextMenu.downloadTrack') }}
          </div>
          <div class="item" @click="likeATrack(player.currentTrack.id)">
            {{
              player.isCurrentTrackLiked
                ? $t('player.unlike')
                : $t('player.like')
            }}
          </div>
          <div class="item" @click="addToPlaylist">
            {{ $t('contextMenu.addToPlaylist') }}
          </div>
        </ContextMenu>
      </div>
    </div>
  </transition>
</template>

<script>
// The lyrics page of Apple Music is so gorgeous, so I copy the design.
// Some of the codes are from https://github.com/sl1673495/vue-netease-music

import { mapState, mapMutations, mapActions } from 'vuex';
import VueSlider from 'vue-slider-component';
import AmllBackgroundRender from '@/components/AmllBackgroundRender.vue';
import AmllLyricPlayer from '@/components/AmllLyricPlayer.vue';
import ContextMenu from '@/components/ContextMenu.vue';
import FadeImage from '@/components/FadeImage.vue';
import LoadingSpinner from '@/components/LoadingSpinner.vue';
import { formatTrackTime } from '@/utils/common';
import { enqueue } from '@/utils/downloadManager';
import { supportsDownloads } from '@/utils/downloadPlatform';
import { getLyric, getCloudLyric } from '@/api/track';
import { copyLyric } from '@/utils/lyrics';
import {
  parseNeteaseLyric,
  filterNeteaseLyric,
  collapseWordLevelLines,
  getLyricLineContent,
} from '@/utils/amllLyrics';
import ButtonIcon from '@/components/ButtonIcon.vue';
import * as Vibrant from 'node-vibrant/dist/vibrant.worker.min.js';
import Color from 'color';
import { tabletCoverGradient } from '@/utils/tabletCover';
import { isAccountLoggedIn } from '@/utils/auth';
import { hasListSource, getListSourcePath } from '@/utils/playList';
import locale from '@/locale';
import viewport from '@/mixins/viewport';
import { animateTrackSkip } from '@/utils/trackSkipMotion';

// 渐变背景两层之间的过渡时长，与 .gradient-layer 的 opacity transition 保持一致
const GRADIENT_FADE_DURATION = 500;
// 判定点击允许的最大位移，单位像素；超过就按拖动处理
const TAP_MAX_DISTANCE = 10;
// 触摸点击允许的最长持续时间，单位毫秒
const TAP_MAX_DURATION = 300;
// 封面下滑关闭的位移阈值，单位像素
const COVER_SWIPE_CLOSE_DISTANCE = 80;
// 两段式布局里歌词字号相对用户设置的放大系数
const PORTRAIT_FONT_SCALE = 1.25;
// 歌词态控制栏无触摸/点击时自动隐藏的时长，单位毫秒
const CONTROLS_AUTO_HIDE_DELAY = 5000;
// 歌词区域纵向拖动触发控制栏显隐的阈值，单位像素
const LYRIC_GESTURE_THRESHOLD = 24;
// 封面/歌词切换的 Hero 动画时长，单位毫秒
const HERO_DURATION = 420;
// Hero 动画的缓动曲线：起步快、末端平滑减速，不带过冲回弹
const HERO_EASING = 'cubic-bezier(0.32, 0.72, 0, 1)';
// 大封面与顶部缩略图的圆角，单位像素
const HERO_COVER_RADIUS = 12;
const HERO_THUMBNAIL_RADIUS = 8;

// 移动端用一个按钮切换互斥模式，桌面端仍然独立设置循环和随机。
const PLAYBACK_MODES = [
  { label: 'inOrder', icon: 'play-in-order', repeat: 'off', shuffle: false },
  { label: 'repeat', icon: 'repeat', repeat: 'on', shuffle: false },
  { label: 'repeatTrack', icon: 'repeat-1', repeat: 'one', shuffle: false },
  { label: 'shuffle', icon: 'shuffle', repeat: 'off', shuffle: true },
];

const electron =
  process.env.IS_ELECTRON === true ? window.require('electron') : null;
const ipcRenderer = electron?.ipcRenderer || null;
const useTouchBar = ipcRenderer && process.platform === 'darwin';

export default {
  name: 'Lyrics',
  components: {
    VueSlider,
    ButtonIcon,
    ContextMenu,
    FadeImage,
    LoadingSpinner,
    AmllLyricPlayer,
    AmllBackgroundRender,
  },
  mixins: [viewport],
  props: {
    // 隐藏时保留现有实例和数据，暂停渲染。
    active: {
      type: Boolean,
      default: true,
    },
  },
  data() {
    return {
      // AMLL 的歌词行，时间单位为毫秒
      lyric: [],
      hasTranslation: false,
      hasRomanization: false,
      lyricType: 'translation', // or 'romaPronunciation'
      // 两层渐变各自的取值，以及当前可见的那一层；新配色写进另一层再切换
      layerBackgrounds: ['', ''],
      gradientLayer: 0,
      // 本轮渐变两层过渡的结束时刻，早于它到达的新配色要排队等待
      gradientFadeEndTime: 0,
      // 两层之间靠透明度过渡，需要等一次重绘，过渡结束前先撤掉上一次的定时器
      gradientSwapTimer: null,
      // 封面大图是否尚未就绪，用于在封面区域显示加载动画
      coverLoading: false,
      // 隐藏期间保留上一张封面，恢复后再让图层加载当前曲目。
      displayCover: '',
      date: this.formatTime(new Date()),
      isFullscreen: !!document.fullscreenElement,
      rightClickLyric: null,
      // 单调递增的请求序号，用于丢弃过期响应。
      lyricRequestToken: 0,
      // 两段式布局下当前显示的面板，split 布局忽略该状态
      mobilePane: 'cover',
      // 歌词态控制栏是否可见，进入歌词态时重置为 false
      controlsVisible: false,
      // 封面/歌词切换时的 Hero 动画状态
      hero: null,
      heroRunning: false,
      // 飞行段是否已经开始，控制两侧内容的交叉淡入淡出
      heroFlying: false,
      // Hero 落位后的交接窗口，期间禁止 left-side 的高度过渡
      heroSettling: false,
    };
  },
  computed: {
    ...mapState(['player', 'settings', 'showLyrics']),
    tabletPortrait() {
      return this.isTablet && !this.isLandscape && !this.lyricsSplit;
    },
    mobilePlayback() {
      return this.isPhone || this.isTablet;
    },
    playbackModeIndex() {
      // 读取播放器的实际状态，旋转、重新进入和恢复上次播放时无需另存选项。
      if (this.player.shuffle) return 3;
      if (this.player.repeatMode === 'one') return 2;
      return this.player.repeatMode === 'on' ? 1 : 0;
    },
    playbackModeIcon() {
      return PLAYBACK_MODES[this.playbackModeIndex].icon;
    },
    playbackModeLabel() {
      return this.$t('player.' + PLAYBACK_MODES[this.playbackModeIndex].label);
    },
    nextPlaybackMode() {
      return PLAYBACK_MODES[
        (this.playbackModeIndex + 1) % PLAYBACK_MODES.length
      ];
    },
    playbackModeHint() {
      return this.$t('player.cycleMode', {
        current: this.playbackModeLabel,
        next: this.$t('player.' + this.nextPlaybackMode.label),
      });
    },
    canDownloadTrack() {
      return (
        supportsDownloads &&
        !!this.currentTrack?.id &&
        !this.currentTrack.localFile &&
        !this.currentTrack.privilege?.cs
      );
    },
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
    imageUrl() {
      return this.displayCover ? this.displayCover + '?param=1024y1024' : '';
    },
    /** 当前曲目是否有封面图，没有封面时不必显示加载动画 */
    hasCoverImage() {
      return Boolean(this.displayCover);
    },
    bgImageUrl() {
      return this.displayCover ? this.displayCover + '?param=512y512' : '';
    },
    /**
     * 当前应当显示的渐变背景。
     *
     * 新配色尚未算出时仍然是上一组，切歌瞬间不会闪回没有背景的状态。
     */
    currentBackground() {
      return this.layerBackgrounds[this.gradientLayer];
    },
    isShowLyricTypeSwitch() {
      return this.hasRomanization && this.hasTranslation;
    },
    /**
     * 交给 AMLL 播放的歌词行。
     *
     * AMLL 的歌词行同时带有翻译与音译字段，这里按页面上选择的类型只保留其中一种。
     * AMLL 要求歌词行传入后不得再修改，因此每次都生成新的对象。
     * 关闭逐字歌词时先把每一行折叠成整句，播放器按非动态歌词整行渲染。
     */
    lyricToShow() {
      const showTranslation =
        this.lyricType === 'translation' && this.settings.showLyricsTranslation;
      const showRomanization = this.lyricType === 'romaPronunciation';
      const lines = this.settings.amllEnableWordLevel
        ? this.lyric
        : collapseWordLevelLines(this.lyric);
      return lines.map(line => ({
        ...line,
        translatedLyric: showTranslation ? line.translatedLyric : '',
        romanLyric: showRomanization ? line.romanLyric : '',
      }));
    },
    noLyric() {
      return this.lyric.length === 0;
    },
    artist() {
      return this.currentTrack?.ar
        ? this.currentTrack.ar[0]
        : { id: 0, name: 'unknown' };
    },
    album() {
      return this.currentTrack?.al || { id: 0, name: 'unknown' };
    },
    theme() {
      // 渐变背景与 AMLL 动态背景都是深色底，歌词页需要跟随使用深色主题
      return this.settings.lyricsBackground === true ||
        this.settings.lyricsBackground === 'amll'
        ? 'dark'
        : 'auto';
    },
    /** 歌词面板是否处于显示状态，split 布局下两侧始终同时显示 */
    lyricPanelVisible() {
      return this.lyricsSplit || this.mobilePane === 'lyric';
    },
    lyricPlayerActive() {
      return this.active && this.lyricPanelVisible;
    },
    /** 歌词页或歌词面板被隐藏时，AMLL 需要暂停，恢复时据此整体重建行高 */
    pageClosed() {
      return !this.showLyrics || !this.lyricPanelVisible;
    },
    /** 高画质高帧率开关，开启时覆盖节能设置强制最高画质 */
    highQualityMode() {
      return Boolean(this.settings.highQualityMode);
    },
    /**
     * 交给 AMLL 的歌词字号。
     *
     * split 布局沿用用户设置；两段式布局把用户设置乘以竖屏系数，
     * 再用 1.75rem 与 4.5rem 收住范围，避免小字号看不清、大字号溢出屏幕。
     */
    lyricFontSizePx() {
      const base = Number(this.settings.lyricFontSize) || 28;
      if (this.lyricsSplit) return base;
      const rem = this.rootFontSize || 16;
      return Math.round(
        Math.min(Math.max(base * PORTRAIT_FONT_SCALE, 1.75 * rem), 4.5 * rem)
      );
    },
    amllFps() {
      // 高画质开关强制 60 帧；其余情况只有节能模式降到 30 帧
      if (this.highQualityMode) return 60;
      return this.settings.lowResourceMode ? 30 : 60;
    },
    amllAlignPosition() {
      // 触摸设备的视线重心更低，目标行放在屏幕中部偏上
      if (this.coarsePointer) return 0.42;
      return Number(this.settings.amllAlignPosition) || 0.5;
    },
    amllEnableBlur() {
      // 高画质开关强制开启；否则跟随用户设置，节能模式下关闭
      if (this.highQualityMode) return true;
      return (
        Boolean(this.settings.amllEnableBlur) && !this.settings.lowResourceMode
      );
    },
    amllEnableScale() {
      if (this.highQualityMode) return true;
      return Boolean(this.settings.amllEnableScale);
    },
    amllEnableSpring() {
      if (this.highQualityMode) return true;
      return Boolean(this.settings.amllEnableSpring);
    },
    /** 用户要求减少动态效果时，面板切换直接完成，不播放跨面板飞行 */
    prefersReducedMotion() {
      return (
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches
      );
    },
    /** 触摸设备用取色渐变顶替持续占用 GPU 的 AMLL 动态背景 */
    showAmllBackground() {
      return (
        this.settings.lyricsBackground === 'amll' &&
        !this.settings.lowResourceMode &&
        !this.coarsePointer
      );
    },
    showGradientBackground() {
      return (
        this.settings.lyricsBackground === true ||
        (this.coarsePointer && this.settings.lyricsBackground === 'amll')
      );
    },
  },
  watch: {
    currentTrack(track, previous) {
      if (track.id !== previous?.id) {
        // 隐藏期间切歌只失效旧结果，恢复可见时再请求新歌。
        this.lyricRequestToken += 1;
        this.lyricTrackID = null;
        this.lyricLoaded = false;
        this.lyricLoading = false;
        this.setLyric([]);
      }
      if (this.active) {
        this.getLyric();
        this.syncCover();
      }
    },
    active(active) {
      this.initDate();
      if (!active && this.heroRunning) this.cancelHero();
      // 隐藏时固定已挂载的歌词投影。新结果只保存在数据层，恢复后再创建播放器。
      this.suspendedLines =
        active && this.lyricPanelVisible !== false
          ? null
          : this.$refs.amllLyricPlayer?.lines || null;
      if (!active) return;
      this.getLyric();
      this.syncCover();
    },
    'player.playing'() {
      this.syncTouchBar();
    },
    'settings.showLyricsTime'() {
      this.initDate();
    },
    'settings.lyricsBackground'() {
      // 背景方案变化后需要重新判断是否生成渐变，不能复用上一轮的缓存
      this.coverImage = null;
      this.getCoverColor();
    },
    coarsePointer() {
      // 指针类型变化会改变背景方案，触摸设备需要重新计算渐变色
      this.coverImage = null;
      this.getCoverColor();
    },
    tabletPortrait() {
      this.applyCoverGradient();
    },
    lyricPanelVisible(visible) {
      if (!this.active) return;
      this.suspendedLines = visible
        ? null
        : this.$refs.amllLyricPlayer?.lines || null;
    },
    lyricsSplit(split) {
      this.cancelHero();
      this.stopHeroSettling();
      this.hideLyricControls();
      if (this.active && (split || this.mobilePane === 'lyric'))
        this.$nextTick(() => this.$refs.amllLyricPlayer?.requestSeek());
    },
    isLandscape() {
      this.cancelHero();
      this.stopHeroSettling();
    },
    mobilePane(pane) {
      // 进入歌词态从隐藏控制栏开始；回到封面也要收起，避免下次进入残留
      this.hideLyricControls();
      if (pane === 'lyric') {
        // 面板显示后直接把 AMLL 定位到当前播放行，避免从顶部滚动到当前行。
        // 这次重排会占用主线程，Hero 动画等它结束后再起步，避免飞行途中掉帧
        this.lyricAlignPromise = this.alignLyricPlayerToCurrentLine();
      }
    },
    showLyrics(show) {
      if (show) {
        this.cancelHero();
        this.$store.commit('enableScrolling', false);
        // 保留上次关闭时的面板；直接从歌词面板打开时重新对齐并抑制入场动画
        if (!this.lyricsSplit && this.mobilePane === 'lyric') {
          this.lyricAlignPromise = this.alignLyricPlayerToCurrentLine();
        }
      } else {
        this.cancelHero();
        this.hideLyricControls();
        this.$store.commit('enableScrolling', true);
        // Fullscreen is requested on documentElement, so it makes the whole
        // window fullscreen. Since the only way to leave fullscreen from the
        // UI lives on this page, closing it would leave the window stuck in
        // fullscreen with no way out (minimize/restore stays fullscreen).
        this.exitFullscreen();
      }
    },
  },
  created() {
    this.suspendedLines = null;
    this.lyricTrackID = null;
    this.lyricLoaded = false;
    this.lyricLoading = false;
    this.coverImage = null;
    this.coverRequestToken = 0;
    // 点击与拖动的判定状态，逐次覆盖，不需要响应式
    this.pressPoint = null;
    // 封面下滑关闭手势的起点与当前点
    this.coverTouchStart = null;
    this.coverTouchCurrent = null;
    // 本次触摸是否从进度条、按钮等控件上开始
    this.coverTouchOnControl = false;
    // 上一次触摸点击结束的时刻，用来忽略浏览器随后合成的 click
    this.lastLyricTouchEnd = 0;
    // 控制栏自动隐藏定时器与纵向拖动手势状态，逐次读写不放进 data
    this.controlsHideTimer = 0;
    this.heroTimer = 0;
    // Hero 落位后恢复 left-side 过渡的定时器
    this.heroSettleTimer = 0;
    // 歌词面板重排的 Promise，Hero 动画等它结束再起步
    this.lyricAlignPromise = null;
    // 入场稳定后恢复弹簧设置的定时器
    this.lyricSpringRestoreTimer = 0;
    this.lyricGestureStartY = null;
    this.lyricGestureDirection = 0;
    this.touchBarLyricsTimer = null;
    this.touchBarLyricIndex = -1;
    this.touchBarText = '';
    if (useTouchBar)
      window.addEventListener('ypm-lyric-seek', this.updateTouchBar);
    this.getLyric();
    this.syncCover();
    this.initDate();
    document.addEventListener('keydown', this.handleFullscreenKey);
    document.addEventListener('fullscreenchange', this.handleFullscreenChange);
  },
  beforeDestroy: function () {
    if (this.timer) {
      clearInterval(this.timer);
    }
    this.stopTouchBarLyrics();
    this.clearControlsHideTimer();
    this.cancelHero();
    if (this.lyricSpringRestoreTimer) {
      clearTimeout(this.lyricSpringRestoreTimer);
      this.lyricSpringRestoreTimer = 0;
    }
    if (this.heroSettleTimer) {
      clearTimeout(this.heroSettleTimer);
      this.heroSettleTimer = 0;
    }
    if (useTouchBar)
      window.removeEventListener('ypm-lyric-seek', this.updateTouchBar);
    if (this.gradientSwapTimer) {
      clearTimeout(this.gradientSwapTimer);
      this.gradientSwapTimer = null;
    }
    // 组件销毁后到达的歌词结果没有可以提交的对象
    this.lyricRequestToken += 1;
    this.coverRequestToken += 1;
    document.removeEventListener('keydown', this.handleFullscreenKey);
    document.removeEventListener(
      'fullscreenchange',
      this.handleFullscreenChange
    );
    this.exitFullscreen();
  },
  methods: {
    ...mapMutations(['toggleLyrics', 'updateModal']),
    ...mapActions(['likeATrack']),
    initDate() {
      clearInterval(this.timer);
      this.timer = null;
      if (!this.active || !this.settings.showLyricsTime) return;
      this.date = this.formatTime(new Date());
      this.timer = setInterval(() => {
        this.date = this.formatTime(new Date());
      }, 1000);
    },
    handleFullscreenKey(e) {
      if (!this.active || e.key !== 'F11') return;
      e.preventDefault();
      this.fullscreen();
    },
    /** 显示歌词态控制栏，并开始 5 秒无操作自动隐藏计时 */
    showLyricControls() {
      this.controlsVisible = true;
      this.scheduleControlsHide();
    },
    /** 收起歌词态控制栏并清掉自动隐藏计时 */
    hideLyricControls() {
      this.controlsVisible = false;
      this.clearControlsHideTimer();
    },
    /** 有触摸或点击时重新开始自动隐藏计时 */
    resetControlsAutoHide() {
      if (!this.controlsVisible) return;
      this.scheduleControlsHide();
    },
    scheduleControlsHide() {
      this.clearControlsHideTimer();
      if (!this.controlsVisible) return;
      this.controlsHideTimer = window.setTimeout(() => {
        this.controlsHideTimer = 0;
        this.controlsVisible = false;
      }, CONTROLS_AUTO_HIDE_DELAY);
    },
    clearControlsHideTimer() {
      if (!this.controlsHideTimer) return;
      clearTimeout(this.controlsHideTimer);
      this.controlsHideTimer = 0;
    },
    /** 顶部信息条的返回按钮：直接回到封面面板 */
    returnToCover() {
      this.hideLyricControls();
      this.switchPane('cover');
    },
    /**
     * 顶部信息条的返回按钮：关闭歌词页，回到进入歌词页之前的页面。
     * 与 Android 返回键走同一个 mutation，封面缩略图与标题仍然只回封面面板。
     */
    closeLyricsPage() {
      this.toggleLyrics();
    },
    /** 底部播放按钮点击后重置自动隐藏计时 */
    onLyricPlayButton() {
      this.playOrPause();
      this.resetControlsAutoHide();
    },
    /**
     * 进入歌词态时把 AMLL 直接定位到当前播放行，避免入场滚动动画。
     * 返回的 Promise 在重排结束、可以安全开始 Hero 动画时兑现。
     *
     * 入场时保持弹簧关闭并延长行位移过渡的抑制窗口，让第一帧就是稳定排版；
     * 等 Hero 结束、歌词已经稳定后再恢复用户的弹簧设置。
     */
    alignLyricPlayerToCurrentLine() {
      return new Promise(resolve => {
        this.$nextTick(() => {
          // 等面板完成一帧布局，宿主拿到真实高度后再定位
          window.requestAnimationFrame(() => {
            window.requestAnimationFrame(() => {
              const amll = this.$refs.amllLyricPlayer;
              if (
                !amll?.player ||
                !this.lyricPlayerActive ||
                this.lyricsSplit
              ) {
                resolve();
                return;
              }
              amll.alignForHero(20);
              this.scheduleLyricSpringRestore();
              resolve();
            });
          });
        });
      });
    },
    /** Hero 与歌词都稳定后恢复用户的弹簧设置，避免入场时行距收敛 */
    scheduleLyricSpringRestore() {
      if (this.lyricSpringRestoreTimer) {
        clearTimeout(this.lyricSpringRestoreTimer);
      }
      this.lyricSpringRestoreTimer = window.setTimeout(() => {
        this.lyricSpringRestoreTimer = 0;
        const amll = this.$refs.amllLyricPlayer;
        if (amll?.player)
          amll.setOption('setEnableSpring', this.amllEnableSpring);
      }, 700);
    },
    /**
     * 切换歌词/封面面板；两段式布局下播放封面 Hero 动画。
     *
     * Hero 层与面板切换在同一次渲染里提交：源封面隐藏时，替代它的图层已经
     * 位于原处，首帧不会出现空档。目标位置在面板完成布局后同步测量；切到
     * 歌词面板时还要等 AMLL 当前行重排结束再起步，避免重排卡顿吃掉动画前段。
     */
    async switchPane(pane) {
      if (pane === this.mobilePane) return;
      if (this.lyricsSplit) {
        this.mobilePane = pane;
        return;
      }
      if (this.heroRunning) return;
      const image = this.$refs.heroImage;
      const fromElement =
        this.mobilePane === 'lyric'
          ? this.$refs.topbarCover
          : this.$refs.coverArt;
      const fromRect = fromElement?.getBoundingClientRect();
      if (
        !this.hasCoverImage ||
        !image?.complete ||
        !image.naturalWidth ||
        !fromRect ||
        !fromRect.width ||
        !fromRect.height ||
        this.prefersReducedMotion
      ) {
        this.cancelHero();
        this.mobilePane = pane;
        return;
      }
      const fromRadius = this.readHeroRadius(
        fromElement,
        this.mobilePane === 'lyric' ? HERO_THUMBNAIL_RADIUS : HERO_COVER_RADIUS
      );
      this.cancelHero();
      this.stopHeroSettling();
      this.heroRunning = true;
      const hero = {
        // 过渡期间固定大封面的缩放状态，交接后再响应播放状态的变化。
        paused: !this.player.playing,
        style: {
          left: `${fromRect.left}px`,
          top: `${fromRect.top}px`,
          width: `${fromRect.width}px`,
          height: `${fromRect.height}px`,
          borderRadius: `${Math.min(fromRadius, fromRect.width / 2)}px`,
          transform: 'translate3d(0, 0, 0) scale(1)',
        },
      };
      this.hero = hero;
      this.mobilePane = pane;
      await this.$nextTick();
      if (this.hero !== hero) return;
      const toElement =
        pane === 'lyric' ? this.$refs.topbarCover : this.$refs.coverArt;
      let toRect = toElement ? toElement.getBoundingClientRect() : null;
      if (!toRect || !toRect.width || !toRect.height) {
        toRect = this.getHeroFallbackRect(pane);
      }
      if (!toRect || !toRect.width || !toRect.height) {
        this.finishHero();
        return;
      }
      const toRadius = this.readHeroRadius(
        toElement,
        pane === 'lyric' ? HERO_THUMBNAIL_RADIUS : HERO_COVER_RADIUS
      );
      // 始终按大图尺寸绘制，避免把已栅格化的缩略图放大十几倍。
      const size = Math.max(fromRect.width, toRect.width);
      const scale = fromRect.width / size;
      Object.assign(hero.style, {
        width: `${size}px`,
        height: `${size}px`,
        transform: `translate3d(0, 0, 0) scale(${scale})`,
        borderRadius: `${fromRadius / scale}px`,
      });
      if (pane === 'lyric' && this.lyricAlignPromise) {
        // 重排结束前先让 Hero 停在起点，避免浏览器恢复渲染时过渡已经走掉半程
        await this.lyricAlignPromise;
        if (this.hero !== hero) return;
        this.lyricAlignPromise = null;
      }
      this.startHero(fromRect, toRect, fromRadius, toRadius, size);
    },
    /** 读取元素实际圆角；目标元素不可用时回退到对应布局的圆角常量 */
    readHeroRadius(element, fallback) {
      if (!element) return fallback;
      const radius = Number.parseFloat(
        window.getComputedStyle(element).borderTopLeftRadius
      );
      if (!Number.isFinite(radius)) return fallback;
      // 暂停时封面缩小，计算样式仍是缩放前的圆角。
      const scale = element.offsetWidth
        ? element.getBoundingClientRect().width / element.offsetWidth
        : 1;
      return radius * scale;
    },
    /**
     * 目标元素尚未完成布局时的兜底矩形。
     * 优先沿用当前封面所在列的尺寸，缩略图按顶部信息条位置推算。
     */
    getHeroFallbackRect(pane) {
      const viewport = window.visualViewport || window;
      const width = viewport.width || window.innerWidth;
      const height = viewport.height || window.innerHeight;
      if (pane === 'cover') {
        const size =
          this.$refs.coverArt?.offsetWidth ||
          Math.min(width * 0.82, height * 0.44);
        const inner = document.querySelector('.left-side > div');
        if (inner) {
          const rect = inner.getBoundingClientRect();
          if (rect.width) {
            return {
              left: this.isLandscape
                ? rect.left
                : rect.left + (rect.width - size) / 2,
              top: rect.top,
              width: size,
              height: size,
            };
          }
        }
        return {
          left: (width - size) / 2,
          top: (height - size) / 2,
          width: size,
          height: size,
        };
      }
      const thumbnail = this.$refs.topbarCover;
      if (thumbnail) {
        const rect = thumbnail.getBoundingClientRect();
        if (rect.width) return rect;
      }
      return {
        left: 16,
        top: 16,
        width: 40,
        height: 40,
      };
    },
    /**
     * 用固定定位的封面层从起点矩形移动到终点矩形。
     *
     * 起始样式已随面板切换一起提交。位置、缩放和视觉圆角共用相同的进度。
     */
    startHero(fromRect, toRect, fromRadius, toRadius, size) {
      const hero = this.hero;
      window.requestAnimationFrame(() => {
        if (this.hero !== hero) return;
        const layer = this.$refs.heroLayer;
        if (!layer) return this.finishHero();
        const dx = toRect.left - fromRect.left;
        const dy = toRect.top - fromRect.top;
        // 缩放和圆角独立插值会在中途形成很大的圆角。按每个时刻的可见宽度
        // 反算半径，缩略图附近多采样，位移和圆角共用同一个动画时钟。
        const frame = p => {
          const scale =
            (fromRect.width + (toRect.width - fromRect.width) * p) / size;
          const radius = fromRadius + (toRadius - fromRadius) * p;
          return {
            offset: p,
            transform: `translate3d(${dx * p}px, ${
              dy * p
            }px, 0) scale(${scale})`,
            borderRadius: `${radius / scale}px`,
          };
        };
        const end = frame(1);
        this.heroFlying = true;
        if (layer.animate) {
          const frames = Array.from({ length: 33 }, (_, i) => {
            const t = i / 32;
            return frame(
              fromRect.width < toRect.width ? t * t : 1 - (1 - t) ** 2
            );
          });
          this.heroAnimation = layer.animate(frames, {
            duration: HERO_DURATION,
            easing: HERO_EASING,
            fill: 'both',
          });
          this.heroAnimation.onfinish = () => {
            if (this.hero === hero) this.finishHero();
          };
        } else {
          layer.getBoundingClientRect();
          hero.style.transition = `transform ${HERO_DURATION}ms ${HERO_EASING}, border-radius ${HERO_DURATION}ms ${HERO_EASING}`;
        }
        hero.style.transform = end.transform;
        hero.style.borderRadius = end.borderRadius;
        this.heroTimer = window.setTimeout(() => {
          if (this.hero === hero) this.finishHero();
        }, HERO_DURATION + 160);
      });
    },
    /** 不支持 Web Animations 的浏览器使用 CSS 过渡完成事件。 */
    onHeroTransitionEnd(event) {
      if (event.target !== this.$refs.heroLayer) return;
      if (event.propertyName !== 'transform') return;
      this.finishHero();
    },
    finishHero() {
      if (this.heroAnimation) {
        this.heroAnimation.onfinish = null;
        this.heroAnimation.cancel();
        this.heroAnimation = null;
      }
      if (this.heroTimer) {
        clearTimeout(this.heroTimer);
        this.heroTimer = 0;
      }
      const wasFlying = this.heroFlying;
      this.hero = null;
      this.heroRunning = false;
      this.heroFlying = false;
      // Hero 落位后先保持 left-side 无过渡，等普通流高度稳定后再恢复，
      // 否则基类的 transition: all 会把高度变化做成一次上移再落回的动画
      if (wasFlying) this.startHeroSettling();
    },
    /** Hero 落位后的短窗口内禁止 left-side 过渡，避免交接时高度被动画 */
    startHeroSettling() {
      this.stopHeroSettling();
      this.heroSettling = true;
      this.heroSettleTimer = window.setTimeout(() => {
        this.heroSettleTimer = 0;
        this.heroSettling = false;
      }, 600);
    },
    stopHeroSettling() {
      if (this.heroSettleTimer) {
        clearTimeout(this.heroSettleTimer);
        this.heroSettleTimer = 0;
      }
      this.heroSettling = false;
    },
    cancelHero() {
      this.finishHero();
    },
    handleFullscreenChange() {
      this.isFullscreen = !!document.fullscreenElement;
    },
    formatTime(value) {
      let hour = value.getHours().toString();
      let minute = value.getMinutes().toString();
      let second = value.getSeconds().toString();
      return (
        hour.padStart(2, '0') +
        ':' +
        minute.padStart(2, '0') +
        ':' +
        second.padStart(2, '0')
      );
    },
    fullscreen() {
      if (document.fullscreenElement) {
        this.exitFullscreen();
      } else {
        document.documentElement.requestFullscreen();
      }
    },
    exitFullscreen() {
      if (document.fullscreenElement) {
        document.exitFullscreen();
      }
    },
    /** 记录一次按压的起点，用来区分点击与拖动 */
    recordPress(e) {
      const point = this.readEventPoint(e);
      if (!point) return;
      this.pressPoint = { x: point.x, y: point.y, time: Date.now() };
    },
    /** 从鼠标或触摸事件里取坐标 */
    readEventPoint(e) {
      const touch = e.changedTouches?.[0] || e.touches?.[0];
      if (touch) return { x: touch.clientX, y: touch.clientY };
      if (typeof e.clientX === 'number') return { x: e.clientX, y: e.clientY };
      return null;
    },
    /**
     * 判断本次事件是否算一次点击。
     * 位移超过 TAP_MAX_DISTANCE 视为拖动；传入时长上限时超时也不计为点击。
     */
    isTapGesture(e, maxDuration = 0) {
      const start = this.pressPoint;
      this.pressPoint = null;
      if (!start) return true;
      const point = this.readEventPoint(e);
      if (!point) return true;
      const offset = Math.max(
        Math.abs(point.x - start.x),
        Math.abs(point.y - start.y)
      );
      if (offset >= TAP_MAX_DISTANCE) return false;
      return !maxDuration || Date.now() - start.time < maxDuration;
    },
    onLyricTouchStart(e) {
      this.recordPress(e);
      const point = this.readEventPoint(e);
      this.lyricGestureStartY = point ? point.y : null;
      this.lyricGestureDirection = 0;
      this.resetControlsAutoHide();
    },
    onLyricTouchMove(e) {
      // capture + passive：比较起点到当前点的总位移，不阻止 AMLL 的歌词滚动
      if (this.lyricsSplit) return;
      const point = this.readEventPoint(e);
      if (!point || this.lyricGestureStartY === null) return;
      // 手指向上移动时 startY - currentY 为正
      const delta = this.lyricGestureStartY - point.y;
      if (delta > LYRIC_GESTURE_THRESHOLD && this.lyricGestureDirection !== 1) {
        this.lyricGestureDirection = 1;
        this.hideLyricControls();
      } else if (
        -delta > LYRIC_GESTURE_THRESHOLD &&
        this.lyricGestureDirection !== -1
      ) {
        this.lyricGestureDirection = -1;
        this.showLyricControls();
      }
    },
    onLyricTouchEnd(e) {
      const point = this.readEventPoint(e);
      // 位移不足一次 touchmove 就抬手时，仍按起止点总位移判断一次
      if (
        !this.lyricsSplit &&
        this.lyricGestureDirection === 0 &&
        point &&
        this.lyricGestureStartY !== null
      ) {
        const delta = this.lyricGestureStartY - point.y;
        if (delta > LYRIC_GESTURE_THRESHOLD) this.hideLyricControls();
        else if (-delta > LYRIC_GESTURE_THRESHOLD) this.showLyricControls();
      }
      this.lyricGestureStartY = null;
      this.lyricGestureDirection = 0;
      // 记录触摸结束时刻，合成 click 到来时据此使用触摸的点击时长阈值
      this.lastLyricTouchEnd = Date.now();
    },
    /**
     * capture 阶段处理点击，用坐标判断是否落在真实文字上：
     * 有字交给 AMLL 的 line-click（当前行回封面，其他行 seek）；
     * 无字（wrapper padding、行距、间奏圆点、无歌词区域）一律按空白处理，
     * 并阻止事件继续传播，避免 AMLL 在线尾空白处也触发 seek。
     */
    onLyricClickCapture(e) {
      if (this.lyricsSplit) return;
      if (e.target?.closest?.('.context-menu')) return;
      const point = this.readEventPoint(e);
      if (!point) return;
      const fromTouch = Date.now() - this.lastLyricTouchEnd < 800;
      if (!this.isTapGesture(e, fromTouch ? TAP_MAX_DURATION : 0)) return;
      this.resetControlsAutoHide();
      if (this.isPointOnLyricText(point.x, point.y)) return;
      e.preventDefault();
      e.stopPropagation();
      this.handleLyricBlankGesture();
    },
    /** 点击空白处的状态机：隐藏时先显示控制栏，已显示时回到封面 */
    handleLyricBlankGesture() {
      if (this.controlsVisible) {
        this.hideLyricControls();
        this.switchPane('cover');
        return;
      }
      this.showLyricControls();
    },
    /**
     * 判断点击坐标是否落在有内容的歌词文字上。
     * caretRangeFromPoint 的起点必须是文本节点，且点击目标就是文字所在元素，
     * 这样行容器 padding、行尾空白、行间距都不会被误判成文字。
     */
    isPointOnLyricText(x, y) {
      if (typeof x !== 'number' || typeof y !== 'number') return false;
      if (typeof document.caretRangeFromPoint !== 'function') return false;
      const range = document.caretRangeFromPoint(x, y);
      if (!range) return false;
      const container = range.startContainer;
      if (!container || container.nodeType !== Node.TEXT_NODE) return false;
      if (!(container.textContent || '').trim()) return false;
      const player = document.querySelector('.amll-lyric-player');
      if (!player || !player.contains(container)) return false;
      const target = document.elementFromPoint(x, y);
      const textParent = container.parentElement;
      if (!target || !textParent) return false;
      return target === textParent || textParent.contains(target);
    },
    onCoverTouchStart(e) {
      this.recordPress(e);
      const point = this.readEventPoint(e);
      this.coverTouchStart = point ? { x: point.x, y: point.y } : null;
      this.coverTouchCurrent = this.coverTouchStart;
      // 从进度条、按钮上开始的滑动不触发下滑关闭
      this.coverTouchOnControl = this.isCoverInteractiveTarget(e.target);
    },
    onCoverTouchMove(e) {
      const point = this.readEventPoint(e);
      if (point) this.coverTouchCurrent = point;
    },
    onCoverTouchEnd(e) {
      const start = this.coverTouchStart;
      const point = this.readEventPoint(e) || this.coverTouchCurrent;
      this.coverTouchStart = null;
      this.coverTouchCurrent = null;
      if (this.lyricsSplit || !start || !point) return;
      if (this.coverTouchOnControl) {
        this.coverTouchOnControl = false;
        return;
      }
      const offsetX = point.x - start.x;
      const offsetY = point.y - start.y;
      // 下滑超过阈值且纵向占优时关闭歌词页
      if (
        offsetY > COVER_SWIPE_CLOSE_DISTANCE &&
        Math.abs(offsetY) > Math.abs(offsetX)
      ) {
        this.toggleLyrics();
      }
    },
    /** 点击是否落在进度条、按钮、链接这类控件上 */
    isCoverInteractiveTarget(target) {
      if (!target || typeof target.closest !== 'function') return false;
      return Boolean(
        target.closest(
          'button, a, input, textarea, select, .vue-slider, .slider, .progress-bar, .context-menu'
        )
      );
    },
    onCoverClick(e) {
      if (this.lyricsSplit) return;
      if (!this.isTapGesture(e)) return;
      // 控件自己处理点击，封面面板的其余空白处都切到歌词页
      if (this.isCoverInteractiveTarget(e.target)) return;
      this.switchPane('lyric');
    },
    downloadCurrent() {
      enqueue([this.currentTrack]);
    },
    openMoreMenu(e) {
      this.$refs.moreMenu.openMenu(e);
    },
    addToPlaylist() {
      if (!isAccountLoggedIn()) {
        this.showToast(locale.t('toast.needToLogin'));
        return;
      }
      this.$store.dispatch('fetchLikedPlaylist');
      this.updateModal({
        modalName: 'addTrackToPlaylistModal',
        key: 'show',
        value: true,
      });
      this.updateModal({
        modalName: 'addTrackToPlaylistModal',
        key: 'selectedTrackID',
        value: this.currentTrack?.id,
      });
    },
    playPrevTrack(event) {
      if (this.mobilePlayback) animateTrackSkip(event, -1);
      this.player.playPrevTrack();
    },
    playOrPause() {
      this.player.playOrPause();
    },
    playNextTrack(event) {
      if (this.mobilePlayback) animateTrackSkip(event, 1);
      if (this.player.isPersonalFM) {
        this.player.playNextFMTrack();
      } else {
        this.player.playNextTrack();
      }
    },
    goToNextTracksPage() {
      if (this.player.isPersonalFM) return;
      this.closeLyricsPage();
      if (this.$route.name !== 'next') {
        this.$router.push({ name: 'next' });
      }
    },
    async getLyric() {
      if (!this.active) return false;
      const trackID = this.currentTrack.id;
      if (!trackID) return false;
      if (
        this.lyricTrackID === trackID &&
        (this.lyricLoaded || this.lyricLoading)
      ) {
        return this.lyricLoaded;
      }
      this.lyricTrackID = trackID;
      this.lyricLoaded = false;
      this.lyricLoading = true;
      // 切歌后立即清空，上一首的歌词不会因为新请求尚未返回而留在屏幕上
      if (this.lyric.length) this.setLyric([]);
      const requestToken = ++this.lyricRequestToken;
      try {
        const userId = this.$store.state.data.user?.userId;
        const cloud =
          this.currentTrack.pc !== null &&
          this.currentTrack.cd === null &&
          userId;
        const data = cloud
          ? await getCloudLyric(trackID, userId)
          : await getLyric(trackID);
        // 转换歌词和合并翻译之前检查曲目与请求序号，避免解析已经过期的整首歌词。
        if (
          this._isDestroyed ||
          this.currentTrack.id !== trackID ||
          this.lyricRequestToken !== requestToken
        )
          return false;
        const payload = cloud ? { lrc: { lyric: data?.lrc } } : data;
        const lines =
          payload?.lrc?.lyric || payload?.yrc?.lyric
            ? parseNeteaseLyric(payload)
            : [];
        this.setLyric(
          cloud
            ? lines
            : filterNeteaseLyric(lines, this.currentTrack?.ar?.[0]?.name)
        );
        // 无歌词也是成功的解析结果，恢复窗口时不应重复请求。
        this.lyricLoaded = true;
        return this.lyric.length > 0;
      } catch (error) {
        console.debug('[lyrics] lyric request failed', error);
        return false;
      } finally {
        if (this.lyricRequestToken === requestToken) this.lyricLoading = false;
      }
    },
    setLyric(lyric) {
      // 歌词只整批替换，避免 Vue 对每个音节建立响应式访问器。
      this.lyric = Object.freeze(lyric);
      if (!this.lyricPlayerActive) this.suspendedLines = null;
      this.touchBarLyricIndex = -1;
      this.syncTouchBar();
      this.hasTranslation = lyric.some(line => Boolean(line.translatedLyric));
      this.hasRomanization = lyric.some(line => Boolean(line.romanLyric));
      this.lyricType =
        this.hasTranslation || !this.hasRomanization
          ? 'translation'
          : 'romaPronunciation';
    },
    switchLyricType() {
      this.lyricType =
        this.lyricType === 'translation' ? 'romaPronunciation' : 'translation';
    },
    formatTrackTime(value) {
      return formatTrackTime(value);
    },
    /** 提供给 AMLL 播放组件的播放进度，单位为毫秒 */
    getPlaybackTime() {
      return (this.player.seek(null, false) ?? 0) * 1000;
    },
    onLyricLineClick({ line }) {
      // 点当前播放行回封面；其他行 seek 并开始播放，控制栏显隐状态保持不变
      if (!this.lyricsSplit && this.isCurrentLyricLine(line)) {
        this.hideLyricControls();
        this.switchPane('cover');
        return;
      }
      this.resetControlsAutoHide();
      this.player.seek(line.startTime / 1000);
      // 暂停状态下点其他行：跳转后直接开始播放，避免只移动进度不出声
      if (!this.player.playing) this.player.play();
    },
    /**
     * 判断一行是否就是当前播放中的那行。
     * 用播放进度落在哪两行之间来算，与 Touch Bar 的当前行口径保持一致。
     */
    isCurrentLyricLine(line) {
      if (!line) return false;
      const progress = this.getPlaybackTime();
      const index = this.lyric.findIndex((item, i) => {
        const next = this.lyric[i + 1];
        return (
          progress >= item.startTime &&
          (next ? progress < next.startTime : true)
        );
      });
      if (index < 0) return false;
      return this.lyric[index].startTime === line.startTime;
    },
    onLyricLineDblClick({ line }) {
      this.player.seek(line.startTime / 1000);
      this.player.play();
    },
    onLyricLineContextMenu({ line, nativeEvent }) {
      this.rightClickLyric = {
        content: getLyricLineContent(line),
        translation: line.translatedLyric,
        hasTranslation: Boolean(line.translatedLyric),
      };
      this.$refs.lyricMenu.openMenu(nativeEvent);
    },
    copyLyric(withTranslation) {
      if (!this.rightClickLyric) return;
      const { content, translation } = this.rightClickLyric;
      copyLyric(
        withTranslation && translation ? `${content} ${translation}` : content
      );
    },
    // Touch Bar 在歌词页隐藏时仍可用。暂停时只在换歌或主动跳转后读取一次进度。
    syncTouchBar() {
      if (!useTouchBar) return;
      this.updateTouchBar();
      if (!this.player.playing || !this.lyric.length) {
        this.stopTouchBarLyrics();
      } else if (this.touchBarLyricsTimer === null) {
        this.touchBarLyricsTimer = setInterval(this.updateTouchBar, 100);
      }
    },
    updateTouchBar() {
      const lines = this.lyric;
      let index = this.touchBarLyricIndex;
      if (!lines.length) index = -1;
      else {
        const time = this.getPlaybackTime();
        // 正常播放仅检查当前行和下一行。跳转时查找最后一个起点不晚于当前时刻的行。
        if (
          (index >= 0 && lines[index].startTime > time) ||
          (index + 2 < lines.length && lines[index + 2].startTime <= time)
        ) {
          let low = 0,
            high = lines.length;
          while (low < high) {
            const middle = (low + high) >>> 1;
            if (lines[middle].startTime <= time) low = middle + 1;
            else high = middle;
          }
          index = low - 1;
        } else if (
          index + 1 < lines.length &&
          lines[index + 1].startTime <= time
        )
          index++;
        else if (index >= 0) return;
      }
      this.touchBarLyricIndex = index;
      const text = index < 0 ? '' : getLyricLineContent(lines[index]);
      if (text === this.touchBarText) return;
      this.touchBarText = text;
      ipcRenderer.send('updateLyric', { lyric: text });
    },
    stopTouchBarLyrics() {
      if (!this.touchBarLyricsTimer) return;
      clearInterval(this.touchBarLyricsTimer);
      this.touchBarLyricsTimer = null;
    },
    moveToFMTrash() {
      this.player.moveToFMTrash();
    },
    openMobileLyric() {
      if (this.lyricsSplit) this.$refs.amllLyricPlayer?.resumeAutoAlign();
      else this.switchPane('lyric');
    },
    cyclePlaybackMode() {
      if (this.player.isPersonalFM) return;
      const next = this.nextPlaybackMode;
      this.player.repeatMode = next.repeat;
      // 仅进出随机模式时触发播放器的队列重排和当前歌曲索引同步。
      if (this.player.shuffle !== next.shuffle)
        this.player.shuffle = next.shuffle;
      this.resetControlsAutoHide();
    },
    switchRepeatMode() {
      this.player.switchRepeatMode();
    },
    switchShuffle() {
      this.player.switchShuffle();
    },
    syncCover() {
      if (!this.active) return;
      const cover = this.currentTrack.al?.picUrl || '';
      // 同专辑切歌时复用现有图片、进行中的配色请求和加载状态。
      if (this.displayCover !== cover) {
        if (this.heroRunning) this.cancelHero();
        this.displayCover = cover;
        this.coverLoading = !!cover;
        this.coverRequestToken++;
        this.coverImage = null;
        this.coverGradients = null;
        if (this.gradientSwapTimer) {
          clearTimeout(this.gradientSwapTimer);
          this.gradientSwapTimer = null;
        }
      }
      this.getCoverColor();
    },
    getCoverColor() {
      if (
        !this.active ||
        (this.settings.lyricsBackground !== true &&
          !(this.coarsePointer && this.settings.lyricsBackground === 'amll')) ||
        !this.displayCover
      )
        return;
      const cover = this.displayCover + '?param=256y256';
      if (this.coverImage === cover) {
        this.applyCoverGradient();
        return;
      }
      this.coverImage = cover;
      const requestToken = ++this.coverRequestToken;
      // 共用一次 Worker 取色。旋转屏幕只需在两种配色之间切换。
      const extractor = Vibrant.from(cover).build();
      extractor
        .getPalette()
        .then(palette => {
          if (this._isDestroyed) return;
          if (this.coverRequestToken !== requestToken) return;
          const portrait = this.isTablet
            ? tabletCoverGradient(extractor.result.colors)
            : null;
          const swatch =
            palette.DarkMuted || palette.Vibrant || palette.Muted || null;
          let standard = null;
          if (swatch) {
            const originColor = Color.rgb(swatch.rgb);
            const color = originColor.darken(0.1).rgb().string();
            const color2 = originColor.lighten(0.28).rotate(-30).rgb().string();
            standard = `linear-gradient(to top left, ${color}, ${color2})`;
          }
          this.coverGradients = { standard, portrait };
          this.applyCoverGradient();
        })
        .catch(error => {
          if (this.coverRequestToken === requestToken) this.coverImage = null;
          console.debug('[lyrics] cover color unavailable', error);
        });
    },
    applyCoverGradient() {
      if (!this.active || !this.showGradientBackground || !this.coverGradients)
        return;
      const { standard, portrait } = this.coverGradients;
      const gradient = this.tabletPortrait && portrait ? portrait : standard;
      if (gradient) this.applyBackground(gradient);
    },
    /**
     * 切换渐变背景。
     *
     * background 的取值无法参与过渡，因此把新配色先写进尚未显示的图层，等一次
     * 重绘之后再切换可见图层，两层交叠出透明度过渡；旧配色在过渡期间一直留在
     * 下层，画面不会退回纯色底。
     *
     * 上一轮渐变还在进行时两层都处于半透明状态，此刻改写任何一层都会硬切，所以
     * 先排队等到本轮结束再写；排队期间又来了新配色会先撤掉这次排队。
     */
    applyBackground(gradient) {
      if (this.gradientSwapTimer) {
        clearTimeout(this.gradientSwapTimer);
        this.gradientSwapTimer = null;
      }
      if (gradient === this.currentBackground) return;
      const delay = this.gradientFadeEndTime - Date.now();
      if (delay > 0) {
        this.gradientSwapTimer = setTimeout(() => {
          this.gradientSwapTimer = null;
          if (this._isDestroyed) return;
          this.applyBackground(gradient);
        }, delay);
        return;
      }
      const nextLayer = this.gradientLayer === 0 ? 1 : 0;
      this.$set(this.layerBackgrounds, nextLayer, gradient);
      this.gradientSwapTimer = setTimeout(() => {
        this.gradientSwapTimer = null;
        if (this._isDestroyed) return;
        this.gradientLayer = nextLayer;
        // 记下本轮渐变的结束时刻，更早到达的新配色要等它走完
        this.gradientFadeEndTime = Date.now() + GRADIENT_FADE_DURATION;
      }, 20);
    },
    /** 封面大图就绪，收起加载动画 */
    onCoverLoad(src) {
      if (src === this.imageUrl) this.coverLoading = false;
    },
    hasList() {
      return hasListSource();
    },
    getListPath() {
      return getListSourcePath();
    },
    mute() {
      this.player.mute();
    },
  },
};
</script>

<style lang="scss" scoped>
.lyrics-page {
  position: fixed;
  top: 0;
  right: 0;
  left: 0;
  bottom: 0;
  z-index: 200;
  background: var(--color-body-bg);
  display: flex;
  // 让出状态栏高度：edge-to-edge 时页面内容从安全区下方开始，
  // 状态栏区域由下面的取色条与背景层铺满，不会露出黑条
  padding-top: var(--safe-top, 0px);
  box-sizing: border-box;
  clip: rect(auto, auto, auto, auto);
  height: var(--app-height, 100vh);
  // 大图页和歌词共用内置苹方，缺少的字形再由系统字体补全。
  font-family: 'PingFang SC', 'HarmonyOS Sans SC', 'Noto Sans CJK SC',
    'Source Han Sans SC', -apple-system, 'Barlow', ui-sans-serif, system-ui,
    'Microsoft YaHei', sans-serif;

  // 状态栏区域不再叠独立色条：背景层绝对定位到页面顶部，
  // 页面只负责用 padding-top 让内容避开安全区，顶部渐变因此与状态栏连续
}

.lyrics-background {
  --contrast-lyrics-background: 75%;
  --brightness-lyrics-background: 150%;
}

[data-theme='dark'] .lyrics-background {
  --contrast-lyrics-background: 125%;
  --brightness-lyrics-background: 50%;
}

.lyrics-background {
  filter: blur(50px) contrast(var(--contrast-lyrics-background))
    brightness(var(--brightness-lyrics-background));
  position: absolute;
  top: 0;
  left: 0;
  height: var(--app-height, 100vh);
  width: 100%;
  // 背景层只负责绘制，不能拦截歌词页上的点击
  pointer-events: none;

  .top-right,
  .bottom-left {
    z-index: 0;
    width: 140vw;
    height: 140vw;
    position: absolute;

    // 半透明效果交给图层，两个块本身保持完全不透明：opacity 会在块上建立
    // 层叠上下文，top-right 的 mix-blend-mode 会因此失去可以混合的下层内容
    ::v-deep .fade-image-layer {
      opacity: 0;

      &.is-visible {
        opacity: 0.6;
      }
    }
  }

  .top-right {
    right: 0;
    top: 0;
    mix-blend-mode: luminosity;
  }

  .bottom-left {
    left: 0;
    bottom: 0;
    animation-direction: reverse;
    animation-delay: 10s;
  }
}

.dynamic-background > div {
  animation: rotate 150s linear infinite;
}

@keyframes rotate {
  0% {
    transform: rotate(0deg);
  }

  100% {
    transform: rotate(360deg);
  }
}

.gradient-background {
  position: absolute;
  top: 0;
  left: 0;
  height: var(--app-height, 100vh);
  width: 100%;
  pointer-events: none;

  // 两层叠放：隐藏层保留上一组配色，可见层承载新配色并淡入
  .gradient-layer {
    position: absolute;
    height: var(--app-height, 100vh);
    width: 100%;
    opacity: 0;
    transition: opacity 0.5s ease;

    &.is-visible {
      opacity: 1;
    }
  }
}

.left-side {
  flex: 0 1 44%;
  position: relative;
  display: flex;
  justify-content: flex-end;
  margin-right: 32px;
  margin-top: 24px;
  align-items: center;
  transition: all 0.5s;

  z-index: 1;

  .date {
    max-width: 54vh;
    margin: 24px 0;
    color: var(--color-text);
    text-align: center;
    font-size: 4rem;
    font-weight: 600;
    opacity: 0.88;
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 1;
    overflow: hidden;
  }

  .controls {
    max-width: 54vh;
    margin-top: 24px;
    color: var(--color-text);

    .title {
      margin-top: 8px;
      font-size: 1.4rem;
      font-weight: 600;
      opacity: 0.88;
      display: -webkit-box;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 1;
      overflow: hidden;
    }

    .subtitle {
      margin-top: 4px;
      font-size: 1rem;
      opacity: 0.58;
      display: -webkit-box;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 1;
      overflow: hidden;
    }

    .top-part {
      display: flex;
      justify-content: space-between;

      .top-right {
        display: flex;
        justify-content: space-between;

        .volume-control {
          margin: 0 10px;
          display: flex;
          align-items: center;

          .volume-bar {
            width: 84px;
          }
        }

        .buttons {
          display: flex;
          align-items: center;

          button {
            margin: 0 0 0 4px;
          }

          .svg-icon {
            height: 18px;
            width: 18px;
          }
        }
      }
    }

    .progress-bar {
      margin-top: 22px;
      display: flex;
      align-items: center;
      justify-content: space-between;

      .slider {
        width: 100%;
        flex-grow: grow;
        padding: 0 10px;
      }

      span {
        font-size: 15px;
        opacity: 0.58;
        min-width: 28px;
      }
    }

    .media-controls {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
      align-items: center;
      margin-top: 18px;

      button {
        margin: 0;
      }

      .media-side-left,
      .media-side-right {
        display: flex;
        align-items: center;
        min-width: 0;
      }

      .media-side-left {
        justify-content: flex-end;
      }

      .media-side-right {
        justify-content: flex-start;
      }

      .svg-icon {
        opacity: 0.38;
        height: 14px;
        width: 14px;
      }

      .active .svg-icon {
        opacity: 0.88;
      }

      .middle {
        padding: 0 16px;
        display: flex;
        align-items: center;

        button {
          margin: 0 8px;
        }

        button#play .svg-icon {
          height: 28px;
          width: 28px;
          padding: 2px;
        }

        .svg-icon {
          opacity: 0.88;
          height: 22px;
          width: 22px;
        }
      }

      .media-queue-button {
        display: none;
      }

      .lyric-switch-icon {
        color: var(--color-text);
        font-size: 14px;
        line-height: 14px;
        opacity: 0.88;
      }
    }
  }
}

.cover {
  --lyrics-cover-size: min(54vmin, 38vw);
  position: relative;
  transition: opacity 0.18s ease;

  .cover-container {
    position: relative;
    width: var(--lyrics-cover-size);
    height: var(--lyrics-cover-size);
    // 封面的圆角放在图层内部，图层切换时圆角不会跟着变化
    border-radius: 0.75em;
    &.mobile-cover {
      transform: scale(1);
      @media (prefers-reduced-motion: no-preference) {
        transition: transform 420ms cubic-bezier(0.22, 0.8, 0.26, 1);
      }
    }
    &.cover-paused {
      transform: scale(0.9);
    }
  }

  .cover-image {
    width: var(--lyrics-cover-size);
    height: var(--lyrics-cover-size);
    user-select: none;

    ::v-deep .fade-image-layer {
      border-radius: 0.75em;
      overflow: hidden;
    }
  }

  .shadow {
    position: absolute;
    top: 12px;
    height: var(--lyrics-cover-size);
    width: var(--lyrics-cover-size);
    // blur 留在容器上，图层切换只改透明度，投影的模糊程度不会随之变化
    filter: blur(16px) opacity(0.6);
    opacity: var(--shadow-opacity, 1);
    // Hero 结束后投影逐渐出现
    transition: opacity 320ms ease;
    transform: scale(0.92, 0.96);
    z-index: -1;
  }
}

.right-side {
  --lyrics-controls-height: 20vh;
  --lyrics-controls-height: 20dvh;
  flex: 1 1 56%;
  position: relative;
  font-weight: 600;
  color: var(--color-text);
  margin-right: 24px;
  z-index: 0;

  .lyrics-body {
    position: relative;
    height: 100%;
  }

  .lyrics-container {
    position: relative;
    height: 100%;
    padding-left: 78px;
    max-width: 100%;
    transition: 0.5s;
  }
}

// 两段式布局的歌词信息条常显，split 布局下隐藏
.lyric-topbar {
  display: none;
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  z-index: 2;
  align-items: center;
  gap: clamp(0.5rem, 2vw, 0.875rem);
  padding: 0.5rem calc(var(--safe-right) + 1rem) 0.75rem
    calc(var(--safe-left) + 1rem);
  color: var(--color-text);
  box-sizing: border-box;
  // 背景直接透出页面渐变，与状态栏保持同色
  background: transparent;
  .lyric-topbar-back,
  .lyric-topbar-action {
    flex: 0 0 auto;
    width: 2.75rem;
    height: 2.75rem;
    padding: 0;
    border: none;
    border-radius: 50%;
    background: transparent;
    color: var(--color-text);
    display: flex;
    align-items: center;
    justify-content: center;

    .svg-icon {
      width: 1.375rem;
      height: 1.375rem;
    }
  }

  .lyric-topbar-cover,
  .lyric-topbar-info {
    cursor: pointer;
  }

  .lyric-topbar-cover {
    flex: 0 0 auto;
    width: 2.5rem;
    height: 2.5rem;
    border-radius: var(--radius-md);
    overflow: hidden;
    transition: opacity 0.18s ease;

    img {
      display: block;
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
  }

  .lyric-topbar-info {
    flex: 1 1 auto;
    min-width: 0;
  }

  .lyric-topbar-title {
    font-size: var(--font-body);
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .lyric-topbar-artist {
    margin-top: 0.125rem;
    font-size: 0.8125rem;
    opacity: 0.58;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
}

// 歌词态底部控制栏：进度条与上一曲/播放暂停/下一曲，进度与封面面板共用 player
// 封面/歌词切换的 Hero 动画层
.lyrics-hero {
  position: fixed;
  z-index: 320;
  overflow: hidden;
  pointer-events: none;
  will-change: transform, border-radius;
  transform-origin: 0 0;

  img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
}

// Hero 动画期间隐藏真实的缩略图与大封面，避免出现两张图。
// 用 visibility 而不是 opacity：动画结束移除本类时目标立即出现，
// 不会先经过 opacity 过渡再淡入，交接处不会闪一下。
.lyrics-page.hero-running {
  .left-side .cover-container,
  .lyric-topbar-cover {
    visibility: hidden;
    transition: none;
  }

  // 展开到封面时，投影在飞行期间保持 0，落位后再淡入
  &.pane-cover .left-side .cover .shadow {
    opacity: 0;
  }

  // 收缩到歌词时，投影在飞行开始后随封面一起淡出
  &.hero-flying.pane-lyric .left-side .cover .shadow {
    opacity: 0;
  }
}

// 两段式布局的 Hero 期间两个面板同时显示并重叠，
// 飞行开始后再让封面之外的内容交叉淡化，封面本身由 Hero 图层承担
.lyrics-page.is-stacked.hero-running {
  .left-side,
  .right-side {
    position: absolute;
    // 页面用 padding-top 让出状态栏，绝对定位的浮层也要落在同一个内容盒里，
    // 否则飞行段整页内容会向上顶进状态栏，落位后再跳回来
    top: var(--safe-top, 0px);
    left: 0;
    width: 100%;
    height: calc(100% - var(--safe-top, 0px));
    margin: 0;
  }

  &.pane-lyric .right-side {
    opacity: 0;
  }

  &.pane-cover .left-side {
    opacity: 0;
  }

  &.pane-cover .close-button,
  &.pane-cover .more-button {
    opacity: 0;
  }

  // 基类 left-side 带 transition: all 0.5s，切换到绝对定位时会动画高度，
  // 导致封面页内容在飞行段整体上移；飞行期间直接关掉这条过渡
  .left-side {
    transition: none;
  }
}

// 落位后的交接窗口继续禁止 left-side 过渡，等普通流高度稳定后再恢复，
// 否则从绝对定位切回普通流时高度会被 0.5s 过渡做成一次上移再落回
.lyrics-page.is-stacked.hero-settling .left-side {
  transition: none;
}

.lyrics-page.is-stacked.hero-running.hero-flying.pane-lyric {
  .left-side {
    animation: lyrics-pane-out 300ms ease forwards;
  }

  .right-side {
    animation: lyrics-pane-in 300ms ease forwards;
  }

  .close-button,
  .more-button {
    animation: lyrics-pane-out 300ms ease forwards;
  }
}

.lyrics-page.is-stacked.hero-running.hero-flying.pane-cover {
  .right-side {
    animation: lyrics-pane-out 300ms ease forwards;
  }

  .left-side {
    animation: lyrics-pane-in 300ms ease forwards;
  }

  .close-button,
  .more-button {
    animation: lyrics-pane-in 300ms ease forwards;
  }
}

@keyframes lyrics-pane-in {
  from {
    opacity: 0;
  }

  to {
    opacity: var(--pane-fade-opacity, 1);
  }
}

@keyframes lyrics-pane-out {
  from {
    opacity: 1;
  }

  to {
    opacity: 0;
  }
}

.lyric-controls {
  display: none;
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 2;
  flex-direction: column;
  justify-content: flex-start;
  gap: clamp(0.5rem, 2vmin, 0.75rem);
  // 矮屏上 20dvh 放不下进度条与播放行，用内容所需高度兜底
  height: max(var(--lyrics-controls-height), 9rem);
  padding: 0.75rem calc(var(--safe-right) + 1.5rem)
    calc(var(--safe-bottom) + 1rem) calc(var(--safe-left) + 1.5rem);
  box-sizing: border-box;
  color: var(--color-text);
  // 面板不铺不透明底色，直接透出页面渐变，避免深色主题下出现纯黑方块
  background: transparent;
  opacity: 0;
  transform: translateY(100%);
  pointer-events: none;
  transition: opacity 0.25s ease, transform 0.25s ease;

  &.is-visible {
    opacity: 1;
    transform: translateY(0);
    pointer-events: auto;
  }

  .lyric-progress {
    display: flex;
    align-items: center;
    gap: 0.5rem;

    > span {
      min-width: 2.25rem;
      font-size: 0.8125rem;
      opacity: 0.58;
      text-align: center;
    }

    .slider {
      flex: 1 1 auto;
      min-width: 0;
      padding: 0.25rem 0;
    }
  }

  .lyric-controls-buttons {
    flex: 1 1 auto;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: clamp(0.25rem, 2vw, 1.25rem);

    button {
      min-width: 3.25rem;
      min-height: 3.25rem;
      // 统一去掉 ButtonIcon 默认外边距，5 个按钮的对称间距才不会被撑偏
      margin: 0;
    }

    .svg-icon {
      width: 1.75rem;
      height: 1.75rem;
      opacity: 0.88;
    }

    .lyric-controls-mode,
    .lyric-controls-queue,
    .lyric-controls-repeat,
    .lyric-controls-shuffle {
      min-width: 2.75rem;
      min-height: 2.75rem;

      .svg-icon {
        width: 1.5rem;
        height: 1.5rem;
        opacity: 0.5;
      }

      &.active .svg-icon {
        opacity: 0.88;
      }
    }

    #lyric-play {
      width: 4.25rem;
      height: 4.25rem;
    }

    #lyric-play .svg-icon {
      width: 2.5rem;
      height: 2.5rem;
    }
  }
}

.lyrics-page.is-stacked .lyric-controls {
  display: flex;
}

// 两段式布局：两个面板互斥显示，封面面板的控件精简为封面、曲目信息、进度与播放控制
// AMLL 动态背景是画布，同样不接收点击
.lyrics-page ::v-deep .amll-background-host {
  pointer-events: none;
}

.media-controls .playback-mode {
  position: relative;
  .mode-caption {
    position: absolute;
    top: calc(50% + 13px);
    left: 50%;
    transform: translateX(-50%);
    white-space: nowrap;
    font-size: 10px;
    font-weight: 500;
    line-height: 12px;
    pointer-events: none;
    opacity: 0;
    animation: mode-feedback 1.4s ease-out;
  }
}

@keyframes mode-feedback {
  0%,
  76% {
    opacity: 1;
  }
  100% {
    opacity: 0;
  }
}

// 大图和播放控制共享一条中心线，手机横屏改为封面与控制左右排列。
@mixin touchControls {
  .controls {
    color: var(--color-text);
    display: flex;
    flex-direction: column;
    width: 100%;
    max-width: none;
    margin: 0;
    min-width: 0;
    text-align: left;
    .title {
      margin: 0;
      font-size: clamp(19px, 4.9vmin, 26px);
      line-height: 1.32;
    }
    .subtitle {
      margin-top: 4px;
      font-size: clamp(15px, 3.8vmin, 19px);
    }
    .top-part {
      width: 100%;
      justify-content: space-between;
      align-items: center;
      .track-info {
        flex: 1 1 0;
        min-width: 0;
        padding: 0 6px;
      }
      .top-right {
        flex: none;
        .volume-control {
          display: none;
        }
        .buttons {
          button {
            width: 48px;
            height: 48px;
            margin: 0;
          }
          .svg-icon {
            width: clamp(24px, 5vmin, 29px);
            height: clamp(24px, 5vmin, 29px);
          }
        }
      }
    }
    .progress-bar {
      width: 100%;
      margin-top: clamp(10px, 2vh, 22px);
      display: grid;
      grid-template-columns: 1fr 1fr;
      .slider {
        grid-area: 1 / 1 / 2 / -1;
        width: 100%;
        min-width: 0;
        padding: 0;
      }
      .progress-time {
        font-size: clamp(13px, 2.1vmin, 16px);
        font-variant-numeric: tabular-nums;
        opacity: 0.73;
        grid-row: 2;
      }
      .remaining {
        text-align: right;
      }
    }
    .media-controls {
      display: grid;
      width: 100%;
      margin: clamp(14px, 4vh, 48px) 0 0;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      grid-template-rows: auto auto;
      row-gap: clamp(12px, 3.5vh, 42px);
      justify-items: center;
      align-items: center;
      .media-side-left,
      .middle,
      .media-side-right {
        display: contents;
      }
      .button-icon,
      .middle button {
        min-width: var(--tap);
        min-height: var(--tap);
        margin: 0;
        padding: 0;
        color: var(--color-text);
      }
      .middle button#play {
        width: var(--play-tap);
        height: var(--play-tap);
        .svg-icon {
          width: var(--play-size);
          height: var(--play-size);
          padding: 0;
          opacity: 1;
        }
      }
      .middle .media-previous-button,
      .middle .media-next-button {
        .svg-icon {
          width: var(--skip-size);
          height: var(--skip-size);
          opacity: 0.95;
        }
      }
      .media-previous-button {
        grid-area: 1/1;
      }
      #play {
        grid-area: 1/2;
      }
      .media-next-button {
        grid-area: 1/3;
      }
      &.mobile-actions {
        button {
          display: grid;
          place-items: center;
          padding: 0;
          color: inherit;
          border-radius: 12px;
          transition: transform 0.16s;
          touch-action: manipulation;
          &:active {
            transform: scale(0.92);
          }
          &:disabled {
            opacity: 0.35;
          }
        }
        .primary-action {
          width: var(--tap);
          height: var(--tap);
          .svg-icon {
            width: var(--skip-size);
            height: var(--skip-size);
            opacity: 0.95;
          }
        }
        #play {
          width: var(--play-tap);
          height: var(--play-tap);
          .svg-icon {
            width: var(--play-size);
            height: var(--play-size);
            opacity: 1;
          }
        }
        .secondary-action {
          width: var(--aux-tap);
          height: var(--aux-tap);
          opacity: 0.73;
          .svg-icon {
            width: var(--aux-size);
            height: var(--aux-size);
            opacity: 1;
          }
          &.active {
            opacity: 1;
          }
        }
        .media-queue-button {
          grid-column: 3;
        }
        .mode-caption {
          top: calc(50% + var(--aux-size) / 2 + 1px);
        }
      }
      .media-side-left .button-icon {
        grid-area: 2/1;
      }
      .media-queue-button {
        display: flex;
        grid-area: 2/2;
      }
      .media-side-right .button-icon:first-child {
        grid-area: 2/3;
      }
      .media-side-right .button-icon:not(:first-child) {
        display: none;
      }
      .media-side-left .button-icon,
      .media-side-right .button-icon,
      .middle .media-queue-button {
        min-width: var(--aux-tap);
        min-height: var(--aux-tap);
        .svg-icon {
          height: var(--aux-size);
          width: var(--aux-size);
          opacity: 0.73;
        }
        &.active .svg-icon {
          opacity: 1;
        }
        &.disabled {
          opacity: 0.35;
        }
      }
    }
  }
}

.lyrics-page.is-stacked,
.lyrics-page.tablet-split {
  --room: calc(var(--app-height, 100vh) - var(--safe-top) - var(--safe-bottom));
  --usable-width: calc(
    var(--app-width, 100vw) - var(--safe-left) - var(--safe-right)
  );
  --play-size: clamp(42px, 12vmin, 56px);
  --play-tap: clamp(68px, 18vmin, 84px);
  --skip-size: clamp(32px, 8.8vmin, 42px);
  --tap: clamp(56px, 14vmin, 72px);
  --aux-size: clamp(25px, 6.6vmin, 31px);
  --aux-tap: clamp(48px, 11vmin, 56px);
  .left-side {
    min-width: 0;
    box-sizing: border-box;
    .date {
      display: none;
    }
    .cover {
      margin: 0;
    }
    @include touchControls;
  }
  .back-button,
  .more-button,
  .language-button {
    position: fixed;
    top: calc(var(--safe-top) + 4px);
    width: 48px;
    height: 48px;
    display: grid;
    place-items: center;
    opacity: 0.9;
    color: var(--color-text);
    z-index: 300;
    .svg-icon {
      width: 24px;
      height: 24px;
      padding: 0;
    }
    button {
      width: 100%;
      height: 100%;
    }
  }
  .back-button {
    left: calc(var(--safe-left) + 8px);
    right: auto;
  }
  .more-button {
    right: calc(var(--safe-right) + 8px);
  }
  .language-button {
    right: calc(var(--safe-right) + 56px);
    font-weight: 600;
    font-size: 18px;
  }
}

.lyrics-page.is-stacked {
  display: block;
  overflow: hidden;
  .left-side {
    // 顶部入口、两排按钮和进度条优先占位，矮屏将剩余高度分配给封面。
    --lyrics-cover-size: min(
      82vw,
      calc(var(--usable-width) - 32px),
      max(130px, calc(var(--room) - 372px)),
      44vh
    );
    width: 100%;
    height: 100%;
    margin: 0;
    padding: 52px calc(var(--safe-right) + 16px) calc(var(--safe-bottom) + 16px)
      calc(var(--safe-left) + 16px);
    align-items: center;
    justify-content: flex-start;
    flex-direction: column;
    overflow-y: auto;
    > div {
      display: flex;
      flex-direction: column;
      align-items: center;
      width: min(100%, max(var(--lyrics-cover-size), 85vw), 36rem);
      margin: auto 0;
      gap: clamp(14px, 4.5vh, 48px);
    }
    .cover {
      --lyrics-cover-size: inherit;
      cursor: pointer;
    }
    .controls .subtitle .album {
      display: none;
    }
  }
  // 平板竖屏的三段留白由可用高度决定，左右边界沿用封面宽度。
  &.tablet-portrait {
    --cover-shadow: 0 9px 21px rgba(0, 0, 0, 0.24),
      0 1px 3px rgba(0, 0, 0, 0.14);
    --shadow-opacity: 0.38;
    --tablet-width: min(
      calc(var(--usable-width) * 0.72),
      calc(var(--room) * 0.5),
      max(158px, calc(var(--room) - 342px)),
      42rem
    );
    .lyrics-hero {
      box-shadow: var(--cover-shadow);
    }
    .back-button {
      opacity: 0.48;
      --pane-fade-opacity: 0.48;
      left: calc(var(--safe-left) + 8px);
      .svg-icon {
        width: 18px;
        height: 18px;
      }
    }
    .left-side {
      --lyrics-cover-size: var(--tablet-width);
      padding: clamp(16px, calc(var(--room) * 0.035), 54px)
        calc(var(--safe-right) + 16px)
        calc(var(--safe-bottom) + clamp(12px, calc(var(--room) * 0.024), 42px))
        calc(var(--safe-left) + 16px);
      > div {
        flex: 1 0 auto;
        width: min(100%, max(var(--tablet-width), min(320px, 100%)));
        gap: clamp(18px, calc(var(--room) * 0.053), 64px);
        margin: 0;
      }
      .cover {
        .cover-container,
        .cover-image ::v-deep .fade-image-layer {
          border-radius: clamp(9px, 1.5vw, 16px);
        }
        .cover-container {
          box-shadow: var(--cover-shadow);
        }
      }
      .controls {
        flex: 1 0 auto;
        .top-part .track-info {
          padding: 0 12px 0 0;
          .title,
          .subtitle {
            font-size: clamp(18px, 3.1vw, 24px);
            line-height: 1.23;
          }
          .title {
            font-weight: 600;
            opacity: 1;
          }
          .subtitle {
            font-weight: 400;
            margin-top: 2px;
            opacity: 0.66;
          }
        }
        .tablet-meta {
          display: flex;
          flex: none;
          margin-right: -8px;
          button {
            width: 46px;
            height: 48px;
            padding: 0;
            display: grid;
            place-items: center;
            color: inherit;
          }
          span {
            width: 29px;
            height: 29px;
            border-radius: 50%;
            display: grid;
            place-items: center;
            background: rgba(127, 127, 127, 0.24);
            transition: transform 0.18s, background 0.2s;
          }
          button:active span {
            transform: scale(0.89);
          }
          .tablet-favorite .svg-icon {
            width: 19px;
            height: 19px;
          }
          .tablet-favorite.active span {
            background: var(--color-text);
            color: var(--color-body-bg);
          }
          .tablet-more .svg-icon {
            width: 4px;
            height: 16px;
          }
        }
        .progress-bar {
          --progress-height: 7px;
          margin-top: clamp(5px, calc(var(--room) * 0.014), 19px);
          .slider {
            padding: 6px 0;
          }
          ::v-deep .vue-slider-rail {
            border-radius: 10px;
            height: var(--progress-height);
            opacity: 1;
            background-color: rgba(127, 127, 127, 0.3);
          }
          ::v-deep .vue-slider-process {
            border-radius: 10px;
            background-color: var(--color-text);
            opacity: 0.7;
          }
          .progress-time {
            opacity: 0.48;
            font-size: clamp(13px, 2vw, 16px);
            line-height: 1.4;
          }
        }
        .tablet-actions {
          width: min(100%, 51vw, 26rem);
          flex: 0 0 auto;
          align-self: center;
          margin-top: auto;
          padding-top: clamp(8px, calc(var(--room) * 0.018), 30px);
          row-gap: clamp(5px, calc(var(--room) * 0.05), 70px);
          button {
            color: inherit;
            padding: 0;
            display: grid;
            place-items: center;
            border-radius: 16px;
            transition: transform 0.16s, opacity 0.18s;
            touch-action: manipulation;
          }
          button:active {
            transform: scale(0.9);
          }
          button:disabled {
            opacity: 0.28;
          }
          .primary-action {
            width: min(100%, 88px);
            height: clamp(66px, calc(var(--room) * 0.091), 100px);
          }
          .secondary-action {
            width: min(100%, 76px);
            height: clamp(48px, calc(var(--room) * 0.069), 78px);
            opacity: 0.68;
          }
          .secondary-action.active {
            opacity: 1;
          }
          .svg-icon {
            opacity: 1;
          }
          .media-previous-button .svg-icon,
          .media-next-button .svg-icon {
            width: clamp(40px, 7vw, 54px);
            height: auto;
            aspect-ratio: 45/26;
          }
          #play .svg-icon {
            width: clamp(29px, 5vw, 39px);
            height: auto;
            aspect-ratio: 32/39;
          }
          .tablet-lyrics .svg-icon {
            width: 22px;
            height: 21px;
          }
          .tablet-mode .svg-icon {
            width: 24px;
            height: 23px;
          }
          .media-queue-button {
            grid-column: 3;
          }
          .media-queue-button .svg-icon {
            width: 22px;
            height: 17px;
          }
        }
      }
    }
    &[data-theme='dark'] .left-side .controls {
      .tablet-meta span {
        background: rgba(215, 235, 255, 0.19);
      }
      .tablet-meta .tablet-favorite.active span {
        background: #fff;
        color: #22577b;
      }
      .progress-bar ::v-deep .vue-slider-rail {
        background: rgba(210, 232, 255, 0.28);
      }
      .progress-bar ::v-deep .vue-slider-process {
        background: #e3f3ff;
      }
    }
  }
  &.wide-cover .left-side {
    --lyrics-cover-size: min(
      calc(var(--usable-width) * 0.39),
      max(120px, calc(var(--room) - 66px)),
      23rem
    );
    --play-size: clamp(38px, 11vmin, 52px);
    --play-tap: clamp(60px, 16vmin, 76px);
    --skip-size: clamp(30px, 8.5vmin, 40px);
    --tap: 54px;
    padding: 48px calc(var(--safe-right) + 18px) calc(var(--safe-bottom) + 8px)
      calc(var(--safe-left) + 18px);
    > div {
      display: grid;
      width: min(100%, 56rem);
      grid-template-columns: var(--lyrics-cover-size) minmax(0, 1fr);
      gap: clamp(14px, 5vw, 52px);
    }
    .controls {
      .progress-bar {
        margin-top: 6px;
      }
      .media-controls {
        margin-top: clamp(4px, 3vh, 16px);
        row-gap: clamp(2px, 2vh, 12px);
      }
      .top-part .track-info {
        padding-left: 0;
      }
    }
  }
  .right-side {
    width: 100%;
    height: 100%;
    margin: 0;
    display: flex;
    flex-direction: column;

    .lyrics-body {
      flex: 1 1 auto;
      min-height: 0;
      height: auto;
    }

    // 底部控制面板显示时为它让出高度，歌词区域不落在面板下面
    &.has-controls .lyrics-body {
      flex: 0 0 auto;
      height: calc(100% - max(var(--lyrics-controls-height), 9rem));
    }

    .lyrics-container {
      max-width: 100%;
      padding-left: 0;
    }
  }

  .lyric-topbar {
    display: flex;
  }

  .close-button {
    top: calc(var(--safe-top) + 0.5rem);
    right: auto;
    left: calc(var(--safe-left) + 0.5rem);
    // 与淡入动画的终值保持一致，动画移除时不会跳变
    --pane-fade-opacity: 0.88;
    opacity: 0.88;
  }

  .more-button {
    --pane-fade-opacity: 0.88;
  }
}

// 平板横屏保留并排歌词，控制区域和封面共享左栏尺寸。
.lyrics-page.tablet-split {
  padding: calc(var(--safe-top) + 52px) calc(var(--safe-right) + 4vw)
    calc(var(--safe-bottom) + 16px) calc(var(--safe-left) + 4vw);
  gap: clamp(28px, 5vw, 86px);
  .left-side {
    .date {
      display: block;
      position: fixed;
      top: calc(var(--safe-top) + 16px);
      left: 50%;
      transform: translateX(-50%);
      margin: 0;
      font-size: 18px;
    }
    --lyrics-cover-size: min(
      37vw,
      max(10rem, calc(var(--room) - 386px)),
      32rem
    );
    flex: 0 0 43%;
    margin: 0;
    justify-content: center;
    transition: none;
    > div {
      width: min(100%, max(22rem, var(--lyrics-cover-size)));
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: clamp(12px, 2.6vh, 30px);
    }
    .cover {
      --lyrics-cover-size: inherit;
    }
    .controls {
      .media-controls {
        margin-top: clamp(6px, 1.8vh, 24px);
        row-gap: clamp(5px, 1.4vh, 18px);
      }
      .progress-bar {
        margin-top: clamp(6px, 1.4vh, 16px);
      }
    }
  }
  .right-side {
    flex: 1 1 0;
    min-width: 0;
    margin: 0;
    .lyrics-container {
      padding: 0;
      max-width: none;
    }
  }
  &.no-lyric {
    justify-content: center;
    .left-side {
      transform: none;
      flex-basis: min(100%, 30rem);
    }
    .right-side {
      display: none;
    }
  }
  @media (max-height: 690px) {
    --play-size: 42px;
    --play-tap: 60px;
    --tap: 54px;
    --skip-size: 32px;
    --aux-size: 24px;
    --aux-tap: 48px;
    .left-side {
      --lyrics-cover-size: min(36vw, max(110px, calc(var(--room) - 318px)));
      > div {
        gap: 12px;
      }
      .controls .title {
        font-size: 20px;
      }
      .controls .subtitle {
        font-size: 15px;
      }
    }
  }
}

.close-button {
  position: fixed;
  top: 24px;
  right: 24px;
  z-index: 300;
  border-radius: 0.75rem;
  height: 44px;
  width: 44px;
  display: flex;
  justify-content: center;
  align-items: center;
  opacity: 0.28;
  transition: 0.2s;
  -webkit-app-region: no-drag;

  .svg-icon {
    color: var(--color-text);
    padding-top: 5px;
    height: 22px;
    width: 22px;
  }

  &:hover {
    background: var(--color-secondary-bg-for-transparent);
    opacity: 0.88;
  }
}

// 更多菜单的零尺寸锚点，避免 ContextMenu 的铺满根节点参与页面布局
.more-menu-anchor {
  position: absolute;
  top: 0;
  left: 0;
  width: 0;
  height: 0;
}

.more-button {
  position: fixed;
  top: calc(var(--safe-top) + 0.5rem);
  right: calc(var(--safe-right) + 0.5rem);
  z-index: 300;
  border-radius: 0.75rem;
  height: 44px;
  width: 44px;
  display: flex;
  justify-content: center;
  align-items: center;
  opacity: 0.88;
  transition: 0.2s;
  -webkit-app-region: no-drag;

  .svg-icon {
    color: var(--color-text);
    height: 22px;
    width: 22px;
  }

  &:hover {
    background: var(--color-secondary-bg-for-transparent);
  }
}

.lyrics-page.no-lyric {
  .left-side {
    transition: all 0.5s;
    transform: translateX(27vh);
    margin-right: 0;
  }
}

// 两段式布局没有左右分栏，无歌词时封面保持居中
.lyrics-page.is-stacked.no-lyric .left-side {
  transform: none;
  margin-right: 0;
}

.slide-up-enter-active,
.slide-up-leave-active {
  transition: all 0.4s;
}

.slide-up-enter,
.slide-up-leave-to

/* .fade-leave-active below version 2.1.8 */ {
  transform: translateY(100%);
}

.slide-fade-enter-active {
  transition: all 0.5s ease;
}

.slide-fade-leave-active {
  transition: all 0.5s cubic-bezier(0.2, 0.2, 0, 1);
}

.slide-fade-enter,
.slide-fade-leave-to {
  transform: translateX(27vh);
  opacity: 0;
}
</style>
