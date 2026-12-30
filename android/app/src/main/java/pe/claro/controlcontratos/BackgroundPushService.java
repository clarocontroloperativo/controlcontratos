package pe.claro.controlcontratos;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.net.ConnectivityManager;
import android.net.Network;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.os.SystemClock;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;

/**
 * Servicio persistente gratuito de alertas en tiempo real que mantiene una escucha
 * ultra-liviana sobre ntfy.sh para entregar notificaciones en menos de 1 segundo
 * incluso cuando la aplicación está cerrada o con la pantalla apagada.
 */
public class BackgroundPushService extends Service {

    private static final int FOREGROUND_NOTIF_ID = 7001;
    private static final long INITIAL_BACKOFF_MS = 3_000L;
    private static final long MAX_BACKOFF_MS = 60_000L;

    private static volatile boolean running = false;

    private volatile boolean stopRequested = false;
    private volatile HttpURLConnection activeConn = null;
    private volatile Network lastNetwork = null;
    private volatile long lastOpenSyncAt = 0L;
    private Thread listenerThread = null;
    private ConnectivityManager.NetworkCallback networkCallback = null;

    public static boolean isRunning() {
        return running;
    }

    public static void startIfEligible(Context context) {
        if (context == null) return;
        Context appCtx = context.getApplicationContext();
        if (!ContractSyncClient.isSessionActiveForAlerts(appCtx)) {
            stop(appCtx);
            return;
        }
        Intent intent = new Intent(appCtx, BackgroundPushService.class);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                appCtx.startForegroundService(intent);
            } else {
                appCtx.startService(intent);
            }
        } catch (Exception ignored) {
            // En caso de restricción temporal de Android 12+, JobScheduler actuará de respaldo
        }
    }

    public static void stop(Context context) {
        if (context == null) return;
        Context appCtx = context.getApplicationContext();
        try {
            appCtx.stopService(new Intent(appCtx, BackgroundPushService.class));
        } catch (Exception ignored) {
            // Sin servicio activo
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        running = true;
        if (!startForegroundSafe()) {
            stopSelf();
            return;
        }
        registerNetworkCallback();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (!startForegroundSafe()) {
            stopSelf();
            return START_NOT_STICKY;
        }
        if (!ContractSyncClient.isSessionActiveForAlerts(this)) {
            stopSelf();
            return START_NOT_STICKY;
        }
        startListenerLoopIfNeeded();
        return START_STICKY;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        super.onTaskRemoved(rootIntent);
        // Si el usuario desliza la app fuera de recientes, reprogramamos el servicio al instante
        if (ContractSyncClient.isSessionActiveForAlerts(this)) {
            scheduleRestartAlarm(this);
        }
    }

    @Override
    public void onDestroy() {
        stopRequested = true;
        running = false;
        unregisterNetworkCallback();
        disconnectActiveStream();
        if (listenerThread != null) {
            listenerThread.interrupt();
            listenerThread = null;
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private boolean startForegroundSafe() {
        try {
            Notification notif = NotificationHelper.buildForegroundServiceNotification(this);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startForeground(
                        FOREGROUND_NOTIF_ID,
                        notif,
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING
                );
            } else {
                startForeground(FOREGROUND_NOTIF_ID, notif);
            }
            return true;
        } catch (Exception ignored) {
            // Si el sistema bloqueó startForeground (Android 12–15), detenemos limpiamente y JobScheduler cubre el respaldo
            return false;
        }
    }

    private synchronized void startListenerLoopIfNeeded() {
        if (listenerThread != null && listenerThread.isAlive()) {
            return;
        }
        stopRequested = false;
        listenerThread = new Thread(this::runPushLoop, "cc-push-listener");
        listenerThread.setDaemon(true);
        listenerThread.start();
    }

    private void runPushLoop() {
        long backoffMs = INITIAL_BACKOFF_MS;

        while (!stopRequested) {
            if (!ContractSyncClient.isSessionActiveForAlerts(this)) {
                stopSelf();
                return;
            }

            if (!ContractSyncClient.ensurePushConfig(this)) {
                sleepQuietly(backoffMs);
                backoffMs = Math.min(backoffMs * 2L, MAX_BACKOFF_MS);
                continue;
            }

            SharedPreferences p = ContractSyncClient.prefs(this);
            String broker = p.getString(ContractSyncClient.KEY_PUSH_BROKER, "");
            String topic = p.getString(ContractSyncClient.KEY_PUSH_TOPIC, "");
            String lastId = p.getString(ContractSyncClient.KEY_LAST_PUSH_ID, "");

            if (!UrlPolicy.isAllowedPushBrokerUrl(broker) || topic.trim().isEmpty()) {
                sleepQuietly(backoffMs);
                backoffMs = Math.min(backoffMs * 2L, MAX_BACKOFF_MS);
                continue;
            }

            boolean connectedOnce = false;
            HttpURLConnection conn = null;
            try {
                String encodedTopic = URLEncoder.encode(topic.trim(), "UTF-8");
                String streamUrl = broker.replaceAll("/+$", "") + "/" + encodedTopic + "/json";
                if (!lastId.trim().isEmpty()) {
                    streamUrl += "?since=" + URLEncoder.encode(lastId.trim(), "UTF-8");
                }

                conn = (HttpURLConnection) new URL(streamUrl).openConnection();
                conn.setRequestMethod("GET");
                conn.setConnectTimeout(15_000);
                conn.setReadTimeout(90_000); // ntfy envía keepalive ~45s
                conn.setRequestProperty("Accept", "application/x-ndjson, application/json");
                conn.setRequestProperty("Cache-Control", "no-cache");
                activeConn = conn;

                int code = conn.getResponseCode();
                if (code >= 200 && code < 300) {
                    connectedOnce = true;
                    backoffMs = INITIAL_BACKOFF_MS;
                    try (BufferedReader reader = new BufferedReader(
                            new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
                        String line;
                        while (!stopRequested && (line = reader.readLine()) != null) {
                            String trimmed = line.trim();
                            if (trimmed.isEmpty()) continue;
                            handleBrokerEvent(trimmed);
                        }
                    }
                }
            } catch (Exception ignored) {
                // Corte de red o timeout de lectura: reconexión automática con backoff
            } finally {
                if (activeConn == conn) {
                    activeConn = null;
                }
                if (conn != null) {
                    try { conn.disconnect(); } catch (Exception ignored) {}
                }
            }

            if (stopRequested) return;
            sleepQuietly(connectedOnce ? 2_000L : backoffMs);
            if (!connectedOnce) {
                backoffMs = Math.min(backoffMs * 2L, MAX_BACKOFF_MS);
            }
        }
    }

    private void handleBrokerEvent(String jsonLine) {
        try {
            JSONObject msg = new JSONObject(jsonLine);
            String event = msg.optString("event", "");
            if ("open".equals(event)) {
                // Al abrir o reconectar el canal en 2º plano, verificamos si hubo cambios durante cortes de señal
                long now = SystemClock.elapsedRealtime();
                if (!MainActivity.isAppInForeground() && (now - lastOpenSyncAt > 10_000L)) {
                    lastOpenSyncAt = now;
                    PowerManager.WakeLock wl = acquireShortWakeLock();
                    try {
                        ContractSyncClient.syncAndNotify(this);
                    } finally {
                        releaseWakeLockQuietly(wl);
                    }
                }
                return;
            }
            if (!"message".equals(event)) {
                return;
            }
            String msgId = msg.optString("id", "");
            if (!msgId.isEmpty()) {
                ContractSyncClient.prefs(this)
                        .edit()
                        .putString(ContractSyncClient.KEY_LAST_PUSH_ID, msgId)
                        .apply();
            }

            if (MainActivity.isAppInForeground()) {
                MainActivity.notifyPushPingIfVisible();
                return;
            }

            PowerManager.WakeLock wl = acquireShortWakeLock();
            try {
                ContractSyncClient.syncAndNotify(this);
            } finally {
                releaseWakeLockQuietly(wl);
            }
        } catch (Exception ignored) {
            // Línea malformada o error transitorio
        }
    }

    private PowerManager.WakeLock acquireShortWakeLock() {
        try {
            PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
            if (pm != null) {
                PowerManager.WakeLock wl = pm.newWakeLock(
                        PowerManager.PARTIAL_WAKE_LOCK,
                        "ContratosClaro:PushWakeLock"
                );
                wl.setReferenceCounted(false);
                wl.acquire(10_000L);
                return wl;
            }
        } catch (Exception ignored) {
            // Sin wake lock disponible
        }
        return null;
    }

    private static void releaseWakeLockQuietly(PowerManager.WakeLock wl) {
        if (wl != null) {
            try {
                if (wl.isHeld()) wl.release();
            } catch (Exception ignored) {}
        }
    }

    private void registerNetworkCallback() {
        try {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
            if (cm == null) return;
            networkCallback = new ConnectivityManager.NetworkCallback() {
                @Override
                public void onAvailable(Network network) {
                    Network prev = lastNetwork;
                    lastNetwork = network;
                    // Al cambiar entre Wi-Fi y datos móviles, cerramos el socket viejo para reconectar al instante
                    if (prev != null && !prev.equals(network)) {
                        disconnectActiveStream();
                    }
                    if (!stopRequested && !MainActivity.isAppInForeground()) {
                        new Thread(() -> {
                            PowerManager.WakeLock wl = acquireShortWakeLock();
                            try {
                                ContractSyncClient.syncAndNotify(BackgroundPushService.this);
                            } finally {
                                releaseWakeLockQuietly(wl);
                            }
                        }, "cc-net-sync").start();
                    }
                }
            };
            cm.registerDefaultNetworkCallback(networkCallback);
        } catch (Exception ignored) {
            // Sin callback de red disponible
        }
    }

    private void unregisterNetworkCallback() {
        if (networkCallback == null) return;
        try {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
            if (cm != null) {
                cm.unregisterNetworkCallback(networkCallback);
            }
        } catch (Exception ignored) {
            // Ya desregistrado
        } finally {
            networkCallback = null;
        }
    }

    private void disconnectActiveStream() {
        HttpURLConnection conn = activeConn;
        activeConn = null;
        if (conn != null) {
            try { conn.disconnect(); } catch (Exception ignored) {}
        }
    }

    private static void sleepQuietly(long ms) {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException ignored) {
            // Despertado por parada o reconexión
        }
    }

    private static void scheduleRestartAlarm(Context context) {
        try {
            AlarmManager am = (AlarmManager) context.getSystemService(ALARM_SERVICE);
            if (am == null) return;
            Intent restartIntent = new Intent(context, BootReceiver.class);
            restartIntent.setAction(BootReceiver.ACTION_RESTART_PUSH);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                flags |= PendingIntent.FLAG_IMMUTABLE;
            }
            PendingIntent pi = PendingIntent.getBroadcast(context, 7002, restartIntent, flags);
            am.set(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + 2_500L, pi);
        } catch (Exception ignored) {
            // Fallback por JobScheduler
        }
    }
}
