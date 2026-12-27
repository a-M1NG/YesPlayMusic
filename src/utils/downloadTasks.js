import { parseNeteaseLyric, getLyricLineContent } from './amllLyrics';

export const defaults = {
  downloadPath: '',
  downloadConcurrency: 2,
  downloadQuality: 'follow',
  downloadFallback: true,
  downloadTemplate: 'artist',
  downloadAlbums: true,
  downloadPlaylists: true,
  downloadTags: true,
  downloadCover: 640,
  downloadLyrics: 'off',
  downloadLyricsMode: 'both',
  downloadRetries: 3,
  downloadLimit: 0,
  downloadResume: true,
  downloadNotify: true,
};

export function taskOptions(settings) {
  const s = { ...defaults, ...settings };
  return {
    dir: s.downloadPath,
    quality: String(
      s.downloadQuality === 'follow'
        ? s.musicQuality || 320000
        : s.downloadQuality
    ),
    fallback: s.downloadFallback,
    template: s.downloadTemplate,
    organizeAlbums: s.downloadAlbums,
    organizePlaylists: s.downloadPlaylists,
    tags: s.downloadTags,
    cover: s.downloadCover,
    lyrics: s.downloadLyrics,
    lyricsMode: s.downloadTags ? s.downloadLyricsMode : 'file',
  };
}

export function taskKey(task) {
  const { batch, options: o, trackId } = task;
  const folder =
    (batch.kind === 'album' && o.organizeAlbums) ||
    (batch.kind === 'playlist' && o.organizePlaylists);
  return JSON.stringify([
    trackId,
    o.dir,
    o.quality,
    folder ? batch.kind : '',
    folder ? batch.name : '',
  ]);
}

function names(list) {
  return (list || []).map(a => a.name).filter(Boolean);
}
export function metadata(track, batch) {
  const al = track.al || track.album || {};
  const time = batch.publishTime || al.publishTime || track.publishTime;
  return {
    ready: !!track.name,
    name: track.name || '#' + track.id,
    artists: names(track.ar || track.artists),
    album: al.name || (batch.kind === 'album' ? batch.name : ''),
    albumId: al.id || batch.albumId || 0,
    albumArtists: batch.artists?.length
      ? batch.artists
      : names(al.artists || [al.artist || {}]),
    picUrl: al.picUrl || batch.picUrl || '',
    duration: Number(track.dt || track.duration) || 0,
    trackNo: Number(track.no) || 0,
    disc: parseInt(track.cd, 10) || 1,
    discCount: batch.discCount || 0,
    year: time ? new Date(time).getFullYear() || 0 : 0,
    fee: track.privilege?.fee || track.fee || 0,
    unlisted: track.privilege?.st < 0,
  };
}

export function albumBatch(album, tracks) {
  return {
    kind: 'album',
    name: album.name,
    albumId: album.id,
    picUrl: album.picUrl,
    artists: names(
      album.artists?.length ? album.artists : [album.artist || {}]
    ),
    publishTime: album.publishTime,
    discCount: new Set(tracks.map(t => t.cd || '1')).size,
  };
}

export function newTask(track, options, batch, position, order) {
  const bytes = window.crypto.getRandomValues(new Uint8Array(16));
  const id = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  return {
    id,
    trackId: Number(track.id),
    batch,
    options,
    position,
    order,
    ...metadata(track, batch),
    status: track.name ? 'queued' : 'details',
    received: 0,
    total: 0,
    speed: 0,
    attempts: 0,
    reason: '',
    info: null,
    path: '',
    bytes: 0,
    mtime: 0,
    warnings: [],
    repair: false,
  };
}

function stamp(ms) {
  const minutes = Math.floor(ms / 60000);
  const seconds = ((ms % 60000) / 1000).toFixed(3);
  return String(minutes).padStart(2, '0') + ':' + seconds.padStart(6, '0');
}

// 逐字模式使用增强 LRC，基础行仍保留标准时间戳。
export function lyricsText(payload, mode) {
  const result = [];
  for (const line of parseNeteaseLyric(payload)) {
    const time = '[' + stamp(line.startTime) + ']';
    const words =
      mode === 'word' && line.words.length > 1
        ? line.words.map(w => '<' + stamp(w.startTime) + '>' + w.word).join('')
        : getLyricLineContent(line);
    if (!words) continue;
    result.push(time + words);
    if (
      ['translation', 'allLyrics', 'word'].includes(mode) &&
      line.translatedLyric
    )
      result.push(time + line.translatedLyric);
    if (['roman', 'allLyrics', 'word'].includes(mode) && line.romanLyric)
      result.push(time + line.romanLyric);
  }
  return result.join('\n');
}

export const runningStates = [
  'resolving',
  'lyrics',
  'downloading',
  'checking',
  'saving',
  'cover',
  'tagging',
  'stopping',
];
export const terminal = ['done', 'exists', 'skipped', 'failed', 'cancelled'];
export function group(task) {
  if (runningStates.includes(task.status)) return 'active';
  if (['retrying', 'details'].includes(task.status)) return 'queued';
  return task.status;
}
