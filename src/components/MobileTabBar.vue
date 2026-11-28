<template>
  <nav class="mobile-tab-bar" data-layout-block="tabbar" aria-label="主导航">
    <router-link
      to="/"
      class="mobile-tab"
      :class="{ active: $route.name === 'home' }"
    >
      <svg-icon icon-class="home" />
      <span class="label">{{ $t('nav.home') }}</span>
    </router-link>
    <router-link
      to="/explore"
      class="mobile-tab"
      :class="{ active: $route.name === 'explore' }"
    >
      <svg-icon icon-class="compass" />
      <span class="label">{{ $t('nav.explore') }}</span>
    </router-link>
    <router-link
      to="/library"
      class="mobile-tab"
      :class="{ active: $route.name === 'library' }"
    >
      <svg-icon icon-class="library" />
      <span class="label">{{ $t('nav.library') }}</span>
    </router-link>
  </nav>
</template>

<script>
export default {
  name: 'MobileTabBar',
};
</script>

<style lang="scss" scoped>
// 显示与隐藏由 responsive.scss 的 [data-layout='compact'] 规则控制
.mobile-tab-bar {
  position: fixed;
  right: 0;
  bottom: 0;
  left: 0;
  align-items: stretch;
  justify-content: space-around;
  height: calc(var(--tabbar-height) + var(--safe-bottom));
  padding: 0 max(0.5rem, var(--safe-right)) var(--safe-bottom)
    max(0.5rem, var(--safe-left));
  box-sizing: border-box;
  background-color: var(--color-navbar-bg);
  backdrop-filter: saturate(180%) blur(20px);
  border-top: 1px solid rgba(128, 128, 128, 0.18);
  z-index: 110;
}

.mobile-tab {
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  gap: 2px;
  color: var(--color-secondary);
  font-size: clamp(0.625rem, 0.6rem + 0.2vw, 0.6875rem);
  text-decoration: none;
  -webkit-user-drag: none;
  transition: color 0.2s;

  .svg-icon {
    width: 1.375rem;
    height: 1.375rem;
  }

  .label {
    max-width: 100%;
    line-height: 1;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  &.active {
    color: var(--color-primary);
  }

  &:hover {
    text-decoration: none;
  }
}
</style>
