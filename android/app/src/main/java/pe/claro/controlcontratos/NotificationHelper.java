package pe.claro.controlcontratos;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.os.Build;

/**
 * Helper nativo para crear el canal y mostrar notificaciones de alta prioridad
 * en Android 7.0 a Android 15 (API 24–35) sin dependencias externas.
 */
public final class NotificationHelper {

    public static final String CHANNEL_ID = "contratos_alertas_v1";
    public static final String CHANNEL_NAME = "Contratos y Regularizaciones";
    public static final String CHANNEL_DESC = "Alertas de nuevos contratos por entregar y nuevas regularizaciones";
    public static final String SERVICE_CHANNEL_ID = "contratos_servicio_v1";
    public static final String SERVICE_CHANNEL_NAME = "Servicio de alertas en segundo plano";
    public static final String SERVICE_CHANNEL_DESC = "Mantiene activas las alertas instantáneas cuando la app está cerrada";
    public static final String EXTRA_TARGET_TAB = "cc_target_tab";

    private static final int COLOR_BRAND_RED = Color.parseColor("#DB281D");

    private NotificationHelper() {}

    public static void ensureChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        if (nm.getNotificationChannel(CHANNEL_ID) == null) {
            NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID,
                    CHANNEL_NAME,
                    NotificationManager.IMPORTANCE_HIGH
            );
            channel.setDescription(CHANNEL_DESC);
            channel.enableLights(true);
            channel.setLightColor(COLOR_BRAND_RED);
            channel.enableVibration(true);
            channel.setVibrationPattern(new long[]{0L, 180L, 90L, 180L});
            channel.setShowBadge(true);
            nm.createNotificationChannel(channel);
        }

        if (nm.getNotificationChannel(SERVICE_CHANNEL_ID) == null) {
            NotificationChannel svcChannel = new NotificationChannel(
                    SERVICE_CHANNEL_ID,
                    SERVICE_CHANNEL_NAME,
                    NotificationManager.IMPORTANCE_MIN
            );
            svcChannel.setDescription(SERVICE_CHANNEL_DESC);
            svcChannel.enableLights(false);
            svcChannel.enableVibration(false);
            svcChannel.setSound(null, null);
            svcChannel.setShowBadge(false);
            nm.createNotificationChannel(svcChannel);
        }
    }

    public static boolean hasPermission(Context context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                    == PackageManager.PERMISSION_GRANTED;
        }
        return true;
    }

    @SuppressWarnings("deprecation")
    public static Notification buildForegroundServiceNotification(Context context) {
        ensureChannel(context);

        Intent intent = new Intent(context, MainActivity.class);
        intent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent pendingIntent = PendingIntent.getActivity(context, 7001, intent, flags);

        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(context, SERVICE_CHANNEL_ID)
                : new Notification.Builder(context);

        builder.setSmallIcon(R.drawable.ic_stat_contratos)
                .setColor(COLOR_BRAND_RED)
                .setContentTitle("Contratos Claro")
                .setContentText("Alertas en segundo plano activas")
                .setOngoing(true)
                .setContentIntent(pendingIntent)
                .setCategory(Notification.CATEGORY_SERVICE)
                .setVisibility(Notification.VISIBILITY_SECRET);

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            builder.setPriority(Notification.PRIORITY_MIN);
        }
        return builder.build();
    }

    @SuppressWarnings("deprecation")
    public static void showNotification(Context context, String tag, String title, String body, String targetTab) {
        if (context == null || !hasPermission(context)) {
            return;
        }
        ensureChannel(context);

        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        String safeTab = "regularization".equals(targetTab) ? "regularization" : "contracts";
        String safeTitle = (title == null || title.trim().isEmpty()) ? "Contratos Claro" : title.trim();
        String safeBody = body == null ? "" : body.trim();
        int notifId = (tag != null && !tag.isEmpty())
                ? (tag.hashCode() & 0x7fffffff)
                : (int) (System.currentTimeMillis() & 0x7fffffff);
        if (notifId == 7001) {
            notifId = 7003;
        }

        Intent intent = new Intent(context, MainActivity.class);
        intent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        intent.putExtra(EXTRA_TARGET_TAB, safeTab);

        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent pendingIntent = PendingIntent.getActivity(context, notifId, intent, flags);

        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(context, CHANNEL_ID)
                : new Notification.Builder(context);

        builder.setSmallIcon(R.drawable.ic_stat_contratos)
                .setColor(COLOR_BRAND_RED)
                .setContentTitle(safeTitle)
                .setContentText(safeBody)
                .setStyle(new Notification.BigTextStyle().bigText(safeBody))
                .setAutoCancel(true)
                .setContentIntent(pendingIntent)
                .setCategory(Notification.CATEGORY_MESSAGE)
                .setVisibility(Notification.VISIBILITY_PUBLIC);

        try {
            Bitmap large = BitmapFactory.decodeResource(context.getResources(), R.drawable.ic_brand_logo);
            if (large != null) {
                builder.setLargeIcon(large);
            }
        } catch (Exception ignored) {
            // Ícono grande opcional
        }

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            builder.setPriority(Notification.PRIORITY_HIGH);
            builder.setDefaults(Notification.DEFAULT_ALL);
        }

        nm.notify(notifId, builder.build());
    }
}
