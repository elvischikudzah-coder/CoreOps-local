package co.vantora.app.mdm;

import co.vantora.app.R;

import android.app.Activity;
import android.app.admin.DevicePolicyManager;
import android.os.Bundle;
import android.os.PersistableBundle;

/** Last step of setup: apply the company policy and start enrollment, then hand back to Android. */
public class PolicyComplianceActivity extends Activity {
    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        @SuppressWarnings("deprecation") PersistableBundle extras = getIntent().getParcelableExtra(DevicePolicyManager.EXTRA_PROVISIONING_ADMIN_EXTRAS_BUNDLE);
        Provisioning.begin(this, extras);
        setResult(RESULT_OK);
        finish();
    }
}
