package co.vantora.app.mdm;

import co.vantora.app.R;

import android.content.Context;
import android.os.PersistableBundle;
import android.util.Log;

/** Reads the server address and code from the QR code and enrolls in the background. */
final class Provisioning {
    static void begin(Context c, PersistableBundle extras) {
        Context app = c.getApplicationContext();
        if (extras != null && extras.getString("server") != null && extras.getString("code") != null) {
            new Store(app).setEnrollment(extras.getString("server"), extras.getString("code"));
        }
        Policy.apply(app, null);
        new Thread(() -> {
            // The phone may still be connecting to Wi-Fi at the end of setup: retry for a few minutes.
            for (int i = 0; i < 10; i++) {
                try {
                    Sync.enroll(app, "QR");
                    return;
                } catch (Exception e) {
                    new Store(app).setError(e.getMessage());
                    Log.w("VantoraDevice", "enrollment attempt failed", e);
                    try { Thread.sleep(30_000); } catch (InterruptedException ignored) { return; }
                }
            }
        }, "enroll").start();
    }
}
