package pe.claro.controlcontratos;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Reanuda automáticamente las alertas en segundo plano al encender el teléfono,
 * al actualizar la app o si el sistema reinicia el servicio tras cerrar la app.
 */
public class BootReceiver extends BroadcastReceiver {

    public static final String ACTION_RESTART_PUSH = "pe.claro.controlcontratos.ACTION_RESTART_PUSH";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        String action = intent.getAction();
        if (Intent.ACTION_BOOT_COMPLETED.equals(action)
                || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)
                || ACTION_RESTART_PUSH.equals(action)) {
            try {
                if (ContractSyncClient.isSessionActiveForAlerts(context)) {
                    ContractSyncJobService.schedule(context);
                    BackgroundPushService.startIfEligible(context);
                }
            } catch (Throwable ignored) {
                // Evitar crash si el almacenamiento cifrado o el servicio no están listos aún
            }
        }
    }
}
