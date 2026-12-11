package co.vantora.app.mdm;

import co.vantora.app.R;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** After a restart or app update: keep checking in, and resume lost mode if IT is tracking. */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent intent) {
        Store s = new Store(c);
        if (s.token() == null) return;
        CheckinJob.schedule(c);
        if (s.tracking()) LostModeService.start(c);
        PendingResult r = goAsync();
        new Thread(() -> { Sync.checkin(c.getApplicationContext()); r.finish(); }, "boot-checkin").start();
    }
}
