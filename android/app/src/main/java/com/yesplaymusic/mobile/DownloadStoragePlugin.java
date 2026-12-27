package com.yesplaymusic.mobile;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.DocumentsContract;
import android.system.ErrnoException;
import android.system.OsConstants;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/** 下载文件交给系统前，所有私有文件的路径和已有导出记录都由原生层核验。 */
@CapacitorPlugin(name = "DownloadStorage")
public final class DownloadStoragePlugin extends Plugin {
  // 跨 Activity 重建保持导出串行，避免并发任务同时占用同一个目标名称。
  private static final ExecutorService IO = Executors.newSingleThreadExecutor();
  private final AtomicBoolean picking = new AtomicBoolean();
  private DownloadStorage storage;

  @Override
  public void load() {
    storage = new DownloadStorage(getContext().getApplicationContext());
  }

  @Override
  protected void handleOnDestroy() {
    if (storage != null) IO.execute(storage::close);
    super.handleOnDestroy();
  }

  private interface Operation {
    JSObject run() throws Exception;
  }

  private static void reject(PluginCall call, Exception error) {
    String reason = "disk";
    if (error instanceof DownloadStorage.Failure) reason = error.getMessage();
    else if (error instanceof SecurityException || error instanceof ActivityNotFoundException) {
      reason = "permission";
    } else {
      for (Throwable cause = error; cause != null; cause = cause.getCause()) {
        if (!(cause instanceof ErrnoException)) continue;
        int errno = ((ErrnoException) cause).errno;
        if (errno == OsConstants.ENOSPC) reason = "space";
        if (errno == OsConstants.EROFS || errno == OsConstants.EACCES || errno == OsConstants.EPERM) {
          reason = "permission";
        }
        if (errno == OsConstants.EEXIST) reason = "conflict";
      }
    }
    call.reject(reason, reason);
  }

  private void execute(PluginCall call, Operation operation) {
    IO.execute(() -> {
      try {
        call.resolve(operation.run());
      } catch (Exception error) {
        reject(call, error);
      }
    });
  }

  @PluginMethod
  public void getSession(PluginCall call) {
    // 本机服务的会话凭据只交给壳内的本地页面。
    getActivity().runOnUiThread(() -> {
      String address = getBridge().getWebView().getUrl();
      Uri page = address == null ? Uri.EMPTY : Uri.parse(address);
      if (!"https".equals(page.getScheme()) || !"localhost".equals(page.getHost()) ||
          (page.getPort() != -1 && page.getPort() != 443)) {
        call.reject("permission", "permission");
        return;
      }
      execute(call, () -> {
        JSObject result = new JSObject();
        String token = NodeRunner.getDownloadToken();
        if (token == null || token.isEmpty()) throw new DownloadStorage.Failure("permission");
        result.put("token", token);
        result.put("root", storage.root().getAbsolutePath());
        return result;
      });
    });
  }

  @PluginMethod
  public void getDefaultDirectory(PluginCall call) {
    JSObject result = new JSObject();
    result.put("dir", "");
    result.put("name", DownloadStorage.MUSIC_DIR);
    result.put("requiresPicker", Build.VERSION.SDK_INT < Build.VERSION_CODES.Q);
    call.resolve(result);
  }

  @PluginMethod
  public void chooseDirectory(PluginCall call) {
    if (!picking.compareAndSet(false, true)) {
      call.reject("conflict", "conflict");
      return;
    }
    Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
    intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION |
      Intent.FLAG_GRANT_PREFIX_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        intent.putExtra(DocumentsContract.EXTRA_INITIAL_URI, storage.initialFolder(call.getString("dir", "")));
      }
      startActivityForResult(call, intent, "onFolderChosen");
    } catch (Exception error) {
      picking.set(false);
      reject(call, error);
    }
  }

  @ActivityCallback
  private void onFolderChosen(PluginCall call, ActivityResult result) {
    picking.set(false);
    if (call == null) return;
    Intent intent = result.getData();
    if (result.getResultCode() != Activity.RESULT_OK || intent == null || intent.getData() == null) {
      JSObject response = new JSObject();
      response.put("cancelled", true);
      call.resolve(response);
      return;
    }
    execute(call, () -> storage.grant(intent.getData(), intent.getFlags()));
  }

  @PluginMethod
  public void publish(PluginCall call) {
    execute(call, () -> storage.publish(call.getData()));
  }

  @PluginMethod
  public void stage(PluginCall call) {
    execute(call, () -> storage.stage(call.getData()));
  }

  @PluginMethod
  public void exists(PluginCall call) {
    execute(call, () -> {
      JSObject result = new JSObject();
      result.put("exists", storage.exists(call.getData()));
      return result;
    });
  }

  @PluginMethod
  public void openDirectory(PluginCall call) {
    IO.execute(() -> {
      try {
        launch(call, storage.folder(call.getString("dir", "")), DocumentsContract.Document.MIME_TYPE_DIR);
      } catch (Exception error) {
        reject(call, error);
      }
    });
  }

  @PluginMethod
  public void locate(PluginCall call) {
    openSaved(call, true);
  }

  @PluginMethod
  public void openFile(PluginCall call) {
    openSaved(call, false);
  }

  private void openSaved(PluginCall call, boolean locate) {
    IO.execute(() -> {
      try {
        DownloadStorage.Saved file = storage.saved(call.getData());
        if (locate) launch(call, file.folder, DocumentsContract.Document.MIME_TYPE_DIR);
        else launch(call, file.uri, file.mime);
      } catch (Exception error) {
        reject(call, error);
      }
    });
  }

  private void launch(PluginCall call, Uri uri, String mime) {
    getActivity().runOnUiThread(() -> {
      try {
        Intent intent = new Intent(Intent.ACTION_VIEW).setDataAndType(uri, mime);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        try {
          getActivity().startActivity(intent);
        } catch (ActivityNotFoundException | SecurityException unavailable) {
          if (!DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) throw unavailable;
          // 部分系统文件管理器不处理目录 VIEW，文件选择器可直接浏览目标目录。
          Intent browse = new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("audio/*");
          browse.addCategory(Intent.CATEGORY_OPENABLE);
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            browse.putExtra(DocumentsContract.EXTRA_INITIAL_URI, uri);
          }
          getActivity().startActivity(browse);
        }
        call.resolve();
      } catch (Exception error) {
        reject(call, error);
      }
    });
  }
}
