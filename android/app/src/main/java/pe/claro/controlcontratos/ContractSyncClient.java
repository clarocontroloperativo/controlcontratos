package pe.claro.controlcontratos;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Cliente sincronizado para consultar el backend en Cloud Run, evaluar cambios
 * con ContractDiffEvaluator y disparar notificaciones nativas sin duplicados.
 */
public final class ContractSyncClient {

    public static final String PREFS_NAME = "cc_native_sync";
    public static final String KEY_API_BASE = "api_base";
    public static final String KEY_TOKEN = "jwt_token";
    public static final String KEY_USER_ID = "user_id";
    public static final String KEY_KNOWN_JSON = "known_contracts_json";
    public static final String KEY_ENABLED = "notif_enabled";
    public static final String KEY_PUSH_BROKER = "push_broker";
    public static final String KEY_PUSH_TOPIC = "push_topic";
    public static final String KEY_LAST_PUSH_ID = "last_push_id";

    private static final Object SYNC_LOCK = new Object();

    private ContractSyncClient() {}

    public static SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    public static boolean isSessionActiveForAlerts(Context context) {
        if (context == null) return false;
        SharedPreferences p = prefs(context);
        boolean enabled = p.getBoolean(KEY_ENABLED, true);
        String apiBase = p.getString(KEY_API_BASE, "");
        String token = p.getString(KEY_TOKEN, "");
        return enabled
                && !token.trim().isEmpty()
                && UrlPolicy.isAllowedApiUrl(apiBase)
                && NotificationHelper.hasPermission(context);
    }

    public static void saveKnownJson(Context context, String knownJson) {
        if (context == null || knownJson == null) return;
        synchronized (SYNC_LOCK) {
            prefs(context).edit().putString(KEY_KNOWN_JSON, knownJson).apply();
        }
    }

    public static void savePushConfig(Context context, String broker, String topic) {
        if (context == null) return;
        if (!UrlPolicy.isAllowedPushBrokerUrl(broker) || topic == null || topic.trim().isEmpty()) {
            return;
        }
        String cleanBroker = broker.trim().replaceAll("/+$", "");
        String cleanTopic = topic.trim();
        SharedPreferences p = prefs(context);
        String prevTopic = p.getString(KEY_PUSH_TOPIC, "");
        SharedPreferences.Editor ed = p.edit()
                .putString(KEY_PUSH_BROKER, cleanBroker)
                .putString(KEY_PUSH_TOPIC, cleanTopic);
        if (!cleanTopic.equals(prevTopic)) {
            ed.remove(KEY_LAST_PUSH_ID);
        }
        ed.apply();
    }

    /**
     * Si el usuario actualizó el APK manteniendo sesión iniciada y aún no tenía
     * push_topic guardado, lo obtiene automáticamente de GET /auth/push-config.
     */
    public static boolean ensurePushConfig(Context context) {
        if (context == null) return false;
        SharedPreferences p = prefs(context);
        String broker = p.getString(KEY_PUSH_BROKER, "");
        String topic = p.getString(KEY_PUSH_TOPIC, "");
        if (UrlPolicy.isAllowedPushBrokerUrl(broker) && !topic.trim().isEmpty()) {
            return true;
        }

        String apiBase = p.getString(KEY_API_BASE, "");
        String token = p.getString(KEY_TOKEN, "");
        if (token.trim().isEmpty() || !UrlPolicy.isAllowedApiUrl(apiBase)) {
            return false;
        }

        HttpURLConnection conn = null;
        try {
            String endpoint = apiBase.replaceAll("/+$", "") + "/auth/push-config";
            conn = (HttpURLConnection) new URL(endpoint).openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(10_000);
            conn.setReadTimeout(10_000);
            conn.setRequestProperty("Authorization", "Bearer " + token);
            conn.setRequestProperty("Accept", "application/json");

            int code = conn.getResponseCode();
            if (code == 401 || code == 403) {
                clearAuthOnInvalidToken(context);
                return false;
            }
            if (code < 200 || code >= 300) {
                return false;
            }

            String raw = readStream(conn.getInputStream());
            if (raw.isEmpty()) return false;
            JSONObject root = new JSONObject(raw);
            JSONObject push = root.optJSONObject("push");
            if (push == null) return false;
            String remoteBroker = push.optString("broker", "");
            String remoteTopic = push.optString("topic", "");
            if (UrlPolicy.isAllowedPushBrokerUrl(remoteBroker) && !remoteTopic.trim().isEmpty()) {
                savePushConfig(context, remoteBroker, remoteTopic);
                return true;
            }
        } catch (Exception ignored) {
            // Reintento en siguiente conexión
        } finally {
            if (conn != null) conn.disconnect();
        }
        return false;
    }

    public static void syncAndNotify(Context context) {
        if (!isSessionActiveForAlerts(context)) return;

        synchronized (SYNC_LOCK) {
            SharedPreferences p = prefs(context);
            String apiBase = p.getString(KEY_API_BASE, "");
            String token = p.getString(KEY_TOKEN, "");
            if (token.trim().isEmpty() || !UrlPolicy.isAllowedApiUrl(apiBase)) {
                return;
            }

            HttpURLConnection conn = null;
            try {
                String endpoint = apiBase.replaceAll("/+$", "") + "/contracts";
                conn = (HttpURLConnection) new URL(endpoint).openConnection();
                conn.setRequestMethod("GET");
                conn.setConnectTimeout(10_000);
                conn.setReadTimeout(12_000);
                conn.setRequestProperty("Authorization", "Bearer " + token);
                conn.setRequestProperty("Accept", "application/json");

                int code = conn.getResponseCode();
                if (code == 401 || code == 403) {
                    clearAuthOnInvalidToken(context);
                    return;
                }
                if (code < 200 || code >= 300) {
                    return;
                }

                String rawBody = readStream(conn.getInputStream());
                if (rawBody.isEmpty()) return;

                JSONObject root = new JSONObject(rawBody);
                JSONArray arr = root.optJSONArray("contracts");
                List<ContractDiffEvaluator.ContractRecord> records = new ArrayList<>();
                if (arr != null) {
                    for (int i = 0; i < arr.length(); i++) {
                        JSONObject item = arr.optJSONObject(i);
                        if (item == null) continue;
                        records.add(new ContractDiffEvaluator.ContractRecord(
                                item.optString("id", ""),
                                item.optString("clientName", ""),
                                item.optString("plan", ""),
                                item.optString("status", "pending"),
                                item.optString("reason", ""),
                                item.optString("dueDate", ""),
                                item.optString("nextDate", "")
                        ));
                    }
                }

                String knownJson = p.getString(KEY_KNOWN_JSON, "");
                Map<String, ContractDiffEvaluator.KnownState> prevKnown = parseKnownJson(knownJson);
                ContractDiffEvaluator.Result result = ContractDiffEvaluator.evaluate(prevKnown, records);

                p.edit().putString(KEY_KNOWN_JSON, serializeKnownMap(result.nextKnown)).apply();

                for (ContractDiffEvaluator.AlertItem alert : result.alerts) {
                    NotificationHelper.showNotification(context, alert.tag, alert.title, alert.body, alert.tab);
                }
            } catch (Exception ignored) {
                // Reintento silencioso ante cortes de red
            } finally {
                if (conn != null) conn.disconnect();
            }
        }
    }

    private static void clearAuthOnInvalidToken(Context context) {
        prefs(context).edit()
                .remove(KEY_TOKEN)
                .remove(KEY_USER_ID)
                .remove(KEY_PUSH_TOPIC)
                .remove(KEY_LAST_PUSH_ID)
                .apply();
        ContractSyncJobService.cancel(context);
        BackgroundPushService.stop(context);
    }

    private static Map<String, ContractDiffEvaluator.KnownState> parseKnownJson(String json) {
        if (json == null || json.trim().isEmpty()) {
            return null;
        }
        try {
            JSONObject obj = new JSONObject(json);
            Map<String, ContractDiffEvaluator.KnownState> map = new LinkedHashMap<>();
            Iterator<String> keys = obj.keys();
            while (keys.hasNext()) {
                String id = keys.next();
                JSONObject st = obj.optJSONObject(id);
                if (st != null) {
                    map.put(id, new ContractDiffEvaluator.KnownState(
                            st.optString("status", "pending"),
                            st.optString("nextDate", "")
                    ));
                }
            }
            return map;
        } catch (Exception e) {
            return null;
        }
    }

    private static String serializeKnownMap(Map<String, ContractDiffEvaluator.KnownState> map) {
        JSONObject root = new JSONObject();
        try {
            for (Map.Entry<String, ContractDiffEvaluator.KnownState> entry : map.entrySet()) {
                JSONObject val = new JSONObject();
                val.put("status", entry.getValue().status);
                val.put("nextDate", entry.getValue().nextDate);
                root.put(entry.getKey(), val);
            }
        } catch (Exception ignored) {
            // JSON vacío si falla
        }
        return root.toString();
    }

    private static String readStream(InputStream is) throws Exception {
        if (is == null) return "";
        StringBuilder sb = new StringBuilder();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) {
                sb.append(line);
            }
        }
        return sb.toString();
    }
}
