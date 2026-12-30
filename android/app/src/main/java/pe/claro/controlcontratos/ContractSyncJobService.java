package pe.claro.controlcontratos;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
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
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Servicio periódico en segundo plano (JobScheduler nativo) que verifica nuevos contratos
 * por entregar y nuevas regularizaciones incluso cuando la app está cerrada.
 */
public class ContractSyncJobService extends JobService {

    public static final String PREFS_NAME = "cc_native_sync";
    public static final String KEY_API_BASE = "api_base";
    public static final String KEY_TOKEN = "jwt_token";
    public static final String KEY_USER_ID = "user_id";
    public static final String KEY_KNOWN_JSON = "known_contracts_json";
    public static final String KEY_ENABLED = "notif_enabled";

    private static final int JOB_ID = 4102;
    private static final long SYNC_INTERVAL_MS = 15L * 60L * 1000L; // Mínimo nativo JobScheduler (15 min)

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private volatile boolean cancelled = false;

    public static void schedule(Context context) {
        if (context == null) return;
        JobScheduler scheduler = (JobScheduler) context.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        if (scheduler == null) return;

        ComponentName component = new ComponentName(context, ContractSyncJobService.class);
        JobInfo.Builder builder = new JobInfo.Builder(JOB_ID, component)
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPeriodic(SYNC_INTERVAL_MS)
                .setPersisted(true);
        scheduler.schedule(builder.build());
    }

    public static void cancel(Context context) {
        if (context == null) return;
        JobScheduler scheduler = (JobScheduler) context.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        if (scheduler != null) {
            scheduler.cancel(JOB_ID);
        }
    }

    @Override
    public boolean onStartJob(JobParameters params) {
        cancelled = false;
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        boolean enabled = prefs.getBoolean(KEY_ENABLED, true);
        String apiBase = prefs.getString(KEY_API_BASE, "");
        String token = prefs.getString(KEY_TOKEN, "");

        if (!enabled || token.isEmpty() || !UrlPolicy.isAllowedApiUrl(apiBase) || !NotificationHelper.hasPermission(this)) {
            return false;
        }

        executor.execute(() -> {
            try {
                runSyncCheck(prefs, apiBase, token);
            } catch (Exception ignored) {
                // Reintento silencioso en el siguiente ciclo programado
            } finally {
                jobFinished(params, false);
            }
        });
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        cancelled = true;
        return true;
    }

    @Override
    public void onDestroy() {
        executor.shutdownNow();
        super.onDestroy();
    }

    private void runSyncCheck(SharedPreferences prefs, String apiBase, String token) throws Exception {
        if (cancelled) return;
        String endpoint = apiBase.replaceAll("/+$", "") + "/contracts";
        HttpURLConnection conn = (HttpURLConnection) new URL(endpoint).openConnection();
        conn.setRequestMethod("GET");
        conn.setConnectTimeout(10_000);
        conn.setReadTimeout(12_000);
        conn.setRequestProperty("Authorization", "Bearer " + token);
        conn.setRequestProperty("Accept", "application/json");

        try {
            int code = conn.getResponseCode();
            if (code == 401 || code == 403) {
                prefs.edit().remove(KEY_TOKEN).remove(KEY_USER_ID).apply();
                cancel(this);
                return;
            }
            if (code < 200 || code >= 300) {
                return;
            }

            String rawBody = readStream(conn.getInputStream());
            if (cancelled || rawBody.isEmpty()) return;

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

            String knownJson = prefs.getString(KEY_KNOWN_JSON, "");
            Map<String, ContractDiffEvaluator.KnownState> prevKnown = parseKnownJson(knownJson);
            ContractDiffEvaluator.Result result = ContractDiffEvaluator.evaluate(prevKnown, records);

            prefs.edit().putString(KEY_KNOWN_JSON, serializeKnownMap(result.nextKnown)).apply();

            for (ContractDiffEvaluator.AlertItem alert : result.alerts) {
                NotificationHelper.showNotification(this, alert.tag, alert.title, alert.body, alert.tab);
            }
        } finally {
            conn.disconnect();
        }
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
