package pe.claro.controlcontratos;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.os.SystemClock;
import android.provider.Settings;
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

    private static final int COLOR_BRAND_RED = Color.parseColor("#DB281D");
    private static final int COLOR_DARK_SURFACE = Color.parseColor("#141418");
    private static final int COLOR_LIGHT_NAV = Color.parseColor("#FFFFFF");
    private static final int REQ_NOTIF_PERMISSION = 9101;
    private static final String KEY_NOTIF_ASKED = "notif_permission_asked";
    private static final String KEY_LAST_VERSION_CODE = "last_seen_version_code";

    private static volatile MainActivity foregroundInstance = null;

    public static boolean isAppInForeground() {
        return foregroundInstance != null;
    }

    public static void notifyPushPingIfVisible() {
        MainActivity inst = foregroundInstance;
        if (inst == null) return;
        inst.runOnUiThread(() -> {
            if (inst.webView != null && inst.pageLoaded) {
                inst.webView.evaluateJavascript("window.__ccOnAppResume && window.__ccOnAppResume();", null);
            }
        });
    }

    private View rootContainer;
    private WebView webView;
    private LinearLayout splashOverlay;
    private LinearLayout offlineView;
    private TextView offlineDetail;
    private ProgressBar topProgress;

    private boolean mainFrameError = false;
    private boolean pageLoaded = false;
    private long lastBackPressAt = 0L;
    private String pendingTargetTab = null;

    @SuppressWarnings("deprecation")
    private long getCurrentVersionCode() {
        try {
            PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                return info.getLongVersionCode();
            }
            return info.versionCode;
        } catch (Exception e) {
            return 0L;
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        NotificationHelper.ensureChannel(this);
        BackgroundPushService.startIfEligible(this);
        extractTargetTab(getIntent());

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

        // Al actualizar el APK a una nueva versión, limpiamos caché del WebView una vez para cargar la UI nueva al instante
        long currentCode = getCurrentVersionCode();
        long prevCode = syncPrefs().getLong(KEY_LAST_VERSION_CODE, -1L);
        if (currentCode > 0L && prevCode != currentCode) {
            webView.clearCache(true);
            syncPrefs().edit().putLong(KEY_LAST_VERSION_CODE, currentCode).apply();
        }

        btnRetry.setOnClickListener(v -> loadAppUrl());

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState);
            splashOverlay.setVisibility(View.GONE);
            pageLoaded = true;
            dispatchPendingTargetTab();
        } else {
            loadAppUrl();
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        extractTargetTab(intent);
        dispatchPendingTargetTab();
    }

    private void extractTargetTab(Intent intent) {
        if (intent == null) return;
        String tab = intent.getStringExtra(NotificationHelper.EXTRA_TARGET_TAB);
        if ("contracts".equals(tab) || "regularization".equals(tab)) {
            pendingTargetTab = tab;
        }
    }

    private void dispatchPendingTargetTab() {
        if (!pageLoaded || webView == null || pendingTargetTab == null) return;
        final String tab = pendingTargetTab;
        pendingTargetTab = null;
        webView.post(() -> {
            if (webView != null) {
                webView.evaluateJavascript(
                        "window.__ccOpenTab && window.__ccOpenTab('" + tab + "');",
                        null
                );
            }
        });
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

        webView.setDownloadListener((url, userAgent, contentDisposition, mimetype, contentLength) -> {
            if (UrlPolicy.isSafeExternalUrl(url)) {
                openUrlInExternalBrowser(url);
            }
        });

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
                    pageLoaded = true;
                    offlineView.setVisibility(View.GONE);
                    webView.setVisibility(View.VISIBLE);
                    hideSplashSmoothly();
                    injectThemeSyncObserver();
                    dispatchPendingTargetTab();
                }
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                super.onReceivedError(view, request, error);
                if (request != null && request.isForMainFrame()) {
                    mainFrameError = true;
                    pageLoaded = false;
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
        pageLoaded = false;
        offlineView.setVisibility(View.GONE);
        webView.setVisibility(View.VISIBLE);
        String url = UrlPolicy.APP_HOME_URL;
        if ("regularization".equals(pendingTargetTab)) {
            url = UrlPolicy.APP_HOME_URL + "?tab=regularization";
        }
        webView.loadUrl(url);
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
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_NOTIF_PERMISSION) {
            boolean granted = grantResults != null
                    && grantResults.length > 0
                    && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            if (granted) {
                NotificationHelper.ensureChannel(this);
                BackgroundPushService.startIfEligible(this);
            }
            if (webView != null && pageLoaded) {
                webView.evaluateJavascript(
                        "window.__ccNativeNotifPermission && window.__ccNativeNotifPermission(" + granted + ");",
                        null
                );
            }
        }
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (offlineView.getVisibility() == View.VISIBLE) {
            finish();
            return;
        }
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
        foregroundInstance = this;
        BackgroundPushService.startIfEligible(this);
        if (webView != null) {
            webView.onResume();
            if (pageLoaded) {
                webView.evaluateJavascript("window.__ccOnAppResume && window.__ccOnAppResume();", null);
            }
        }
    }

    @Override
    protected void onPause() {
        if (foregroundInstance == this) {
            foregroundInstance = null;
        }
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
        if (foregroundInstance == this) {
            foregroundInstance = null;
        }
        if (webView != null) {
            webView.destroy();
        }
        super.onDestroy();
    }

    private SharedPreferences syncPrefs() {
        return getSharedPreferences(ContractSyncClient.PREFS_NAME, MODE_PRIVATE);
    }

    private class NativeBridge {
        @JavascriptInterface
        public void setNativeTheme(boolean isDark) {
            runOnUiThread(() -> applySystemBarsTheme(isDark));
        }

        @JavascriptInterface
        public void notify(String tag, String title, String body, String tab) {
            runOnUiThread(() -> NotificationHelper.showNotification(MainActivity.this, tag, title, body, tab));
        }

        @JavascriptInterface
        public String getNotificationPermissionState() {
            if (NotificationHelper.hasPermission(MainActivity.this)) {
                return "granted";
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                boolean asked = syncPrefs().getBoolean(KEY_NOTIF_ASKED, false);
                if (!asked || shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS)) {
                    return "prompt";
                }
                return "denied";
            }
            return "granted";
        }

        @JavascriptInterface
        public void requestNotificationPermission() {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                    && !NotificationHelper.hasPermission(MainActivity.this)) {
                runOnUiThread(() -> {
                    syncPrefs().edit().putBoolean(KEY_NOTIF_ASKED, true).apply();
                    requestPermissions(
                            new String[]{Manifest.permission.POST_NOTIFICATIONS},
                            REQ_NOTIF_PERMISSION
                    );
                });
            }
        }

        @JavascriptInterface
        public void setNotificationsEnabled(boolean enabled) {
            syncPrefs().edit().putBoolean(ContractSyncClient.KEY_ENABLED, enabled).apply();
            if (enabled) {
                ContractSyncJobService.schedule(MainActivity.this);
                BackgroundPushService.startIfEligible(MainActivity.this);
            } else {
                ContractSyncJobService.cancel(MainActivity.this);
                BackgroundPushService.stop(MainActivity.this);
            }
        }

        @JavascriptInterface
        public void syncSession(String apiBase, String token, String userId) {
            if (token == null || token.trim().isEmpty() || !UrlPolicy.isAllowedApiUrl(apiBase)) {
                return;
            }
            String cleanUser = userId == null ? "" : userId.trim();
            SharedPreferences prefs = syncPrefs();
            String prevUser = prefs.getString(ContractSyncClient.KEY_USER_ID, "");
            SharedPreferences.Editor ed = prefs.edit()
                    .putString(ContractSyncClient.KEY_API_BASE, apiBase.trim())
                    .putString(ContractSyncClient.KEY_TOKEN, token.trim())
                    .putString(ContractSyncClient.KEY_USER_ID, cleanUser);
            if (!prevUser.isEmpty() && !prevUser.equals(cleanUser)) {
                ed.remove(ContractSyncClient.KEY_KNOWN_JSON)
                        .remove(ContractSyncClient.KEY_PUSH_TOPIC)
                        .remove(ContractSyncClient.KEY_LAST_PUSH_ID);
            }
            ed.apply();
            ContractSyncJobService.schedule(MainActivity.this);
            BackgroundPushService.startIfEligible(MainActivity.this);
        }

        @JavascriptInterface
        public void syncPushConfig(String brokerUrl, String topic) {
            ContractSyncClient.savePushConfig(MainActivity.this, brokerUrl, topic);
            BackgroundPushService.startIfEligible(MainActivity.this);
        }

        @JavascriptInterface
        public void clearSession() {
            syncPrefs().edit()
                    .remove(ContractSyncClient.KEY_TOKEN)
                    .remove(ContractSyncClient.KEY_USER_ID)
                    .remove(ContractSyncClient.KEY_KNOWN_JSON)
                    .remove(ContractSyncClient.KEY_PUSH_TOPIC)
                    .remove(ContractSyncClient.KEY_LAST_PUSH_ID)
                    .apply();
            ContractSyncJobService.cancel(MainActivity.this);
            BackgroundPushService.stop(MainActivity.this);
        }

        @JavascriptInterface
        public void syncKnownContracts(String knownJson) {
            ContractSyncClient.saveKnownJson(MainActivity.this, knownJson);
        }

        @JavascriptInterface
        public boolean isBackgroundPushRunning() {
            return BackgroundPushService.isRunning();
        }

        @JavascriptInterface
        public boolean isBatteryOptimizationIgnored() {
            try {
                PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
                return pm == null || pm.isIgnoringBatteryOptimizations(getPackageName());
            } catch (Exception e) {
                return true;
            }
        }

        @JavascriptInterface
        @SuppressLint("BatteryLife")
        public void requestIgnoreBatteryOptimizations() {
            runOnUiThread(() -> {
                try {
                    Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                    intent.setData(Uri.parse("package:" + getPackageName()));
                    startActivity(intent);
                } catch (Exception e) {
                    try {
                        startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
                    } catch (Exception ignored) {
                        Toast.makeText(MainActivity.this, "Abre Ajustes > Batería > Sin restricciones", Toast.LENGTH_LONG).show();
                    }
                }
            });
        }

        @JavascriptInterface
        @SuppressWarnings("deprecation")
        public long getAppVersionCode() {
            try {
                PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    return info.getLongVersionCode();
                }
                return info.versionCode;
            } catch (Exception e) {
                return 0L;
            }
        }

        @JavascriptInterface
        public String getAppVersionName() {
            try {
                PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
                return info.versionName != null ? info.versionName : "";
            } catch (Exception e) {
                return "";
            }
        }

        @JavascriptInterface
        public void openExternalUrl(String url) {
            if (!UrlPolicy.isSafeExternalUrl(url)) {
                return;
            }
            runOnUiThread(() -> openUrlInExternalBrowser(url));
        }

        @JavascriptInterface
        public void clearWebCacheAndReload() {
            runOnUiThread(() -> {
                if (webView != null) {
                    webView.clearCache(true);
                    webView.reload();
                }
            });
        }
    }

    private void openUrlInExternalBrowser(String url) {
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(intent);
        } catch (Exception ignored) {
            Toast.makeText(this, "No se pudo abrir el enlace de descarga", Toast.LENGTH_SHORT).show();
        }
    }
}
