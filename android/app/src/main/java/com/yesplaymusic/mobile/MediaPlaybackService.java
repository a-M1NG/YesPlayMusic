package com.yesplaymusic.mobile;

import android.app.Notification;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

import androidx.core.content.ContextCompat;

/**
 * 媒体播放前台服务。
 * Android 14 起前台服务必须声明类型，媒体通知的生命周期由这里维持。
 */
public class MediaPlaybackService extends Service {
  public static final String ACTION_START = "com.yesplaymusic.mobile.action.MEDIA_START";
  public static final String ACTION_TOGGLE_PLAY = "com.yesplaymusic.mobile.action.MEDIA_TOGGLE_PLAY";
  public static final String ACTION_PREVIOUS = "com.yesplaymusic.mobile.action.MEDIA_PREVIOUS";
  public static final String ACTION_NEXT = "com.yesplaymusic.mobile.action.MEDIA_NEXT";

  @Override
  public IBinder onBind(Intent intent) {
    return null;
  }

  @Override
  public int onStartCommand(Intent intent, int flags, int startId) {
    MediaSessionController controller = MediaSessionController.getInstance();
    Notification notification = controller == null ? null : controller.buildNotification();
    if (notification == null) {
      stopSelf();
      return START_NOT_STICKY;
    }

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      startForeground(
        MediaSessionController.NOTIFICATION_ID,
        notification,
        ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
      );
    } else {
      startForeground(MediaSessionController.NOTIFICATION_ID, notification);
    }

    controller.onServiceStarted();
    String action = intent == null ? null : intent.getAction();
    if (action != null && !ACTION_START.equals(action)) {
      controller.handleServiceAction(action);
    }
    return START_NOT_STICKY;
  }

  @Override
  public void onDestroy() {
    MediaSessionController controller = MediaSessionController.getInstance();
    if (controller != null) controller.onServiceDestroyed();
    super.onDestroy();
  }

  public static void start(Context context, String action) {
    Intent intent = new Intent(context, MediaPlaybackService.class).setAction(action);
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      ContextCompat.startForegroundService(context, intent);
    } else {
      context.startService(intent);
    }
  }
}
