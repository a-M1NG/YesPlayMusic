package com.yesplaymusic.mobile;

import android.content.Context;
import android.system.ErrnoException;
import android.system.Os;
import android.util.Log;

import java.io.File;
import java.io.FileOutputStream;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;

/**
 * 在应用进程内启动 nodejs-mobile 运行时。
 * assets/nodejs 会按版本号复制到 filesDir，应用升级后自动替换旧文件。
 */
public class NodeRunner {
  private static final String TAG = "NODEJS-MOBILE";
  private static final String ASSETS_VERSION = "2026-11-28.4";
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
        File appDir = new File(appContext.getFilesDir(), "nodejs");
        File versionFile = new File(appContext.getFilesDir(), "nodejs-assets.version");
        String installedVersion = readText(versionFile);
        if (!ASSETS_VERSION.equals(installedVersion)) {
          deleteRecursively(appDir);
          writeText(versionFile, ASSETS_VERSION);
        }
        copyAssets(appContext, "nodejs", appDir);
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

  private static String readText(File file) {
    if (!file.exists()) return null;
    try (InputStream in = new FileInputStream(file)) {
      byte[] buffer = new byte[(int) file.length()];
      int read = in.read(buffer);
      return read > 0 ? new String(buffer, 0, read) : null;
    } catch (IOException error) {
      return null;
    }
  }

  private static void writeText(File file, String value) {
    try (OutputStream out = new FileOutputStream(file)) {
      out.write(value.getBytes());
    } catch (IOException error) {
      Log.w(TAG, "cannot write " + file, error);
    }
  }

  private static void deleteRecursively(File file) {
    if (!file.exists()) return;
    File[] children = file.listFiles();
    if (children != null) {
      for (File child : children) deleteRecursively(child);
    }
    if (!file.delete()) Log.w(TAG, "cannot delete " + file);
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
      if (target.exists() && target.length() > 0) continue;
      try (InputStream in = context.getAssets().open(assetPath);
           OutputStream out = new FileOutputStream(target)) {
        byte[] buffer = new byte[8192];
        int read;
        while ((read = in.read(buffer)) != -1) out.write(buffer, 0, read);
      }
    }
  }
}
