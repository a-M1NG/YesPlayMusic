// 按接口明确给出的等级比较。无损格式的码率随音乐内容变化。
export const levels = {
  128000: 'standard',
  192000: 'higher',
  320000: 'exhigh',
  flac: 'lossless',
  999000: 'hires',
};

export function sourceQuality(item) {
  const level = String(item.level || '').toLowerCase();
  if (level === 'hires') return '999000';
  if (String(item.type || '').toLowerCase() === 'flac' || level === 'lossless')
    return 'flac';
  const br = Number(item.br);
  if (br) return String(br);
  return Object.keys(levels).find(key => levels[key] === level) || '0';
}

export function qualityRank(quality) {
  if (quality === 'flac') return 400000;
  if (String(quality) === '999000') return 500000;
  return Math.min(Number(quality) || 0, 399999);
}

export function meetsQuality(actual, requested) {
  // MPEG 帧头推算出的码率可能有约 1% 的舍入误差。
  return qualityRank(actual) >= qualityRank(requested) * 0.99;
}
