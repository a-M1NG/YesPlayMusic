package com.yesplaymusic.mobile;

import android.content.Context;
import android.system.ErrnoException;
import android.system.Os;
import android.util.Log;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.UUID;

/**
 * 在应用进程内启动 nodejs-mobile 运行时。
 * assets/nodejs 会按版本号复制到 filesDir，应用升级后自动替换旧文件。
 */
public class NodeRunner {
  private static final String TAG = "NODEJS-MOBILE";
  // 会话凭据仅保存在应用进程内，不写入 Web 存储或日志。
  private static final String DOWNLOAD_TOKEN = UUID.randomUUID().toString();

  static String getDownloadToken() {
    return DOWNLOAD_TOKEN;
  }
  private static boolean started = false;

  static {
    System.loadLibrary("node");
    System.loadLibrary("nodejsbridge");
  }

  private static native int startNode(String[] args);

  public static void start(Context context) {
    if (started) return;
    started = true;
    final Context appContext = context.getApplicationContext();
    new Thread(() -> {
      try {
        // 安装或更新时同步服务资源，下载文件与断点保存在独立目录。
        long updated = appContext.getPackageManager()
          .getPackageInfo(appContext.getPackageName(), 0).lastUpdateTime;
        File appDir = new File(appContext.getFilesDir(), "nodejs");
        File downloadRoot = new File(appContext.getFilesDir(), "downloads");
        Os.setenv("YPM_DOWNLOAD_TOKEN", DOWNLOAD_TOKEN, true);
        Os.setenv("YPM_DOWNLOAD_ROOT", downloadRoot.getCanonicalPath(), true);
        File ready = new File(appDir, ".ready-" + updated);
        if (!ready.isFile()) {
          copyAssets(appContext, "nodejs", appDir);
          ready.createNewFile();
        }
        // Android 上 /tmp 不可写，把 Node 的临时目录指到应用缓存目录
        try {
          Os.setenv("TMPDIR", appContext.getCacheDir().getAbsolutePath(), true);
          Os.setenv("TMP", appContext.getCacheDir().getAbsolutePath(), true);
        } catch (ErrnoException error) {
          Log.w(TAG, "cannot set TMPDIR", error);
        }
        Log.i(TAG, "starting node from " + appDir.getAbsolutePath());
        int code = startNode(new String[]{"node", new File(appDir, "main.js").getAbsolutePath()});
        Log.i(TAG, "node exited with code " + code);
      } catch (Throwable error) {
        Log.e(TAG, "node start failed", error);
      }
    }, "nodejs-runtime").start();
  }

  private static void copyAssets(Context context, String assetDir, File targetDir) throws IOException {
    String[] items = context.getAssets().list(assetDir);
    if (items == null || items.length == 0) return;
    if (!targetDir.exists() && !targetDir.mkdirs()) {
      throw new IOException("cannot create " + targetDir);
    }
    for (String item : items) {
      String assetPath = assetDir + "/" + item;
      File target = new File(targetDir, item);
      String[] children = context.getAssets().list(assetPath);
      if (children != null && children.length > 0) {
        copyAssets(context, assetPath, target);
        continue;
      }
      try (InputStream in = context.getAssets().open(assetPath);
           OutputStream out = new FileOutputStream(target)) {
        byte[] buffer = new byte[8192];
        int read;
        while ((read = in.read(buffer)) != -1) out.write(buffer, 0, read);
      }
    }
  }
}
