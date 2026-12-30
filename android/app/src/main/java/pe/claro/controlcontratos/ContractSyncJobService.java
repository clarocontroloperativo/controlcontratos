package pe.claro.controlcontratos;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Servicio periódico de respaldo (JobScheduler nativo cada 15 min) que complementa
 * a BackgroundPushService para garantizar alertas incluso tras restricciones de batería.
 */
public class ContractSyncJobService extends JobService {

    public static final String PREFS_NAME = ContractSyncClient.PREFS_NAME;
    public static final String KEY_API_BASE = ContractSyncClient.KEY_API_BASE;
    public static final String KEY_TOKEN = ContractSyncClient.KEY_TOKEN;
    public static final String KEY_USER_ID = ContractSyncClient.KEY_USER_ID;
    public static final String KEY_KNOWN_JSON = ContractSyncClient.KEY_KNOWN_JSON;
    public static final String KEY_ENABLED = ContractSyncClient.KEY_ENABLED;

    private static final int JOB_ID = 4102;
    private static final long SYNC_INTERVAL_MS = 15L * 60L * 1000L;

    private final ExecutorService executor = Executors.newSingleThreadExecutor();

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
        if (!ContractSyncClient.isSessionActiveForAlerts(this)) {
            return false;
        }

        executor.execute(() -> {
            try {
                if (!MainActivity.isAppInForeground()) {
                    ContractSyncClient.syncAndNotify(this);
                }
                if (!BackgroundPushService.isRunning()) {
                    BackgroundPushService.startIfEligible(this);
                }
            } finally {
                jobFinished(params, false);
            }
        });
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        return true;
    }

    @Override
    public void onDestroy() {
        executor.shutdownNow();
        super.onDestroy();
    }
}
