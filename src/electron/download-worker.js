import { parentPort } from 'worker_threads';
import { parseFile } from 'music-metadata';
import fs from 'fs';
import { writeTags } from './write-tags';

async function inspect(filePath, expectedMs) {
  const { format, common } = await parseFile(filePath, {
    duration: true,
    skipCovers: true,
  });
  const type =
    format.codec === 'FLAC'
      ? 'flac'
      : /^MPEG .*Layer 3$/.test(format.codec)
      ? 'mp3'
      : null;
  const duration = Math.round(format.duration * 1000);
  if (!type || !duration || !format.sampleRate) throw Error('invalidAudio');
  if (
    expectedMs &&
    Math.abs(duration - expectedMs) > Math.max(2000, expectedMs * 0.02)
  )
    throw Error('duration');
  const marker = (common.comment || [])
    .join('\n')
    .match(/(?:^|\n)YesPlayMusic ID=(\d+)(?:$|\n)/);
  const br = Math.round(format.bitrate || 0);
  const quality =
    type === 'flac'
      ? format.bitsPerSample > 16 || format.sampleRate > 48000
        ? '999000'
        : 'flac'
      : String(br);
  return {
    type,
    quality,
    br,
    duration,
    bits: format.bitsPerSample || 0,
    sampleRate: format.sampleRate,
    trackId: marker ? Number(marker[1]) : null,
  };
}

parentPort.on('message', async ({ id, filePath, duration, output, meta }) => {
  try {
    if (output) {
      // 标签永远写入另一份副本，写入失败时仍然有经过验证的原始音频。
      await fs.promises.copyFile(filePath, output, fs.constants.COPYFILE_EXCL);
      writeTags(output, meta);
    }
    const info = await inspect(output || filePath, duration);
    parentPort.postMessage({ id, info });
  } catch (error) {
    parentPort.postMessage({
      id,
      reason: error.message === 'duration' ? 'duration' : 'invalidAudio',
      code: error.code,
    });
  }
});
