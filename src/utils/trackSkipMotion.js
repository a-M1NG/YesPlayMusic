export function animateTrackSkip(event, direction) {
  if (
    !event?.currentTarget ||
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  )
    return;
  const icon = event.currentTarget.querySelector('svg');
  if (!icon?.animate) return;
  // 连点在本按钮上重新开始，切歌动作无需等待动画完成。
  icon
    .getAnimations?.()
    .find(a => a.id === 'track-skip')
    ?.cancel();
  icon.animate(
    [
      { transform: 'translateX(0) scale(1)' },
      {
        transform: `translateX(${direction * 20}%) scale(0.76)`,
        offset: 0.32,
      },
      {
        transform: `translateX(${-direction * 5}%) scale(1.06)`,
        offset: 0.7,
      },
      { transform: 'translateX(0) scale(1)' },
    ],
    { id: 'track-skip', duration: 300, easing: 'ease-out' }
  );
}
