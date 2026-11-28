package com.yesplaymusic.mobile;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.drawable.Icon;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;

import androidx.core.content.ContextCompat;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * 系统媒体控制：MediaSession + MediaStyle 通知 + 前台服务。
 * 播放本身仍在 WebView 里，AudioFocus 由 WebView 的音频实现统一管理，
 * 这里只负责把状态同步到系统并把系统操作回调给 JS。
 */
public class MediaSessionController {
  public interface Callback {
    void onMediaAction(String action, double positionSeconds);
  }

  private static final String CHANNEL_ID = "media_playback";
  static final int NOTIFICATION_ID = 1001;
  private static final int MAX_COVER_BYTES = 6 * 1024 * 1024;
  private static final String SESSION_TAG = "YesPlayMusicMediaSession";

  private static MediaSessionController instance;

  public static synchronized MediaSessionController getInstance() {
    if (instance == null) instance = new MediaSessionController();
    return instance;
  }

  private final Handler mainHandler = new Handler(Looper.getMainLooper());

  private Context context;
  private MediaSession mediaSession;
  private NotificationManager notificationManager;
  private ExecutorService coverExecutor;
  private Callback callback;
  private boolean released = true;

  private Bitmap largeIcon;
  private Bitmap defaultIcon;
  private String loadedCoverUrl = "";
  private int coverRequestToken = 0;

  private String title = "";
  private String artist = "";
  private String album = "";
  private String coverUrl = "";
  private long durationMs = 0;
  private long positionMs = 0;
  private boolean playing = false;
  private boolean serviceStarted = false;

  private MediaSessionController() {}

  /** 插件加载时初始化；重复调用只替换 JS 回调。 */
  public synchronized void attach(Context appContext, Callback callback) {
    mainHandler.post(() -> {
      this.callback = callback;
      if (!released) return;
      context = appContext.getApplicationContext();
      notificationManager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
      if (coverExecutor == null) coverExecutor = Executors.newSingleThreadExecutor();
      createNotificationChannel();
      createMediaSession();
      released = false;
    });
  }

  public void updateMetadata(
    String title,
    String artist,
    String album,
    String coverUrl,
    double durationSeconds
  ) {
    mainHandler.post(() -> {
      if (released || mediaSession == null) return;
      this.title = title == null ? "" : title;
      this.artist = artist == null ? "" : artist;
      this.album = album == null ? "" : album;
      this.durationMs = Math.max(0, Math.round(durationSeconds * 1000));
      String nextCoverUrl = coverUrl == null ? "" : coverUrl;
      if (!nextCoverUrl.equals(this.coverUrl)) {
        this.coverUrl = nextCoverUrl;
        loadCover(nextCoverUrl);
      }
      updateSessionMetadata();
      if (serviceStarted) notifyNotification();
    });
  }

  public void updatePlaybackState(boolean playing, double positionSeconds) {
    mainHandler.post(() -> {
      if (released || mediaSession == null) return;
      boolean wasPlaying = this.playing;
      this.playing = playing;
      this.positionMs = Math.max(0, Math.round(positionSeconds * 1000));
      if (playing) ensureServiceStarted();
      updateSessionPlaybackState();
      if (serviceStarted && wasPlaying != playing) notifyNotification();
    });
  }

  /** 服务启动时需要同一份通知做 startForeground。 */
  public Notification buildNotification() {
    if (context == null || mediaSession == null) return null;
    Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
      ? new Notification.Builder(context, CHANNEL_ID)
      : new Notification.Builder(context);

    Intent launchIntent = new Intent(context, MainActivity.class);
    launchIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
    PendingIntent contentIntent = PendingIntent.getActivity(
      context,
      0,
      launchIntent,
      PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
    );

    PendingIntent previousIntent = servicePendingIntent(MediaPlaybackService.ACTION_PREVIOUS, 1);
    PendingIntent playPauseIntent = servicePendingIntent(MediaPlaybackService.ACTION_TOGGLE_PLAY, 2);
    PendingIntent nextIntent = servicePendingIntent(MediaPlaybackService.ACTION_NEXT, 3);

    Notification.Action previousAction = new Notification.Action.Builder(
      Icon.createWithResource(context, R.drawable.ic_media_previous),
      "上一首",
      previousIntent
    ).build();
    Notification.Action playPauseAction = new Notification.Action.Builder(
      Icon.createWithResource(
        context,
        playing ? R.drawable.ic_media_pause : R.drawable.ic_media_play
      ),
      playing ? "暂停" : "播放",
      playPauseIntent
    ).build();
    Notification.Action nextAction = new Notification.Action.Builder(
      Icon.createWithResource(context, R.drawable.ic_media_next),
      "下一首",
      nextIntent
    ).build();

    Notification.MediaStyle style = new Notification.MediaStyle()
      .setMediaSession(mediaSession.getSessionToken())
      .setShowActionsInCompactView(0, 1, 2);

    builder
      .setSmallIcon(R.drawable.ic_stat_music)
      .setContentTitle(title.isEmpty() ? context.getString(R.string.app_name) : title)
      .setContentText(artist)
      .setContentIntent(contentIntent)
      .setCategory(Notification.CATEGORY_TRANSPORT)
      .setVisibility(Notification.VISIBILITY_PUBLIC)
      .setShowWhen(false)
      .setOnlyAlertOnce(true)
      .setOngoing(playing)
      .setStyle(style)
      .addAction(previousAction)
      .addAction(playPauseAction)
      .addAction(nextAction);

    if (largeIcon != null) builder.setLargeIcon(largeIcon);
    if (durationMs > 0) {
      builder.setProgress(
        (int) Math.max(1, durationMs / 1000),
        (int) Math.min(durationMs / 1000, positionMs / 1000),
        false
      );
    }
    return builder.build();
  }

  public void handleServiceAction(String action) {
    mainHandler.post(() -> {
      if (released) return;
      if (MediaPlaybackService.ACTION_TOGGLE_PLAY.equals(action)) {
        if (playing) {
          pauseInternal();
        } else {
          playInternal();
        }
      } else if (MediaPlaybackService.ACTION_PREVIOUS.equals(action)) {
        dispatchAction("previous", positionMs / 1000.0);
      } else if (MediaPlaybackService.ACTION_NEXT.equals(action)) {
        dispatchAction("next", positionMs / 1000.0);
      }
    });
  }

  public void onServiceStarted() {
    serviceStarted = true;
  }

  public void onServiceDestroyed() {
    serviceStarted = false;
  }

  /** 应用销毁时释放会话、通知与前台服务。 */
  public void release() {
    mainHandler.post(() -> {
      if (released) return;
      released = true;
      callback = null;
      serviceStarted = false;
      if (context != null) {
        context.stopService(new Intent(context, MediaPlaybackService.class));
        if (notificationManager != null) notificationManager.cancel(NOTIFICATION_ID);
      }
      if (mediaSession != null) {
        mediaSession.setActive(false);
        mediaSession.release();
        mediaSession = null;
      }
    });
  }

  private void createMediaSession() {
    mediaSession = new MediaSession(context, SESSION_TAG);
    mediaSession.setFlags(
      MediaSession.FLAG_HANDLES_MEDIA_BUTTONS |
      MediaSession.FLAG_HANDLES_TRANSPORT_CONTROLS
    );
    mediaSession.setCallback(
      new MediaSession.Callback() {
        @Override
        public void onPlay() {
          playInternal();
        }

        @Override
        public void onPause() {
          pauseInternal();
        }

        @Override
        public void onSkipToNext() {
          dispatchAction("next", positionMs / 1000.0);
        }

        @Override
        public void onSkipToPrevious() {
          dispatchAction("previous", positionMs / 1000.0);
        }

        @Override
        public void onSeekTo(long pos) {
          positionMs = Math.max(0, pos);
          updateSessionPlaybackState();
          dispatchAction("seek", positionMs / 1000.0);
        }

        @Override
        public void onStop() {
          pauseInternal();
        }
      },
      mainHandler
    );
    mediaSession.setActive(true);
  }

  private PendingIntent servicePendingIntent(String action, int requestCode) {
    Intent intent = new Intent(context, MediaPlaybackService.class).setAction(action);
    return PendingIntent.getService(
      context,
      requestCode,
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
    );
  }

  private void playInternal() {
    if (released) return;
    playing = true;
    ensureServiceStarted();
    updateSessionPlaybackState();
    if (serviceStarted) notifyNotification();
    dispatchAction("play", positionMs / 1000.0);
  }

  private void pauseInternal() {
    if (released || !playing) return;
    playing = false;
    updateSessionPlaybackState();
    if (serviceStarted) notifyNotification();
    dispatchAction("pause", positionMs / 1000.0);
  }

  private void dispatchAction(String action, double positionSeconds) {
    if (callback != null) callback.onMediaAction(action, positionSeconds);
  }

  private void updateSessionMetadata() {
    if (mediaSession == null) return;
    MediaMetadata.Builder builder = new MediaMetadata.Builder()
      .putString(
        MediaMetadata.METADATA_KEY_TITLE,
        title.isEmpty() ? context.getString(R.string.app_name) : title
      )
      .putString(MediaMetadata.METADATA_KEY_ARTIST, artist)
      .putString(MediaMetadata.METADATA_KEY_ALBUM, album)
      .putLong(MediaMetadata.METADATA_KEY_DURATION, durationMs);
    if (largeIcon != null) builder.putBitmap(MediaMetadata.METADATA_KEY_ART, largeIcon);
    mediaSession.setMetadata(builder.build());
  }

  private void updateSessionPlaybackState() {
    if (mediaSession == null) return;
    long actions =
      PlaybackState.ACTION_PLAY |
      PlaybackState.ACTION_PAUSE |
      PlaybackState.ACTION_PLAY_PAUSE |
      PlaybackState.ACTION_SEEK_TO |
      PlaybackState.ACTION_SKIP_TO_NEXT |
      PlaybackState.ACTION_SKIP_TO_PREVIOUS;
    PlaybackState.Builder builder = new PlaybackState.Builder()
      .setActions(actions)
      .setState(
        playing ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED,
        positionMs,
        playing ? 1f : 0f,
        SystemClock.elapsedRealtime()
      );
    mediaSession.setPlaybackState(builder.build());
  }

  private void notifyNotification() {
    if (notificationManager == null) return;
    Notification notification = buildNotification();
    if (notification != null) notificationManager.notify(NOTIFICATION_ID, notification);
  }

  private void ensureServiceStarted() {
    if (serviceStarted || context == null) return;
    serviceStarted = true;
    Intent intent = new Intent(context, MediaPlaybackService.class).setAction(
      MediaPlaybackService.ACTION_START
    );
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      ContextCompat.startForegroundService(context, intent);
    } else {
      context.startService(intent);
    }
  }

  private void createNotificationChannel() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
    NotificationChannel channel = new NotificationChannel(
      CHANNEL_ID,
      context.getString(R.string.media_notification_channel),
      NotificationManager.IMPORTANCE_LOW
    );
    channel.setDescription(
      context.getString(R.string.media_notification_channel_description)
    );
    channel.setShowBadge(false);
    channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
    channel.setSound(null, null);
    notificationManager.createNotificationChannel(channel);
  }

  private void loadCover(String url) {
    final int requestToken = ++coverRequestToken;
    if (url.isEmpty()) {
      largeIcon = getDefaultIcon();
      loadedCoverUrl = "";
      updateSessionMetadata();
      if (serviceStarted) notifyNotification();
      return;
    }
    if (url.equals(loadedCoverUrl)) return;
    coverExecutor.execute(() -> {
      Bitmap bitmap = downloadCover(url);
      mainHandler.post(() -> {
        if (requestToken != coverRequestToken) return;
        largeIcon = bitmap != null ? bitmap : getDefaultIcon();
        loadedCoverUrl = bitmap != null ? url : "";
        updateSessionMetadata();
        if (serviceStarted) notifyNotification();
      });
    });
  }

  private Bitmap downloadCover(String url) {
    HttpURLConnection connection = null;
    try {
      connection = (HttpURLConnection) new URL(url).openConnection();
      connection.setConnectTimeout(8000);
      connection.setReadTimeout(15000);
      connection.setInstanceFollowRedirects(true);
      connection.setRequestProperty("User-Agent", "YesPlayMusic/Android");
      int status = connection.getResponseCode();
      if (status < 200 || status >= 300) return null;
      try (InputStream input = connection.getInputStream()) {
        byte[] data = readAll(input);
        if (data == null) return null;
        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(data, 0, data.length, bounds);
        int sampleSize = 1;
        int longest = Math.max(bounds.outWidth, bounds.outHeight);
        while (longest / sampleSize > 1024) sampleSize *= 2;
        BitmapFactory.Options options = new BitmapFactory.Options();
        options.inSampleSize = sampleSize;
        return BitmapFactory.decodeByteArray(data, 0, data.length, options);
      }
    } catch (Exception error) {
      return null;
    } finally {
      if (connection != null) connection.disconnect();
    }
  }

  private byte[] readAll(InputStream input) throws Exception {
    ByteArrayOutputStream output = new ByteArrayOutputStream();
    byte[] buffer = new byte[8192];
    int read;
    int total = 0;
    while ((read = input.read(buffer)) != -1) {
      total += read;
      if (total > MAX_COVER_BYTES) return null;
      output.write(buffer, 0, read);
    }
    return output.toByteArray();
  }

  private Bitmap getDefaultIcon() {
    if (defaultIcon == null && context != null) {
      defaultIcon = BitmapFactory.decodeResource(
        context.getResources(),
        R.mipmap.ic_launcher_foreground
      );
      if (defaultIcon == null) {
        defaultIcon = BitmapFactory.decodeResource(
          context.getResources(),
          R.mipmap.ic_launcher
        );
      }
    }
    return defaultIcon;
  }
}
