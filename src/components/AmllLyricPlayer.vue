<template>
  <div ref="host" class="amll-lyric-player-host" :style="hostStyle"></div>
</template>

<script>
import { LyricPlayer } from '@applemusic-like-lyrics/core';
import '@applemusic-like-lyrics/core/style.css';

/**
 * 鼠标移出歌词区域后多久自动翻回当前歌词行，单位为毫秒。
 *
 * 鼠标已经离开歌词区域，说明用户多半没有在细看歌词，等待时间不必太长。
 */
const MOUSE_LEAVE_RESUME_DELAY_MS = 3000;

/**
 * 最后一次滚动输入之后多久自动翻回当前歌词行，单位为毫秒。
 *
 * 用户可能停在某一行细看歌词，因此这个等待时间要比鼠标离开更长。
 */
const SCROLL_IDLE_RESUME_DELAY_MS = 10000;

/**
 * 位置由 JS 逐帧驱动时，歌词行容器要写的过渡列表。
 *
 * 取容器在关闭弹簧动画时的过渡列表去掉 transform，透明度与模糊的过渡保持原样。
 * 为什么必须去掉 transform，见 holdLineTransitions。
 */
const DIRECT_MOTION_LINE_TRANSITION =
  'opacity 0.4s ease, filter 0.4s ease, background-color 0.25s ease';

/**
 * 位置由 JS 逐帧驱动时，间奏圆点容器要写的过渡列表。
 *
 * 同样取圆点容器在关闭弹簧动画时的过渡列表去掉 transform。圆点容器的透明度由
 * 演出按时间算出、不经过过渡，因此这份列表里没有 opacity。
 */
const DIRECT_MOTION_DOTS_TRANSITION =
  'filter 0.25s, background-color 0.25s, box-shadow 0.25s';

/**
 * 归位补间的时长下限，单位为毫秒。
 *
 * 距离很短时也要让用户看出这是一次平移，不能一闪就到位。
 */
const RETURN_SCROLL_MIN_DURATION_MS = 260;

/**
 * 归位补间的时长上限，单位为毫秒。
 *
 * 距离再远也要在这个时长内走完，否则挡住歌词的时间过长。
 */
const RETURN_SCROLL_MAX_DURATION_MS = 700;

/**
 * 归位补间的基础时长，单位为毫秒。
 *
 * 每像素距离在这个基础之上再折算时长，见 RETURN_SCROLL_DURATION_PER_PX。
 */
const RETURN_SCROLL_BASE_DURATION_MS = 150;

/**
 * 每像素距离折算的时长，单位为毫秒。
 *
 * 滚动得越远需要走的距离越长，时长按这个系数随距离增长。
 */
const RETURN_SCROLL_DURATION_PER_PX = 0.16;

/**
 * 滚动输入监听的选项。
 *
 * 滚动输入监听只登记用户滚动过这个事实，不阻止默认行为；
 * AMLL 自己也在歌词层上听这些事件，声明成 passive 才不会让浏览器
 * 把合成线程上的滚动退回主线程。
 */
const PASSIVE_LISTENER_OPTIONS = { passive: true };

const SCROLL_EVENTS = ['wheel', 'touchstart', 'touchmove'];
const ENTRY_HOLD_FRAMES = 3;

function moving(spring) {
  return spring && !spring.arrived();
}

/**
 * AMLL 歌词播放组件在 Vue 2 下的封装。
 *
 * AMLL 的歌词组件本身与框架无关，只暴露一个元素和一组命令式接口，
 * 官方的 Vue 绑定只支持 Vue 3，因此这里直接封装核心组件。
 *
 * 播放进度不走响应式数据：AMLL 需要逐帧拿到高精度的进度，
 * 让父组件每帧更新一次数据会带动整个视图重新渲染，
 * 因此改为由本组件持有一个逐帧循环，每帧调用 timeSource 取得进度。
 */
export default {
  name: 'AmllLyricPlayer',
  props: {
    /** AMLL 歌词行数组，时间单位为毫秒 */
    lines: {
      type: Array,
      required: true,
    },
    /** 返回当前播放进度（毫秒）的函数 */
    timeSource: {
      type: Function,
      required: true,
    },
    /** 是否正在播放 */
    playing: {
      type: Boolean,
      default: false,
    },
    /** 是否停用组件，停用后不再逐帧更新动画，用于歌词页面被隐藏时省下开销 */
    disabled: {
      type: Boolean,
      default: false,
    },
    /** 歌词页是否处于整页关闭状态，用于区分整页关闭与最小化一类的隐藏 */
    pageClosed: {
      type: Boolean,
      default: false,
    },
    fps: {
      type: Number,
      default: 60,
    },
    /** 目标歌词行的垂直对齐方式 */
    alignAnchor: {
      type: String,
      default: 'center',
    },
    /** 目标歌词行在组件高度上的对齐比例 */
    alignPosition: {
      type: Number,
      default: 0.5,
    },
    /** 是否启用弹簧动画 */
    enableSpring: {
      type: Boolean,
      default: true,
    },
    /** 是否模糊非当前歌词行 */
    enableBlur: {
      type: Boolean,
      default: true,
    },
    /** 是否缩放非当前歌词行 */
    enableScale: {
      type: Boolean,
      default: true,
    },
    /** 是否隐藏已经播放过的歌词行 */
    hidePassedLines: {
      type: Boolean,
      default: false,
    },
    /** 逐字动画的渐变宽度，以歌词字体大小的倍数为单位 */
    wordFadeWidth: {
      type: Number,
      default: 0.5,
    },
    /** 歌词字体大小（像素），为 0 时使用 AMLL 的默认字号 */
    fontSize: {
      type: Number,
      default: 0,
    },
  },
  computed: {
    hostStyle() {
      return this.fontSize > 0
        ? { '--amll-lp-font-size': `${this.fontSize}px` }
        : {};
    },
  },
  watch: {
    lines() {
      this.cleanupManualScroll();
      this.needsLines = true;
      if (!this.lines.length) this.stopFrameLoop();
      if (!this.disabled && this.player) this.rebuildLayout();
    },
    playing() {
      if (!this.disabled) this.syncPlayback();
    },
    fps() {
      this.lastFrameTime = -1;
    },
    alignAnchor(value) {
      this.player?.setAlignAnchor(value);
      this.updateAlignment();
    },
    alignPosition(value) {
      this.player?.setAlignPosition(value);
      this.updateAlignment();
    },
    enableSpring(value) {
      this.setOption('setEnableSpring', value);
    },
    enableBlur(value) {
      this.setOption('setEnableBlur', value && !this.blurSuspended);
    },
    enableScale(value) {
      this.setOption('setEnableScale', value);
    },
    hidePassedLines(value) {
      this.setOption('setHidePassedLines', value);
    },
    wordFadeWidth(value) {
      this.setOption('setWordFadeWidth', value);
    },
    fontSize() {
      // 新字号写入宿主后才能重新测量行宽、行高与遮罩。
      this.needsRebuild = true;
      this.$nextTick(() => {
        if (!this.disabled && this.player && this.needsRebuild) {
          this.player.onResize();
          this.rebuildLayout();
        }
      });
    },
    pageClosed(closed) {
      // 先最小化再关闭时，disabled 可能一直为 true。
      if (closed) this.needsRebuild = true;
    },
    disabled(disabled) {
      if (disabled) {
        this.cleanupManualScroll();
        if (this.pageClosed) this.needsRebuild = true;
        this.stopFrameLoop();
      } else if (this.player) {
        this.enablePlayer();
      }
    },
  },
  created() {
    // 高频状态和 AMLL 实例放在 Vue 2 响应式数据之外。
    this.player = null;
    this.frameId = 0;
    this.lastFrameTime = -1;
    this.nextFrameTime = 0;
    this.frameNumber = 0;
    this.lastPushedTime = -1;
    this.seekRequested = false;
    this.pausedInterludeKey = '';
    this.needsLines = true;
    this.needsRebuild = false;
    this.pendingOptions = new Map();
    this.mountedGroups = new Set();
    this.heldElements = new Map();
    this.directMotion = false;
    this.transitionWrite = null;
    this.manualScrolled = false;
    this.blurSuspended = false;
    this.blurDirty = false;
    this.entryHoldUntil = 0;
    this.mouseLeaveResumeTimer = 0;
    this.scrollIdleResumeTimer = 0;
    this.returnScroll = null;
  },
  mounted() {
    const player = new LyricPlayer();
    this.player = player;
    const host = this.$refs.host;
    host.appendChild(player.getElement());
    player.setAlignAnchor(this.alignAnchor);
    player.setAlignPosition(this.alignPosition);
    player.setEnableSpring(this.enableSpring);
    player.setEnableBlur(this.enableBlur);
    player.setEnableScale(this.enableScale);
    player.setHidePassedLines(this.hidePassedLines);
    player.setWordFadeWidth(this.wordFadeWidth);

    player.addEventListener('line-click', this.handleLineClick);
    player.addEventListener('line-contextmenu', this.handleLineContextMenu);
    this.touchHover = window.matchMedia?.('(pointer: coarse), (hover: none)');
    this.touchHover?.addEventListener?.('change', this.invalidateLayout);
    player.onLayoutInvalidated = this.invalidateLayout;
    player.onGroupMounted = this.onGroupMounted;
    player.onGroupUnmounted = this.onGroupUnmounted;
    if (!player.supportsFrameInvalidation) this.observeLegacyPlayer(player);

    for (const event of SCROLL_EVENTS) {
      host.addEventListener(
        event,
        this.handleScrollInput,
        PASSIVE_LISTENER_OPTIONS
      );
    }
    host.addEventListener('mouseenter', this.handleHostMouseEnter);
    host.addEventListener('mouseleave', this.handleHostMouseLeave);
    // 抬起手指或中断触摸时，检查当前是否仍在浏览歌词
    host.addEventListener(
      'touchend',
      this.handleScrollRelease,
      PASSIVE_LISTENER_OPTIONS
    );
    host.addEventListener(
      'touchcancel',
      this.handleScrollRelease,
      PASSIVE_LISTENER_OPTIONS
    );

    window.addEventListener('ypm-lyric-seek', this.requestSeek);
    window.addEventListener('resize', this.startFrameLoop);
    if (!this.disabled) this.enablePlayer();
  },
  beforeDestroy() {
    const host = this.$refs.host;
    for (const event of SCROLL_EVENTS)
      host.removeEventListener(event, this.handleScrollInput);
    host.removeEventListener('mouseenter', this.handleHostMouseEnter);
    host.removeEventListener('mouseleave', this.handleHostMouseLeave);
    host.removeEventListener('touchend', this.handleScrollRelease);
    host.removeEventListener('touchcancel', this.handleScrollRelease);
    window.removeEventListener('ypm-lyric-seek', this.requestSeek);
    window.removeEventListener('resize', this.startFrameLoop);
    this.touchHover?.removeEventListener?.('change', this.invalidateLayout);
    this.legacyResize?.disconnect();
    this.legacyMounts?.disconnect();
    this.cleanupManualScroll();
    this.stopFrameLoop();
    const player = this.player;
    this.player = null;
    if (player) {
      player.onLayoutInvalidated = null;
      player.onGroupMounted = null;
      player.onGroupUnmounted = null;
      player.dispose();
    }
    this.mountedGroups.clear();
    this.heldElements.clear();
    this.transitionWrite = null;
  },
  methods: {
    getCurrentTime() {
      return Math.max(0, Math.round(Number(this.timeSource()) || 0));
    },
    // 未应用项目补丁的 AMLL 没有挂载和排版通知，沿用它自己的全局时间变量。
    // 这里只观察播放器直属子节点与尺寸，正常播放期间无需逐帧查询 DOM。
    observeLegacyPlayer(player) {
      const root = player.getElement();
      this.legacyResize = new ResizeObserver(this.invalidateLayout);
      this.legacyResize.observe(root);
      this.legacyMounts = new MutationObserver(records => {
        for (const record of records) {
          for (const el of record.removedNodes) {
            if (this.mountedGroups.has(el)) this.onGroupUnmounted(el);
          }
          for (const el of record.addedNodes) {
            if (
              el.parentElement === root &&
              player.lyricGroupElementMap?.has(el)
            ) {
              this.onGroupMounted(el);
            }
          }
        }
      });
      this.legacyMounts.observe(root, { childList: true });
    },
    invalidateLayout() {
      this.blurDirty = true;
      this.startFrameLoop();
    },
    // 触屏点按后 :hover 可能持续命中。只在排版或挂载变化时恢复可见行的模糊，
    // 主行和伴唱行都写自己的值，避免继承容器上的滤镜后重复模糊。
    syncHoverBlurFilters() {
      if (!this.blurDirty) return;
      this.blurDirty = false;
      if (!this.touchHover?.matches) return;
      const sync = node => {
        if (!node) return;
        const value = node.style.filter || 'none';
        if (node.style.getPropertyValue('--amll-line-filter') !== value) {
          node.style.setProperty('--amll-line-filter', value);
        }
      };
      for (const element of this.mountedGroups) {
        sync(element);
        const group = this.player.lyricGroupElementMap.get(element);
        sync(group?.mainLine?.getElement());
        sync(group?.bgLine?.getElement());
      }
    },
    setOption(method, value) {
      if (this.disabled) {
        this.pendingOptions.set(method, value);
        return;
      }
      this.player?.[method](value);
      this.invalidateLayout();
    },
    updateAlignment() {
      if (!this.player || this.disabled) return;
      this.player.calcLayout('config-change');
      this.startFrameLoop();
    },
    enablePlayer() {
      const player = this.player;
      for (const [method, value] of this.pendingOptions) player[method](value);
      this.pendingOptions.clear();
      player.onResize();
      if (this.needsLines || this.needsRebuild) this.rebuildLayout();
      else player.calcLayout('resize');
      this.syncPlayback();
    },
    syncPlayback() {
      const player = this.player;
      if (!player) return;
      this.lastFrameTime = -1;
      this.lastPushedTime = -1;
      this.pausedInterludeKey = '';
      if (this.playing) player.resume();
      else player.pause();
      this.startFrameLoop();
    },
    rebuildLayout() {
      const player = this.player;
      this.entryHoldUntil = 0;
      this.cleanupManualScroll();
      for (const el of this.mountedGroups) this.legacyResize?.unobserve(el);
      this.mountedGroups.clear();
      for (const [element, held] of this.heldElements)
        element.style.transition = held.previous;
      this.heldElements.clear();
      this.transitionWrite = null;
      this.directMotion = false;
      this.pausedInterludeKey = '';
      this.lastFrameTime = -1;
      this.lastPushedTime = -1;
      this.needsRebuild = false;
      // setLyricLines 与 rebuildLyricView 均已在内部执行 update(0)。
      const time = this.getCurrentTime();
      if (this.needsLines) player.setLyricLines(this.lines, time);
      else player.rebuildLyricView(time);
      this.needsLines = false;
      if (!this.lines.length) return;
      this.holdTransition(
        player.interludeDots.getElement(),
        DIRECT_MOTION_DOTS_TRANSITION,
        ENTRY_HOLD_FRAMES
      );
      this.startFrameLoop();
    },
    // Hero 动画开始前，面板已经由 enablePlayer 建好歌词行。在原有行上定位，
    // 让首次显示和随后进入视口的行共享延长的入位保护时间。
    alignForHero(frames) {
      const player = this.player;
      if (!player || this.disabled || !this.lines.length) return;
      this.entryHoldUntil = this.frameNumber + frames;
      for (const el of this.mountedGroups) {
        this.holdTransition(el, DIRECT_MOTION_LINE_TRANSITION, frames);
      }
      this.holdTransition(
        player.interludeDots.getElement(),
        DIRECT_MOTION_DOTS_TRANSITION,
        frames
      );
      player.setEnableSpring(false);
      player.setCurrentTime(this.getCurrentTime(), true);
      this.lastPushedTime = -1;
      this.pausedInterludeKey = '';
      this.holdLineTransitions(player, false);
      player.update(0);
      this.syncHoverBlurFilters();
      this.startFrameLoop();
    },
    requestSeek() {
      // 外部进度条和媒体快捷键也会跳转，结束尚未完成的归位，避免覆盖新位置。
      this.cleanupManualScroll();
      this.seekRequested = true;
      this.startFrameLoop();
    },
    startFrameLoop() {
      if (this.frameId || !this.player || this.disabled || !this.lines.length)
        return;
      this.lastFrameTime = -1;
      this.frameId = requestAnimationFrame(this.handleFrame);
    },
    stopFrameLoop() {
      if (this.frameId) cancelAnimationFrame(this.frameId);
      this.frameId = 0;
    },
    // arrived() 同时检查速度、加速度和延迟执行的目标，不能用固定时长截断切行动画。
    hasPendingMotion(player) {
      if (!(player.getEnableSpring?.() ?? this.enableSpring)) return false;
      const dots = player.interludeDots;
      if (dots.phase !== 'idle' && moving(dots.posY)) return true;
      if (moving(player.bottomLine?.lineTransforms.posY)) return true;
      for (const group of player.currentLyricGroups) {
        if (
          moving(group.posY) ||
          moving(group.bgSlideY) ||
          moving(group.mainLine?.lineTransforms.scale) ||
          moving(group.bgLine?.lineTransforms.scale)
        )
          return true;
      }
      return false;
    },
    handleFrame(frameTime) {
      const player = this.player;
      if (!player || this.disabled || !this.lines.length) {
        this.stopFrameLoop();
        return;
      }
      const directMotion = Boolean(
        player.scrollEngine?.isInteracting || this.returnScroll
      );
      const interval = 1000 / Math.max(1, this.fps);
      const first = this.lastFrameTime === -1;
      const seek = this.seekRequested;
      if (
        !first &&
        !seek &&
        !directMotion &&
        frameTime + 1 < this.nextFrameTime
      ) {
        this.frameId = requestAnimationFrame(this.handleFrame);
        return;
      }
      // 以目标时刻累计间隔，避免在 144 Hz 屏幕上将 60 FPS 取整到 48 FPS。
      this.nextFrameTime =
        first ||
        seek ||
        directMotion ||
        frameTime - this.nextFrameTime >= interval
          ? frameTime + interval
          : this.nextFrameTime + interval;
      const delta = first ? 0 : frameTime - this.lastFrameTime;
      this.lastFrameTime = frameTime;
      this.seekRequested = false;
      // 仅在真正更新的帧取样。暂停时，跳转和播放状态变化会主动唤醒。
      if (this.playing || seek || this.lastPushedTime < 0) {
        const time = this.getCurrentTime();
        if (this.playing || time !== this.lastPushedTime) {
          player.setCurrentTime(time, seek && time !== this.lastPushedTime);
          this.lastPushedTime = time;
        }
        // 先推送时间再读取快照，跳转进入间奏的第一帧就能同步圆点。
        if (!this.playing)
          this.syncPausedInterlude(
            player,
            player.timelineController.getSnapshot().activeInterlude,
            time
          );
      }
      // 归位计算覆盖 setCurrentTime 产生的逐行延迟，最后一帧仍然保护位移。
      const tween = this.returnScroll;
      if (tween) {
        const progress = Math.max(
          0,
          Math.min(1, (frameTime - tween.startedAt) / tween.duration)
        );
        const eased = progress * progress * (3 - 2 * progress);
        player.scrollEngine.offset = tween.offset * (1 - eased);
        player.calcLayout('continuous-scroll');
        if (progress >= 1) {
          this.returnScroll = null;
          // 已经回到当前播放行，恢复手动滚动期间关闭的模糊
          this.setBlurSuspended(false);
        }
      }
      this.holdLineTransitions(player, directMotion);
      player.update(delta);
      // 未打补丁的核心不报告焦点变化，仅在绘制期间兼容其原有同步周期。
      if (
        this.legacyMounts &&
        this.touchHover?.matches &&
        (!this.lastBlurCheck || frameTime - this.lastBlurCheck >= 80)
      ) {
        this.lastBlurCheck = frameTime;
        this.blurDirty = true;
      }
      this.syncHoverBlurFilters();
      this.frameNumber += 1;
      // CSS 过渡和词级动画由浏览器驱动。暂停后等待物理运动、入位保护与归位结束即可休眠。
      this.frameId =
        this.playing ||
        directMotion ||
        this.heldElements.size ||
        this.seekRequested ||
        this.hasPendingMotion(player)
          ? requestAnimationFrame(this.handleFrame)
          : 0;
    },
    syncPausedInterlude(player, interlude, time) {
      if (!interlude) {
        this.pausedInterludeKey = '';
        return;
      }
      const key = [time, interlude.startTime, interlude.endTime].join('|');
      if (key === this.pausedInterludeKey) return;
      this.pausedInterludeKey = key;
      player.interludeDots.clearInterlude(true);
      player.calcLayout('playback-tick');
    },
    // core 在 insertBefore 之前通知。先移除位移过渡，避免初次定位从顶部滑入；
    // 透明度、模糊和背景色仍按原来的时长过渡。
    onGroupMounted(element) {
      this.blurDirty = true;
      this.mountedGroups.add(element);
      this.legacyResize?.observe(element);
      this.holdTransition(
        element,
        DIRECT_MOTION_LINE_TRANSITION,
        Math.max(ENTRY_HOLD_FRAMES, this.entryHoldUntil - this.frameNumber)
      );
      this.startFrameLoop();
    },
    onGroupUnmounted(element) {
      this.mountedGroups.delete(element);
      this.legacyResize?.unobserve(element);
      const held = this.heldElements.get(element);
      if (held) element.style.transition = held.previous;
      this.heldElements.delete(element);
    },
    holdTransition(element, transition, frames = 0) {
      const held = this.heldElements.get(element);
      if (held) {
        held.until = Math.max(held.until, this.frameNumber + frames);
        return;
      }
      this.heldElements.set(element, {
        previous: element.style.transition,
        until: this.frameNumber + frames,
      });
      if (element.style.transition !== transition) {
        element.style.transition = transition;
        if (element.isConnected) this.transitionWrite = element;
      }
    },
    holdLineTransitions(player, directMotion) {
      // 滚动开始时保护已挂载的行，后续进出的行由挂载通知处理。
      if (directMotion && !this.directMotion) {
        for (const element of this.mountedGroups)
          this.holdTransition(element, DIRECT_MOTION_LINE_TRANSITION);
        this.holdTransition(
          player.interludeDots.getElement(),
          DIRECT_MOTION_DOTS_TRANSITION
        );
      }
      if (this.legacyMounts && directMotion) {
        // 原版核心逐帧替换圆点容器的 style，滚动期间需要补回被清除的过渡。
        const dots = player.interludeDots.getElement();
        if (!dots.style.transition) {
          dots.style.transition = DIRECT_MOTION_DOTS_TRANSITION;
          this.transitionWrite = dots;
        }
      }
      this.directMotion = directMotion;
      if (!directMotion && this.heldElements.size) {
        for (const [element, held] of this.heldElements) {
          if (this.frameNumber < held.until) continue;
          if (element.style.transition !== held.previous) {
            element.style.transition = held.previous;
            if (element.isConnected) this.transitionWrite = element;
          }
          this.heldElements.delete(element);
        }
      }
      // 让交还过渡后的起点采用当前位移。一次批量修改只需要一次样式刷新。
      if (this.transitionWrite) {
        if (this.transitionWrite.isConnected) this.transitionWrite.offsetHeight;
        this.transitionWrite = null;
      }
    },
    handleLineClick(event) {
      // 点击歌词行会触发 Seek，AMLL 自己会回到当前行，这里的手动滚动状态随即失效
      this.cleanupManualScroll();
      const payload = {
        lineIndex: event.lineIndex,
        line: event.line.getLine(),
      };
      // 双击会先触发两次 click，第二次的 detail 为 2
      this.$emit(event.detail >= 2 ? 'line-dblclick' : 'line-click', payload);
    },
    handleLineContextMenu(event) {
      // 由使用方弹出自带的菜单，因此这里不再显示浏览器默认菜单
      event.preventDefault();
      this.$emit('line-contextmenu', {
        lineIndex: event.lineIndex,
        line: event.line.getLine(),
        nativeEvent: event,
      });
    },
    /**
     * 滚轮或触摸滑动时登记手动滚动，并重置滚动静止定时器。
     *
     * AMLL 只在当前播放行发生变化、该行仍在渲染范围内、且滚动结束已超过
     * 500 毫秒时才恢复自动对齐，用户滚得太远就再也回不到正在播放的那一行，
     * 因此这里自己安排一次回归。
     */
    handleScrollInput(event) {
      this.startFrameLoop();
      // 用户重新滚动，正在进行的归位补间到此为止
      const returning = this.returnScroll !== null;
      if (returning) this.cancelReturnScroll();
      // 补间期间焦点已经切回当前播放行、挂起标记也被清掉，用户重新滚动要把它设回来，
      // 免得播放换行时视图自己走掉。滚轮路径 AMLL 自己会设，触摸路径要等移动超过
      // 10 像素才设，这里补上
      if (returning) this.player.scrollState.isAutoAlignSuspended = true;
      // 滚动输入发生说明指针已经落在歌词区域里，鼠标离开的倒计时不再成立
      this.clearMouseLeaveResumeTimer();
      this.manualScrolled = true;
      // 单纯按下不算拖动，手指真正移动后才临时去掉模糊
      if (event && event.type === 'touchmove') this.setBlurSuspended(true);
      this.clearScrollIdleResumeTimer();
      this.scrollIdleResumeTimer = window.setTimeout(
        this.handleScrollIdleResumeTimer,
        SCROLL_IDLE_RESUME_DELAY_MS
      );
    },
    /**
     * 手指离开歌词区域。手动滚动的浏览状态还没结束，先保持模糊关闭；
     * 等自动归位回当前播放行后再恢复，避免用户还在翻阅其他歌词时就被模糊。
     */
    handleScrollRelease() {
      if (!this.manualScrolled) this.setBlurSuspended(false);
    },
    /**
     * 拖动歌词查看时临时关闭模糊，归位后恢复。
     * 只在状态变化时调用播放器，避免每次触摸都触发一次排版。
     */
    setBlurSuspended(suspended) {
      if (this.blurSuspended === suspended) return;
      this.blurSuspended = suspended;
      this.setOption('setEnableBlur', this.enableBlur && !suspended);
    },
    /** 指针进入歌词区域说明用户可能正在看歌词，取消鼠标离开后的回归 */
    handleHostMouseEnter() {
      this.clearMouseLeaveResumeTimer();
    },
    /** 指针离开歌词区域后开始倒计时，超时仍没有回来就翻回当前行 */
    handleHostMouseLeave() {
      this.clearMouseLeaveResumeTimer();
      if (!this.manualScrolled) return;
      this.mouseLeaveResumeTimer = window.setTimeout(
        this.handleMouseLeaveResumeTimer,
        MOUSE_LEAVE_RESUME_DELAY_MS
      );
    },
    /** 鼠标离开歌词区域已超过等待时长，回到当前播放行 */
    handleMouseLeaveResumeTimer() {
      this.mouseLeaveResumeTimer = 0;
      this.resumeAutoAlign();
    },
    /** 最后一次滚动输入之后已超过等待时长，回到当前播放行 */
    handleScrollIdleResumeTimer() {
      this.scrollIdleResumeTimer = 0;
      this.resumeAutoAlign();
    },
    /**
     * 把视图翻回正在播放的那一行。
     *
     * 用户滚动留下的偏移量记在滚动引擎上，AMLL 的排版再按这个偏移把整层歌词
     * 一起平移，因此归位就是把这个偏移补间回零。排版理由取连续滚动，
     * 它关掉逐行延迟并让每行的位置当帧落到算出的值上，全部歌词行拿到的是
     * 同一个纵向平移量，行与行之间不会错位，两种弹簧模式也走同一条路径。
     */
    resumeAutoAlign() {
      this.clearMouseLeaveResumeTimer();
      this.clearScrollIdleResumeTimer();
      if (!this.manualScrolled) return;
      this.manualScrolled = false;
      if (!this.player || this.lines.length === 0) {
        this.setBlurSuspended(false);
        return;
      }
      // 用户滚了又滚回原位，没有可走的距离，不必重算排版
      if (Math.abs(this.player.scrollEngine.offset) < 1) {
        this.setBlurSuspended(false);
        return;
      }
      // 归位补间走完后才恢复模糊，见 handleFrame 与 cancelReturnScroll
      this.startReturnScroll();
    },
    /**
     * 开始一次归位补间。
     *
     * 偏移量每减一像素整层歌词就下移一像素，补到零歌词行就回到当前播放行。
     * 补间的起点由归位后的落位反推：先按目标排版算一次落位，它与当前落位的
     * 差值就是视图此刻的偏移。这两次排版计算之间不调用 update，结果没有写进 DOM，
     * 画面仍然停在原处。
     *
     * 补间只在这里建立状态，逐帧推进交给帧循环（见 handleFrame）：独立注册的
     * 帧回调与帧循环的先后次序不确定，排在帧循环之后时那一帧写进 DOM 的会是
     * 播放排版的逐行延迟目标，交给帧循环推进才能保证每帧先算补间再写 DOM。
     */
    startReturnScroll() {
      this.startFrameLoop();
      const player = this.player;
      const scrollEngine = player?.scrollEngine;
      const index = player?.timelineController?.getSnapshot?.().scrollToIndex;
      const group = player?.currentLyricGroups?.[index];
      if (!scrollEngine || !group) {
        this.player.resetScroll();
        this.player.calcLayout('playback-tick');
        this.setBlurSuspended(false);
        return;
      }
      const startY = group.posY.getCurrentPosition();
      player.resetScroll();
      player.calcLayout('continuous-scroll');
      const endY = group.posY.getCurrentPosition();
      const startOffset = endY - startY;
      if (Math.abs(startOffset) < 1) {
        this.setBlurSuspended(false);
        return;
      }
      // 按反推出的偏移重写一次，起点与画面上的位置一致
      scrollEngine.offset = startOffset;
      player.calcLayout('continuous-scroll');
      this.returnScroll = {
        offset: startOffset,
        startedAt: performance.now(),
        duration: Math.min(
          RETURN_SCROLL_MAX_DURATION_MS,
          Math.max(
            RETURN_SCROLL_MIN_DURATION_MS,
            RETURN_SCROLL_BASE_DURATION_MS +
              Math.abs(startOffset) * RETURN_SCROLL_DURATION_PER_PX
          )
        ),
      };
    },
    /**
     * 取消正在进行的归位补间。
     *
     * 偏移留在取消时的位置上，AMLL 接着这个偏移处理后续的滚动输入，画面不会回跳。
     */
    cancelReturnScroll() {
      this.returnScroll = null;
      // 补间被新输入打断时也交还模糊状态，下一次触摸会按新的拖动重新关闭
      this.setBlurSuspended(false);
    },
    /**
     * 清掉两个等待定时器并复位手动滚动标记。
     *
     * 歌词批次更新、点击歌词行跳转、歌词页隐藏、组件销毁这些时机下，手动滚动状态
     * 都已经失效，正在进行的归位补间也要停下；补间被打断时视图停在半路，
     * 此时把滚动偏移交回自动归位。resetScroll 只改滚动状态与挂起标记、不做排版计算，
     * 宿主不可见时调用也安全。
     */
    cleanupManualScroll() {
      const returning = this.returnScroll !== null;
      this.clearMouseLeaveResumeTimer();
      this.clearScrollIdleResumeTimer();
      this.cancelReturnScroll();
      if (returning) this.player?.resetScroll();
      this.manualScrolled = false;
      this.setBlurSuspended(false);
    },
    clearMouseLeaveResumeTimer() {
      if (!this.mouseLeaveResumeTimer) return;
      clearTimeout(this.mouseLeaveResumeTimer);
      this.mouseLeaveResumeTimer = 0;
    },
    clearScrollIdleResumeTimer() {
      if (!this.scrollIdleResumeTimer) return;
      clearTimeout(this.scrollIdleResumeTimer);
      this.scrollIdleResumeTimer = 0;
    },
  },
};
</script>

<style lang="scss" scoped>
.amll-lyric-player-host {
  width: 100%;
  height: 100%;

  ::v-deep .amll-lyric-player {
    // AMLL 默认把歌词层以叠加混合的方式压在动态背景上，
    // 这里改用普通混合并跟随主题文字颜色，让歌词在任意背景与主题下都清晰可读
    mix-blend-mode: normal;
    --amll-lp-color: var(--color-text);
    // 触摸设备上 hover 会粘在最后触碰的歌词行上，去掉行底色，只保留当前行样式
    --amll-lp-hover-bg-color: transparent;

    // 非当前行的默认外观只做模糊，明度与当前行一样，当前行因此不够突出。
    // 这里把非当前行一并压暗，当前行保持全亮。
    // 过渡必须声明在不区分当前行的选择器上：写在非当前行那一侧会让进入当前行时
    // 没有透明度过渡，并且会把 AMLL 自己的遮罩变量过渡整条替换掉，
    // 于是退出当前行时明暗瞬间跌落，行与行之间的切换显得生硬
    [class*='lyricLine']:not([class*='Wrapper']) {
      // core 已经卸下渲染范围外的歌词。剩余的预加载行需要真实行高，
      // 避免 Chromium 使用离屏占位高度后在同一帧再次触发 ResizeObserver。
      content-visibility: visible;
      transition: box-shadow 0.25s, opacity 0.4s ease-out,
        --bright-mask-alpha var(--mask-alpha-duration, 0.45s) ease-out,
        --dark-mask-alpha var(--mask-alpha-duration, 0.45s) ease-out;

      &:not([class*='active']) {
        opacity: 0.35;
      }
    }

    // 关闭弹簧动画后，AMLL 改用 transition 播放歌词行的缩放与位移，
    // 上面那份过渡列表里没有 transform，会把这一份过渡整条顶替掉，
    // 暂停与恢复时的缩放因此失去过渡直接跳变，这里按该模式补全
    &[class*='disableSpring'] [class*='lyricLine']:not([class*='Wrapper']) {
      transition: box-shadow 0.25s, opacity 0.4s ease-out, filter 0.25s,
        transform 0.5s, background-color 0.25s,
        --bright-mask-alpha var(--mask-alpha-duration, 0.45s) ease-out,
        --dark-mask-alpha var(--mask-alpha-duration, 0.45s) ease-out;
    }

    // 缩放作用在主行上（见 AMLL core 的补丁），上面那份过渡盖不到主行，
    // 关闭弹簧动画时主行的缩放会一步跳到位，这里按同样的时长补上
    &[class*='disableSpring'] [class*='lyricMainLine'] {
      transition: transform 0.5s;
    }

    // 同一个模式的兜底过渡会把歌词组的过渡整条替换成不含 opacity 的一份，
    // 当前行的明暗变化因此瞬间完成，逐行歌词的行间切换显得生硬，
    // 这里补回透明度与模糊的过渡，同时保留位移的过渡
    &[class*='disableSpring'] [class*='lyricLineWrapper'] {
      transition: opacity 0.4s ease, filter 0.4s ease,
        background-color 0.25s ease, transform 0.5s;
    }
  }

  // 触摸设备上的 :hover 会粘在歌词区域，AMLL 自带规则会把 filter 强制改成
  // unset；用同步过来的内联 filter 覆盖，拖动或点按后非当前行仍然模糊
  @media (pointer: coarse), (hover: none) {
    ::v-deep .amll-lyric-player:hover [class*='lyricLineWrapper'],
    ::v-deep .amll-lyric-player:hover [class*='lyricLine'] {
      filter: var(--amll-line-filter, unset) !important;
    }
  }
}
</style>
