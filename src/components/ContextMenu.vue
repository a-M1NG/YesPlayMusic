<template>
  <div ref="contextMenu" class="context-menu">
    <!-- 全屏透明遮罩：点击只关闭菜单，事件不会落到下层内容 -->
    <div
      v-if="showMenu"
      class="context-menu-mask"
      @mousedown.prevent
      @touchstart.stop.prevent="handleMaskTouchStart"
      @click.stop="handleMaskClick"
      @contextmenu.stop.prevent
    ></div>
    <div
      v-if="showMenu"
      ref="menu"
      class="menu"
      tabindex="-1"
      :style="{ top: top, left: left }"
      @blur="closeMenu"
      @click="closeMenu"
    >
      <slot></slot>
    </div>
  </div>
</template>

<script>
import { mapState } from 'vuex';

// 菜单刚由长按打开时，手指离开可能补发一次点击，短暂忽略遮罩点击
const MASK_GUARD_DURATION = 300;

export default {
  name: 'ContextMenu',
  data() {
    return {
      showMenu: false,
      top: '0px',
      left: '0px',
      openedAt: 0,
    };
  },
  computed: {
    ...mapState(['player']),
  },
  methods: {
    setMenu(top, left) {
      const menu = this.$refs.menu;
      const margin = 12;
      // 底部播放器会盖住菜单，向上避让它与 tab bar 的高度
      const heightOffset = this.player.enabled ? 72 : 0;
      const largestTop = Math.max(
        margin,
        window.innerHeight - menu.offsetHeight - heightOffset - margin
      );
      const largestLeft = Math.max(
        margin,
        window.innerWidth - menu.offsetWidth - margin
      );
      const safeTop = Math.min(Math.max(top, margin), largestTop);
      const safeLeft = Math.min(Math.max(left, margin), largestLeft);
      this.top = safeTop + 'px';
      this.left = safeLeft + 'px';
    },

    // 触摸设备触发的 contextmenu 可能没有 x/y，只能拿到 client 坐标
    readPoint(e) {
      const x = typeof e.clientX === 'number' ? e.clientX : e.x;
      const y = typeof e.clientY === 'number' ? e.clientY : e.y;
      return {
        x: Number.isFinite(x) ? x : window.innerWidth / 2,
        y: Number.isFinite(y) ? y : window.innerHeight / 2,
      };
    },

    handleMaskClick() {
      if (Date.now() - this.openedAt < MASK_GUARD_DURATION) return;
      this.closeMenu();
    },

    // 触摸时在 touchstart 直接关闭：preventDefault 会取消随后合成的鼠标事件，
    // 下层内容不会收到点击
    handleMaskTouchStart() {
      if (Date.now() - this.openedAt < MASK_GUARD_DURATION) return;
      this.closeMenu();
    },

    closeMenu() {
      this.showMenu = false;
      if (this.$parent.closeMenu !== undefined) {
        this.$parent.closeMenu();
      }
      this.$store.commit('enableScrolling', true);
    },

    openMenu(e) {
      this.showMenu = true;
      this.openedAt = Date.now();
      this.$nextTick(
        function () {
          this.$refs.menu.focus();
          const point = this.readPoint(e);
          this.setMenu(point.y, point.x);
        }.bind(this)
      );
      e.preventDefault();
      this.$store.commit('enableScrolling', false);
    },
  },
};
</script>

<style lang="scss" scoped>
.context-menu {
  width: 100%;
  height: 100%;
  user-select: none;
}

// 遮罩铺满视口，层级高于导航、播放器与自定义滚动条
.context-menu-mask {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  background: transparent;
  -webkit-tap-highlight-color: transparent;
  z-index: 1000;
}

.menu {
  position: fixed;
  min-width: min(8.5rem, 100%);
  max-width: min(15rem, calc(100vw - 2 * var(--gutter)));
  max-height: calc(var(--app-height, 100vh) - 2 * var(--gutter));
  overflow-y: auto;
  list-style: none;
  background: rgba(255, 255, 255, 0.88);
  box-shadow: 0 6px 12px -4px rgba(0, 0, 0, 0.08);
  border: 1px solid rgba(0, 0, 0, 0.06);
  backdrop-filter: blur(12px);
  border-radius: 12px;
  box-sizing: border-box;
  padding: 6px;
  z-index: 1001;
  -webkit-app-region: no-drag;
  transition: background 125ms ease-out, opacity 125ms ease-out,
    transform 125ms ease-out;

  &:focus {
    outline: none;
  }
}

[data-theme='dark'] {
  .menu {
    background: rgba(36, 36, 36, 0.78);
    backdrop-filter: blur(16px) contrast(120%) brightness(60%);
    border: 1px solid rgba(255, 255, 255, 0.08);
    box-shadow: 0 0 6px rgba(255, 255, 255, 0.08);
  }
  .menu .item:hover {
    color: var(--color-text);
  }
}

@supports (-moz-appearance: none) {
  .menu {
    background-color: var(--color-body-bg) !important;
  }
}

.menu .item {
  font-weight: 600;
  font-size: clamp(0.8125rem, 0.8rem + 0.15vw, 0.875rem);
  padding: clamp(8px, 0.8vw, 10px) clamp(10px, 1.2vw, 14px);
  border-radius: 8px;
  cursor: default;
  color: var(--color-text);
  display: flex;
  align-items: center;
  &:hover {
    color: var(--color-primary);
    background: var(--color-primary-bg-for-transparent);
    transition: opacity 125ms ease-out, transform 125ms ease-out;
  }
  &:active {
    opacity: 0.75;
    transform: scale(0.95);
  }

  .svg-icon {
    height: 16px;
    width: 16px;
    margin-right: 5px;
  }
}

hr {
  margin: 4px 10px;
  background: rgba(128, 128, 128, 0.18);
  height: 1px;
  box-shadow: none;
  border: none;
}

.item-info {
  padding: 10px 10px;
  display: flex;
  align-items: center;
  color: var(--color-text);
  cursor: default;
  img {
    height: 38px;
    width: 38px;
    border-radius: 4px;
  }
  .info {
    margin-left: 10px;
  }
  .title {
    font-size: var(--font-body);
    font-weight: 600;
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 1;
    overflow: hidden;
    word-break: break-all;
  }
  .subtitle {
    font-size: 12px;
    opacity: 0.68;
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 1;
    overflow: hidden;
    word-break: break-all;
  }
}
</style>
