import Color from 'color';

// Vibrant 会把同一片颜色拆成多个色块。合并相近色相，按覆盖面积选主色。
export function tabletCoverGradient(swatches) {
  if (!Array.isArray(swatches)) return null;
  let total = 0;
  let light = 0;
  const colors = [];
  for (const swatch of swatches) {
    const { rgb, population } = swatch || {};
    if (
      !Array.isArray(rgb) ||
      rgb.length !== 3 ||
      !rgb.every(Number.isFinite) ||
      !Number.isFinite(population) ||
      population <= 0
    )
      continue;
    const [h, s, l] = Color.rgb(rgb).hsl().array();
    total += population;
    light += population * l;
    const chroma = Math.max(...rgb) - Math.min(...rgb);
    if (l < 8 || l > 92 || chroma < 16) continue;
    colors.push({ h, s, weight: population * Math.min(1, chroma / 80) });
  }
  if (!total) return null;

  // 使用相对角度求平均，红色附近的 359° 和 1° 也能聚在一起。
  let hue = 0;
  let saturation = 0;
  let best = total * 0.05;
  for (const center of colors) {
    let area = 0,
      offset = 0,
      sum = 0;
    for (const { h, s, weight } of colors) {
      const angle = ((h - center.h + 540) % 360) - 180;
      if (Math.abs(angle) > 25) continue;
      area += weight;
      offset += weight * angle;
      sum += weight * s;
    }
    if (area > best) {
      best = area;
      hue = center.h + offset / area;
      saturation = Math.min(80, sum / area);
    }
  }

  // 黑白封面保留灰度。绿色、黄色在相同 HSL 明度下更亮，按实际亮度限制白字背景。
  const level = saturation ? 32 : 20 + (light / total) * 0.17;
  function stop(s, l) {
    let color = Color.hsl(hue, s, l);
    while (color.luminosity() > 0.15) color = color.darken(0.05);
    return color.hex();
  }
  return `linear-gradient(135deg, ${stop(saturation * 0.7, level)}, ${stop(
    saturation,
    level - 4
  )})`;
}
