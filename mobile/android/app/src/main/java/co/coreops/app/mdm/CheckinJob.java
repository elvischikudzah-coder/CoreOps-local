package co.coreops.app.mdm;

import co.coreops.app.R;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;

/** Periodic check-in (every 15+ minutes, whenever there is a network). Survives reboots. */
public class CheckinJob extends JobService {
    private static final int JOB_ID = 1;

    static void schedule(Context c) {
        long ms = new Store(c).checkinMinutes() * 60_000L;
        JobScheduler js = c.getSystemService(JobScheduler.class);
        JobInfo current = js.getPendingJob(JOB_ID);
        if (current != null && current.getIntervalMillis() == ms) return;
        js.schedule(new JobInfo.Builder(JOB_ID, new ComponentName(c, CheckinJob.class))
            .setPeriodic(ms)
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .setPersisted(true)
            .build());
    }

    @Override
    public boolean onStartJob(JobParameters params) {
        new Thread(() -> {
            Sync.checkin(getApplicationContext());
            jobFinished(params, false);
        }, "checkin").start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) { return true; }
}
