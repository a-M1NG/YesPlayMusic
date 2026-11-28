// 原生媒体控制桥：把播放器状态同步给 Android MediaSession，
// 并把通知栏、锁屏、蓝牙与耳机按键的操作接回现有 Player 实例。
import { Capacitor, registerPlugin } from '@capacitor/core';

const MediaSession = registerPlugin('MediaSession');
const SYNC_INTERVAL_MS = 1000;

const toSeconds = value => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
};

const getAlbum = track => track.al || track.album || {};
const getArtists = track => track.ar || track.artists || [];

/**
 * 初始化系统媒体控制，返回取消函数。
 * @param {object} player 现有 Player 实例（Vuex 中的 Proxy）
 * @returns {() => void}
 */
export function initNativeMediaSession(player) {
  if (!Capacitor.isNativePlatform() || !player) return () => {};

  let disposed = false;
  let lastTrackID = null;
  let listenerHandle = null;
  let timer = null;

  const syncMetadata = track => {
    if (!track || !track.id || track.id === lastTrackID) return;
    lastTrackID = track.id;
    const album = getAlbum(track);
    const cover = album.picUrl ? `${album.picUrl}?param=512y512` : '';
    const artist = getArtists(track)
      .map(item => item.name)
      .filter(Boolean)
      .join(', ');
    MediaSession.updateMetadata({
      title: track.name || '',
      artist,
      album: album.name || '',
      coverUrl: cover,
      duration: toSeconds(track.dt ? track.dt / 1000 : 0),
    }).catch(error => console.log('[media-session] 元数据同步失败', error));
  };

  const syncPlaybackState = () => {
    if (disposed) return;
    syncMetadata(player.currentTrack);
    MediaSession.updatePlaybackState({
      playing: Boolean(player.playing),
      position: toSeconds(player.progress),
    }).catch(error => console.log('[media-session] 播放状态同步失败', error));
  };

  const handleAction = event => {
    const action = event && event.action;
    const position = Number(event && event.position);
    switch (action) {
      case 'play':
        player.play();
        break;
      case 'pause':
        player.pause();
        break;
      case 'next':
        if (player.isPersonalFM) {
          player.playNextFMTrack();
        } else {
          player.playNextTrack();
        }
        break;
      case 'previous':
        player.playPrevTrack();
        break;
      case 'seek':
        player.seek(Number.isFinite(position) ? position : 0);
        break;
      default:
        break;
    }
    syncPlaybackState();
  };

  MediaSession.requestNotificationPermission()
    .then(result => {
      if (result && result.granted === false) {
        console.log('[media-session] 通知权限未授予，媒体通知不会显示');
      }
    })
    .catch(error => console.log('[media-session] 通知权限申请失败', error));

  MediaSession.addListener('mediaAction', handleAction)
    .then(handle => {
      if (disposed) {
        handle.remove();
        return;
      }
      listenerHandle = handle;
    })
    .catch(error => console.log('[media-session] 媒体按键监听失败', error));

  syncPlaybackState();
  timer = setInterval(syncPlaybackState, SYNC_INTERVAL_MS);

  return () => {
    disposed = true;
    if (timer) clearInterval(timer);
    if (listenerHandle) listenerHandle.remove();
    MediaSession.clear().catch(error =>
      console.log('[media-session] 清理媒体会话失败', error)
    );
  };
}
