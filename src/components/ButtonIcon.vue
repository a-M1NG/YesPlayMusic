<template>
  <button class="button-icon"><slot></slot></button>
</template>

<script>
export default {
  name: 'ButtonIcon',
};
</script>

<style lang="scss" scoped>
button {
  display: flex;
  flex: 0 0 auto;
  justify-content: center;
  align-items: center;
  padding: clamp(6px, 0.4vw + 5px, 8px);
  background: transparent;
  margin: 4px;
  border-radius: 25%;
  transition: 0.2s;
  .svg-icon {
    color: var(--color-text);
    height: clamp(1rem, 0.9rem + 0.3vw, 1.125rem);
    width: clamp(1rem, 0.9rem + 0.3vw, 1.125rem);
  }
  &:first-child {
    margin-left: 0;
  }
  @media (hover: hover) {
    &:hover {
      background: var(--color-secondary-bg-for-transparent);
    }
  }
  &:active {
    transform: scale(0.92);
  }
}
</style>
