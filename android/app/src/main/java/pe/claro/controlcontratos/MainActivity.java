package pe.claro.controlcontratos;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

public class MainActivity extends Activity {

    private static final int COLOR_BRAND_RED = Color.parseColor("#DC2626");
    private static final int COLOR_DARK_SURFACE = Color.parseColor("#141418");
    private static final int COLOR_LIGHT_NAV = Color.parseColor("#FFFFFF");

    private View rootContainer;
    private WebView webView;
    private LinearLayout splashOverlay;
    private LinearLayout offlineView;
    private TextView offlineDetail;
    private ProgressBar topProgress;

    private boolean mainFrameError = false;
    private long lastBackPressAt = 0L;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        rootContainer = findViewById(R.id.rootContainer);
        webView = findViewById(R.id.webView);
        splashOverlay = findViewById(R.id.splashOverlay);
        offlineView = findViewById(R.id.offlineView);
        offlineDetail = findViewById(R.id.offlineDetail);
        topProgress = findViewById(R.id.topProgress);
        Button btnRetry = findViewById(R.id.btnRetry);

        applySystemBarsTheme(false);
        setupWindowInsets();
        setupWebView();

        btnRetry.setOnClickListener(v -> loadAppUrl());

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState);
            splashOverlay.setVisibility(View.GONE);
        } else {
            loadAppUrl();
        }
    }

    private void setupWindowInsets() {
        rootContainer.setOnApplyWindowInsetsListener((view, insets) -> {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                android.graphics.Insets sys = insets.getInsets(
                        WindowInsets.Type.systemBars() | WindowInsets.Type.ime()
                );
                view.setPadding(sys.left, sys.top, sys.right, sys.bottom);
            } else {
                view.setPadding(
                        insets.getSystemWindowInsetLeft(),
                        insets.getSystemWindowInsetTop(),
                        insets.getSystemWindowInsetRight(),
                        insets.getSystemWindowInsetBottom()
                );
            }
            return insets;
        });
    }

    @SuppressWarnings("deprecation")
    private void applySystemBarsTheme(boolean isDark) {
        int statusColor = isDark ? COLOR_DARK_SURFACE : COLOR_BRAND_RED;
        int navColor = isDark ? COLOR_DARK_SURFACE : COLOR_LIGHT_NAV;

        rootContainer.setBackgroundColor(statusColor);
        Window window = getWindow();
        window.setStatusBarColor(statusColor);
        window.setNavigationBarColor(navColor);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            WindowInsetsController ctrl = window.getInsetsController();
            if (ctrl != null) {
                // Status bar siempre tiene fondo oscuro/rojo -> iconos claros (0)
                // Nav bar claro en modo claro -> iconos oscuros; oscuro en modo oscuro -> iconos claros
                int appearance = isDark ? 0 : WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                ctrl.setSystemBarsAppearance(
                        appearance,
                        WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                                | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
                );
            }
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            int flags = window.getDecorView().getSystemUiVisibility();
            flags &= ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            if (isDark) {
                flags &= ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            } else {
                flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            }
            window.getDecorView().setSystemUiVisibility(flags);
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void setupWebView() {
        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);

        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, false);

        webView.addJavascriptInterface(new NativeBridge(), "AndroidApp");

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                if (newProgress < 100) {
                    topProgress.setVisibility(View.VISIBLE);
                    topProgress.setProgress(newProgress);
                } else {
                    topProgress.setVisibility(View.GONE);
                }
            }
        });

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                String url = request != null && request.getUrl() != null ? request.getUrl().toString() : "";
                if (UrlPolicy.isInAppUrl(url)) {
                    return false;
                }
                if (UrlPolicy.isSafeExternalUrl(url)) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
                    } catch (Exception ignored) {
                        // Sin navegador externo disponible
                    }
                }
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                if (!mainFrameError) {
                    offlineView.setVisibility(View.GONE);
                    webView.setVisibility(View.VISIBLE);
                    hideSplashSmoothly();
                    injectThemeSyncObserver();
                }
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                super.onReceivedError(view, request, error);
                if (request != null && request.isForMainFrame()) {
                    mainFrameError = true;
                    String desc = error != null && error.getDescription() != null
                            ? error.getDescription().toString()
                            : "No se pudo conectar con el servidor.";
                    showOfflineScreen("Verifica tu conexión a internet e intenta nuevamente.\n(" + desc + ")");
                }
            }
        });
    }

    private void injectThemeSyncObserver() {
        String js = "(function(){"
                + "if(window.__ccThemeHook) return; window.__ccThemeHook = true;"
                + "function sync(){ if(window.AndroidApp){"
                + "  var t = document.documentElement.getAttribute('data-theme') || 'light';"
                + "  window.AndroidApp.setNativeTheme(t === 'dark');"
                + "}}"
                + "sync();"
                + "new MutationObserver(sync).observe(document.documentElement, {attributes:true, attributeFilter:['data-theme']});"
                + "})();";
        webView.evaluateJavascript(js, null);
    }

    private void loadAppUrl() {
        if (!isNetworkAvailable()) {
            showOfflineScreen("No detectamos conexión a internet en tu dispositivo.");
            return;
        }
        mainFrameError = false;
        offlineView.setVisibility(View.GONE);
        webView.setVisibility(View.VISIBLE);
        webView.loadUrl(UrlPolicy.APP_HOME_URL);
    }

    private void hideSplashSmoothly() {
        if (splashOverlay.getVisibility() == View.VISIBLE) {
            splashOverlay.animate()
                    .alpha(0f)
                    .setDuration(240)
                    .withEndAction(() -> splashOverlay.setVisibility(View.GONE))
                    .start();
        }
    }

    private void showOfflineScreen(String detail) {
        splashOverlay.setVisibility(View.GONE);
        topProgress.setVisibility(View.GONE);
        webView.setVisibility(View.GONE);
        offlineDetail.setText(detail);
        offlineView.setVisibility(View.VISIBLE);
    }

    private boolean isNetworkAvailable() {
        ConnectivityManager cm = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
        if (cm == null) return true;
        Network active = cm.getActiveNetwork();
        if (active == null) return false;
        NetworkCapabilities caps = cm.getNetworkCapabilities(active);
        return caps != null && (
                caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
                        || caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)
                        || caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)
        );
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (offlineView.getVisibility() == View.VISIBLE) {
            finish();
            return;
        }
        // Si hay una hoja inferior o diálogo abierto en la web, lo cerramos sin salir de la app
        String closeUiJs = "(function(){"
                + "var sb = document.getElementById('sheetBackdrop');"
                + "if(sb && !sb.classList.contains('hidden')){"
                + "  var closeBtn = document.getElementById('sheetClose');"
                + "  if(closeBtn) closeBtn.click(); else sb.click();"
                + "  return 'closed';"
                + "}"
                + "var dlg = document.querySelector('dialog[open]');"
                + "if(dlg){ dlg.close('cancel'); return 'closed'; }"
                + "return 'none';"
                + "})();";

        webView.evaluateJavascript(closeUiJs, value -> {
            if ("\"closed\"".equals(value)) {
                return;
            }
            if (webView.canGoBack()) {
                webView.goBack();
                return;
            }
            long now = SystemClock.elapsedRealtime();
            if (now - lastBackPressAt < 2000L) {
                finish();
            } else {
                lastBackPressAt = now;
                Toast.makeText(this, "Presiona Atrás otra vez para salir", Toast.LENGTH_SHORT).show();
            }
        });
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) {
            webView.onResume();
        }
    }

    @Override
    protected void onPause() {
        if (webView != null) {
            webView.onPause();
        }
        super.onPause();
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        if (webView != null) {
            webView.saveState(outState);
        }
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.destroy();
        }
        super.onDestroy();
    }

    private class NativeBridge {
        @JavascriptInterface
        public void setNativeTheme(boolean isDark) {
            runOnUiThread(() -> applySystemBarsTheme(isDark));
        }
    }
}
