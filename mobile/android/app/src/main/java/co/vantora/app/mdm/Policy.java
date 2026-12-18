package co.vantora.app.mdm;

import co.vantora.app.R;

import android.Manifest;
import android.app.admin.DevicePolicyManager;
import android.content.ComponentName;
import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.UserManager;

import org.json.JSONObject;

/** Everything that needs Device Owner rights. Each call is a no-op if we aren't Device Owner. */
final class Policy {
    static ComponentName admin(Context c) {
        return new ComponentName(c, AdminReceiver.class);
    }

    static DevicePolicyManager dpm(Context c) {
        return (DevicePolicyManager) c.getSystemService(Context.DEVICE_POLICY_SERVICE);
    }

    static boolean isOwner(Context c) {
        return dpm(c).isDeviceOwnerApp(c.getPackageName());
    }

    /** IT can lock the screen: Device Owner, or the person allowed Vantora as device admin. */
    static boolean canLock(Context c) {
        return isOwner(c) || dpm(c).isAdminActive(admin(c));
    }

    /** Lost mode can report location in the background. */
    static boolean canLocate(Context c) {
        return c.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == android.content.pm.PackageManager.PERMISSION_GRANTED
            && c.checkSelfPermission(Manifest.permission.ACCESS_BACKGROUND_LOCATION) == android.content.pm.PackageManager.PERMISSION_GRANTED;
    }

    /** Company policy, applied at enrollment and after each check-in. */
    static void apply(Context c, JSONObject config) {
        if (!isOwner(c)) return;
        DevicePolicyManager d = dpm(c);
        ComponentName a = admin(c);
        // Our own permissions (the phone's setup screen tells the employee the device is managed).
        for (String perm : new String[]{
            Manifest.permission.READ_PHONE_STATE, Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION,
            Manifest.permission.ACCESS_BACKGROUND_LOCATION, Manifest.permission.POST_NOTIFICATIONS}) {
            try { d.setPermissionGrantState(a, c.getPackageName(), perm, DevicePolicyManager.PERMISSION_GRANT_STATE_GRANTED); } catch (Exception ignored) { }
        }
        // Settings → Reset is blocked (IT can still wipe remotely); no safe mode to bypass the app.
        restrict(d, a, UserManager.DISALLOW_FACTORY_RESET, config == null || config.optBoolean("block_factory_reset", true));
        restrict(d, a, UserManager.DISALLOW_SAFE_BOOT, true);
        restrict(d, a, UserManager.DISALLOW_ADD_USER, true);
    }

    private static void restrict(DevicePolicyManager d, ComponentName a, String r, boolean on) {
        try {
            if (on) d.addUserRestriction(a, r); else d.clearUserRestriction(a, r);
        } catch (Exception ignored) { }
    }

    /** Lost mode on: location on, lost message on the lock screen. Off: message removed. */
    static void lostMode(Context c, boolean on, String message) {
        if (!isOwner(c)) return;
        DevicePolicyManager d = dpm(c);
        try { d.setDeviceOwnerLockScreenInfo(admin(c), on ? message : null); } catch (Exception ignored) { }
        if (on && Build.VERSION.SDK_INT >= 30) {
            try { d.setLocationEnabled(admin(c), true); } catch (Exception ignored) { }
        }
    }

    static void lock(Context c, String message) {
        if (!canLock(c)) throw new IllegalStateException("Screen lock isn't allowed on this phone yet (the person hasn't allowed it).");
        if (message != null && !message.isEmpty() && isOwner(c)) {
            try { dpm(c).setDeviceOwnerLockScreenInfo(admin(c), message); } catch (Exception ignored) { }
        }
        dpm(c).lockNow();
    }

    static void setMessage(Context c, String message) {
        if (!isOwner(c)) throw new IllegalStateException("This phone isn't fully managed: Android allows no lock-screen message.");
        dpm(c).setDeviceOwnerLockScreenInfo(admin(c), message);
    }

    /** Only a fully managed (company-owned) phone is ever wiped. A phone linked from the app may
     *  hold the person's own data: it is never erased (the server refuses this too). */
    static void wipe(Context c) {
        if (!isOwner(c)) throw new IllegalStateException("This phone isn't fully managed, so it was not wiped.");
        if (Build.VERSION.SDK_INT >= 34) dpm(c).wipeDevice(0);
        else dpm(c).wipeData(0);
    }

    /** Loud alarm for 30 seconds, even when the phone is on silent. */
    static void ring(Context c) {
        AudioManager am = (AudioManager) c.getSystemService(Context.AUDIO_SERVICE);
        am.setStreamVolume(AudioManager.STREAM_ALARM, am.getStreamMaxVolume(AudioManager.STREAM_ALARM), 0);
        Uri uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
        if (uri == null) uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
        final MediaPlayer mp = new MediaPlayer();
        try {
            mp.setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
            mp.setDataSource(c, uri);
            mp.setLooping(true);
            mp.prepare();
            mp.start();
            new Handler(Looper.getMainLooper()).postDelayed(() -> { try { mp.stop(); mp.release(); } catch (Exception ignored) { } }, 30_000);
        } catch (Exception e) {
            mp.release();
            throw new IllegalStateException("Could not play the alarm: " + e.getMessage());
        }
    }
}
