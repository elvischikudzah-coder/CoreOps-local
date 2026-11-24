package co.coreops.app.mdm;

import co.coreops.app.R;

import android.app.admin.DeviceAdminReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.PersistableBundle;

/** Device admin component. CoreOps Device is set as Device Owner through it. */
public class AdminReceiver extends DeviceAdminReceiver {
    @Override
    public void onProfileProvisioningComplete(Context c, Intent intent) {
        // Older provisioning path: same work as PolicyComplianceActivity.
        @SuppressWarnings("deprecation") PersistableBundle extras = intent.getParcelableExtra(android.app.admin.DevicePolicyManager.EXTRA_PROVISIONING_ADMIN_EXTRAS_BUNDLE);
        Provisioning.begin(c, extras);
    }
}
