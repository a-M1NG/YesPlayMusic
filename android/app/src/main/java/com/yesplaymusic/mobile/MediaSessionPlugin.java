package com.yesplaymusic.mobile;

import android.Manifest;
import android.os.Build;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/**
 * 暴露给 WebView 的媒体控制桥。
 * JS 负责同步曲目与播放状态，原生负责系统通知、锁屏与蓝牙控制。
 */
@CapacitorPlugin(
  name = "MediaSession",
  permissions = {
    @Permission(
      alias = "notifications",
      strings = { Manifest.permission.POST_NOTIFICATIONS }
    )
  }
)
public class MediaSessionPlugin extends Plugin {
  private MediaSessionController controller;

  @Override
  public void load() {
    controller = MediaSessionController.getInstance();
    controller.attach(getContext(), (action, positionSeconds) -> {
      JSObject data = new JSObject();
      data.put("action", action);
      data.put("position", positionSeconds);
      notifyListeners("mediaAction", data);
    });
  }

  @PluginMethod
  public void updateMetadata(PluginCall call) {
    controller.updateMetadata(
      call.getString("title", ""),
      call.getString("artist", ""),
      call.getString("album", ""),
      call.getString("coverUrl", ""),
      call.getDouble("duration", 0.0)
    );
    call.resolve();
  }

  @PluginMethod
  public void updatePlaybackState(PluginCall call) {
    controller.updatePlaybackState(
      Boolean.TRUE.equals(call.getBoolean("playing", false)),
      call.getDouble("position", 0.0)
    );
    call.resolve();
  }

  @PluginMethod
  public void requestNotificationPermission(PluginCall call) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
      JSObject result = new JSObject();
      result.put("granted", true);
      call.resolve(result);
      return;
    }
    if (getPermissionState("notifications") == PermissionState.GRANTED) {
      JSObject result = new JSObject();
      result.put("granted", true);
      call.resolve(result);
      return;
    }
    requestPermissionForAlias("notifications", call, "notificationPermissionCallback");
  }

  @PermissionCallback
  private void notificationPermissionCallback(PluginCall call) {
    JSObject result = new JSObject();
    result.put("granted", getPermissionState("notifications") == PermissionState.GRANTED);
    call.resolve(result);
  }

  @PluginMethod
  public void clear(PluginCall call) {
    controller.release();
    call.resolve();
  }

  @Override
  protected void handleOnDestroy() {
    if (controller != null) controller.release();
    super.handleOnDestroy();
  }
}
