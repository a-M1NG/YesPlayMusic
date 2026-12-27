<template>
  <div ref="host" class="amll-background-host"></div>
</template>

<script>
import {
  BackgroundRender,
  MeshGradientRenderer,
} from '@applemusic-like-lyrics/core';

/**
 * AMLL 的动态背景组件，把专辑封面渲染成类似 Apple Music 的流动渐变。
 *
 * 背景渲染器自带动画循环，不需要逐帧驱动，只需在播放状态变化时同步暂停与恢复。
 *
 * 换封面时纹理与配色都要在渲染器内部重新计算，直接复用同一个渲染器会让画面跳变。
 * 这里维护两个渲染器：当前显示的那个继续绘制旧封面，新封面交给另一个渲染器在后台
 * 加载，等它就绪之后两张画布做透明度交叉过渡。过渡结束把两个渲染器的角色互换，
 * 上一次显示的渲染器留作下一次的备用实例，因此每次换歌都不会新建 WebGL 上下文。
 */
export default {
  name: 'AmllBackgroundRender',
  props: {
    /** 专辑封面链接 */
    album: {
      type: String,
      default: '',
    },
    /** 与播放状态分开，暂停时仍要显示新封面。 */
    visible: { type: Boolean, default: true },
    /** 是否正在播放 */
    playing: {
      type: Boolean,
      default: false,
    },
    /** 当前歌曲是否有歌词，渲染器会据此调整动态效果 */
    hasLyric: {
      type: Boolean,
      default: true,
    },
    /** 背景动画帧率 */
    fps: {
      type: Number,
      default: 30,
    },
    /** 背景渲染比例，数值越高越清晰，也越消耗性能 */
    renderScale: {
      type: Number,
      default: 0.5,
    },
  },
  watch: {
    album() {
      this.applyAlbum();
    },
    visible(visible) {
      if (!visible) {
        this.cancelLoad();
        this.active?.pause();
        this.standby?.pause();
        this.fades.forEach(animation => animation.pause());
        return;
      }
      // 等待父组件解除 display:none 后再读取画布尺寸。
      this.$nextTick(this.showBackground);
    },
    playing() {
      if (this.visible) this.syncPlayback();
    },
    hasLyric(hasLyric) {
      this.active?.setHasLyric(hasLyric);
      this.standby?.setHasLyric(hasLyric);
    },
    fps(fps) {
      this.active?.setFPS(fps);
      this.standby?.setFPS(fps);
    },
    renderScale(scale) {
      if (!this.visible) return;
      this.active?.setRenderScale(scale);
      this.standby?.setRenderScale(scale);
    },
  },
  created() {
    // 不让 Vue 递归观察 WebGL 实例和浏览器动画对象。
    this.active = null;
    this.standby = null;
    this.activeAlbum = '';
    this.loadingAlbum = '';
    this.incomingAlbum = '';
    this.albumRequestToken = 0;
    this.fades = [];
  },
  mounted() {
    this.showBackground();
  },
  beforeDestroy() {
    this.albumRequestToken++;
    for (const animation of this.fades) {
      animation.onfinish = null;
      animation.cancel();
    }
    this.fades = [];
    this.active?.dispose();
    this.standby?.dispose();
    this.active = null;
    this.standby = null;
  },
  methods: {
    /** 新建渲染器并挂到宿主节点，尺寸与帧率等设置随创建一起下发 */
    createRenderer() {
      const renderer = BackgroundRender.new(MeshGradientRenderer);
      const element = renderer.getElement();
      // 两个画布绝对定位叠放，正在显示的那个盖在上面
      element.style.position = 'absolute';
      element.style.top = '0';
      element.style.left = '0';
      element.style.zIndex = '1';
      element.style.opacity = '0';
      this.$refs.host.appendChild(element);

      renderer.setFPS(this.fps);
      renderer.setRenderScale(this.renderScale);
      renderer.setHasLyric(this.hasLyric);
      renderer.pause();
      return renderer;
    },
    showBackground() {
      if (!this.visible || this._isDestroyed) return;
      if (!this.active) this.active = this.createRenderer();
      else {
        this.active.setRenderScale(this.renderScale);
        this.standby?.setRenderScale(this.renderScale);
      }
      this.syncPlayback();
      if (this.incomingAlbum) {
        this.resumeRenderer(this.standby);
        this.fades.forEach(animation => animation.play());
      }
      this.applyAlbum();
    },
    /** 暂停时间不计入动画相位，避免恢复时图案突然跳动。 */
    resumeRenderer(renderer) {
      const gl = renderer.getRenderer();
      const now = performance.now();
      gl.lastFrameTime = now;
      gl.lastTickTime = now;
      renderer.resume();
    },
    syncPlayback() {
      if (!this.active) return;
      if (this.playing && this.activeAlbum) this.resumeRenderer(this.active);
      else this.active.pause();
    },
    cancelLoad() {
      if (!this.loadingAlbum) return;
      this.albumRequestToken++;
      this.loadingAlbum = '';
      // MeshGradientRenderer 会中止上一次 fetch，并让尚未完成的图像解码失效。
      // 只操作未显示的备用画布，保留正在显示的纹理。
      this.standby
        .setAlbum('')
        .catch(error => console.debug('[AMLL] cancel background', error));
    },
    async applyAlbum() {
      // 两层都可见时不替换纹理。过渡结束后直接读取最新的 album。
      if (!this.visible || !this.active || this.incomingAlbum) return;
      const album = this.album;
      if (!album || album === this.activeAlbum) {
        this.cancelLoad();
        return;
      }
      if (this.loadingAlbum === album) return;
      this.loadingAlbum = album;
      const token = ++this.albumRequestToken;
      if (!this.standby) this.standby = this.createRenderer();
      const incoming = this.standby;
      const gl = incoming.getRenderer();
      const previous = gl.lastImageData;
      try {
        // 同一渲染器再次调用 setAlbum 时会自动取消旧请求。
        await incoming.setAlbum(album);
        if (
          this._isDestroyed ||
          token !== this.albumRequestToken ||
          !this.visible ||
          this.album !== album
        )
          return;
        // core 在封面加载失败时也会完成 Promise。保留已有画面，避免显示旧纹理。
        if (!gl.lastImageData || gl.lastImageData === previous) return;
        this.crossfade(incoming, album);
      } catch (error) {
        console.debug('[AMLL] background album unavailable', error);
      } finally {
        if (token === this.albumRequestToken) this.loadingAlbum = '';
      }
    },
    crossfade(incoming, album) {
      this.incomingAlbum = album;
      // 可见但暂停时也让新画布完成内部纹理淡入，过渡结束后再停止绘制。
      this.resumeRenderer(incoming);
      const fade = (renderer, opacity) => {
        const element = renderer.getElement();
        const start = element.style.opacity;
        element.style.opacity = opacity;
        return element.animate([{ opacity: start }, { opacity }], {
          duration: 600,
          easing: 'ease',
        });
      };
      // 两层共享起点。隐藏时暂停进度，重新显示后从原有透明度继续。
      this.fades = [fade(incoming, '1'), fade(this.active, '0')];
      this.fades[0].onfinish = this.finishCrossfade;
    },
    finishCrossfade() {
      if (!this.incomingAlbum || this._isDestroyed) return;
      const outgoing = this.active;
      this.active = this.standby;
      this.standby = outgoing;
      this.activeAlbum = this.incomingAlbum;
      this.incomingAlbum = '';
      this.fades = [];
      this.active.getElement().style.zIndex = '1';
      outgoing.getElement().style.zIndex = '0';
      outgoing.pause();
      if (!this.visible || !this.playing) this.active.pause();
      this.applyAlbum();
    },
  },
};
</script>

<style lang="scss" scoped>
.amll-background-host {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 0;
  pointer-events: none;

  // 背景画布带有尺寸隔离（contain: strict），没有显式尺寸时高度会塌缩为 0
  ::v-deep canvas {
    display: block;
    width: 100%;
    height: 100%;
  }
}
</style>
