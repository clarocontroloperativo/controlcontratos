package pe.claro.controlcontratos;

import java.net.URI;
import java.util.Locale;

/**
 * Política de seguridad y navegación de URLs para el WebView de ControlContratos.
 * Mantiene dentro de la app únicamente el origen oficial HTTPS de GitHub Pages.
 */
public final class UrlPolicy {

    public static final String APP_HOME_URL = "https://clarocontroloperativo.github.io/controlcontratos/";
    public static final String ALLOWED_HOST = "clarocontroloperativo.github.io";
    public static final String ALLOWED_PATH_PREFIX = "/controlcontratos";
    public static final String ALLOWED_API_HOST = "controlcontratos-api-809320098573.us-west2.run.app";
    public static final String ALLOWED_PUSH_HOST = "ntfy.sh";

    private UrlPolicy() {}

    public static boolean isInAppUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.trim().isEmpty()) {
            return false;
        }
        try {
            URI uri = URI.create(rawUrl.trim());
            String scheme = uri.getScheme();
            String host = uri.getHost();
            String path = uri.getPath();

            if (scheme == null || !"https".equals(scheme.toLowerCase(Locale.US))) {
                return false;
            }
            if (host == null || !ALLOWED_HOST.equals(host.toLowerCase(Locale.US))) {
                return false;
            }
            if (path == null) {
                return false;
            }
            if (path.toLowerCase(Locale.US).endsWith(".apk")) {
                return false;
            }
            return path.equals(ALLOWED_PATH_PREFIX) || path.startsWith(ALLOWED_PATH_PREFIX + "/");
        } catch (IllegalArgumentException e) {
            return false;
        }
    }

    public static boolean isAllowedApiUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.trim().isEmpty()) {
            return false;
        }
        try {
            URI uri = URI.create(rawUrl.trim());
            String scheme = uri.getScheme();
            String host = uri.getHost();
            if (scheme == null || !"https".equals(scheme.toLowerCase(Locale.US))) {
                return false;
            }
            return host != null && ALLOWED_API_HOST.equals(host.toLowerCase(Locale.US));
        } catch (IllegalArgumentException e) {
            return false;
        }
    }

    public static boolean isAllowedPushBrokerUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.trim().isEmpty()) {
            return false;
        }
        try {
            URI uri = URI.create(rawUrl.trim());
            String scheme = uri.getScheme();
            String host = uri.getHost();
            if (scheme == null || !"https".equals(scheme.toLowerCase(Locale.US))) {
                return false;
            }
            return host != null && ALLOWED_PUSH_HOST.equals(host.toLowerCase(Locale.US));
        } catch (IllegalArgumentException e) {
            return false;
        }
    }

    public static boolean isSafeExternalUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.trim().isEmpty()) {
            return false;
        }
        try {
            URI uri = URI.create(rawUrl.trim());
            String scheme = uri.getScheme();
            if (scheme == null) {
                return false;
            }
            String lower = scheme.toLowerCase(Locale.US);
            return "https".equals(lower) || "http".equals(lower) || "mailto".equals(lower) || "tel".equals(lower);
        } catch (IllegalArgumentException e) {
            return false;
        }
    }
}
