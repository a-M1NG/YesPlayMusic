package com.yesplaymusic.mobile;

import android.content.res.Configuration;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.webkit.WebView;

import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;

import java.util.Locale;

public class MainActivity extends BridgeActivity {
  // 写入 WebView 的安全区脚本，页面重新加载后需要再次注入
  private String safeAreaCss = "";
  private int smallestWidthDp;

  @Override
  public void onCreate(Bundle savedInstanceState) {
    // 插件必须在 super.onCreate 之前注册，Bridge 创建时才能发现
    registerPlugin(MediaSessionPlugin.class);
    registerPlugin(DownloadStoragePlugin.class);
    smallestWidthDp = getResources().getConfiguration().smallestScreenWidthDp;
    super.onCreate(savedInstanceState);
    NodeRunner.start(getApplicationContext());
    enableEdgeToEdge();
    if (bridge != null) {
      bridge.addWebViewListener(
        new WebViewListener() {
          @Override
          public void onPageStarted(WebView webView) {
            injectSafeArea(webView);
          }

          @Override
          public void onPageLoaded(WebView webView) {
            injectSafeArea(webView);
          }
        }
      );
    }
  }

  /**
   * 让 WebView 延伸到系统栏下方，并把系统栏、挖孔与手势区的尺寸
   * 通过 WindowInsets 写入 CSS 变量，页面用内边距避开这些区域。
   */
  private void enableEdgeToEdge() {
    View decorView = getWindow().getDecorView();
    WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
    getWindow().setStatusBarColor(Color.TRANSPARENT);
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      getWindow().setNavigationBarColor(Color.TRANSPARENT);
      // 状态栏完全透明，禁止系统再叠加对比度遮罩
      getWindow().setStatusBarContrastEnforced(false);
    } else {
      // Android 10 以下没有系统栏对比度保护，透明导航栏会让三键图标看不清
      getWindow().setNavigationBarColor(Color.BLACK);
    }

    ViewCompat.setOnApplyWindowInsetsListener(decorView, (view, windowInsets) -> {
      Insets systemBars = windowInsets.getInsets(WindowInsetsCompat.Type.systemBars());
      Insets gestures = windowInsets.getInsets(WindowInsetsCompat.Type.mandatorySystemGestures());
      Insets cutout = windowInsets.getInsets(WindowInsetsCompat.Type.displayCutout());
      int top = Math.max(systemBars.top, cutout.top);
      int bottom = Math.max(Math.max(systemBars.bottom, gestures.bottom), cutout.bottom);
      int left = Math.max(systemBars.left, cutout.left);
      int right = Math.max(systemBars.right, cutout.right);
      updateSafeArea(top, right, bottom, left);
      // 不消费 insets，Capacitor 与 WebView 仍然拿到原始值
      return windowInsets;
    });
    ViewCompat.requestApplyInsets(decorView);
  }

  private void updateSafeArea(int topPx, int rightPx, int bottomPx, int leftPx) {
    float density = getResources().getDisplayMetrics().density;
    String css = String.format(
      Locale.US,
      "document.documentElement.style.setProperty('--safe-top','%.2fpx');" +
        "document.documentElement.style.setProperty('--safe-right','%.2fpx');" +
        "document.documentElement.style.setProperty('--safe-bottom','%.2fpx');" +
        "document.documentElement.style.setProperty('--safe-left','%.2fpx');",
      topPx / density,
      rightPx / density,
      bottomPx / density,
      leftPx / density
    );
    if (css.equals(safeAreaCss)) return;
    safeAreaCss = css;
    if (bridge != null) injectSafeArea(bridge.getWebView());
  }

  @Override
  public void onConfigurationChanged(Configuration configuration) {
    super.onConfigurationChanged(configuration);
    smallestWidthDp = configuration.smallestScreenWidthDp;
    // 横竖屏切换不一定会改变安全区，单独同步窗口宽度。
    if (bridge != null) injectSafeArea(bridge.getWebView());
  }

  private void injectSafeArea(WebView webView) {
    if (webView == null) return;
    String script = "if(document.documentElement){" + safeAreaCss +
      "document.documentElement.dataset.smallestWidthDp='" + smallestWidthDp + "';" +
      "window.dispatchEvent(new Event('ypm-native-viewport'));}";
    webView.post(() -> webView.evaluateJavascript(script, null));
  }
}
