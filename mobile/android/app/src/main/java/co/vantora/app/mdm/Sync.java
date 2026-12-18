package co.vantora.app.mdm;

import co.vantora.app.R;

import android.annotation.SuppressLint;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.net.ConnectivityManager;
import android.net.NetworkCapabilities;
import android.os.BatteryManager;
import android.os.Build;
import android.telephony.TelephonyManager;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

/** Talks to Vantora: enrollment, check-ins and commands. Call from background threads. */
final class Sync {
    private static final String TAG = "VantoraDevice";
    private static final Object LOCK = new Object();

    // ---------------------------------------------------------------- identity

    /** The serial number (fully managed phones only); otherwise this app's own stable phone ID, so
     *  the same phone is recognised when it links again. */
    @SuppressLint({"HardwareIds", "MissingPermission"})
    static String serial(Context c) {
        try {
            String s = Build.getSerial();
            if (s != null && !s.isEmpty() && !Build.UNKNOWN.equalsIgnoreCase(s)) return s;
        } catch (Exception ignored) { }
        String id = android.provider.Settings.Secure.getString(c.getContentResolver(), android.provider.Settings.Secure.ANDROID_ID);
        return id == null ? null : "AID-" + id;
    }

    @SuppressLint({"HardwareIds", "MissingPermission"})
    static String imei(Context c) {
        try {
            TelephonyManager t = (TelephonyManager) c.getSystemService(Context.TELEPHONY_SERVICE);
            return t == null ? null : t.getImei();
        } catch (Exception e) { return null; }
    }

    static int battery(Context c) {
        BatteryManager b = (BatteryManager) c.getSystemService(Context.BATTERY_SERVICE);
        return b == null ? -1 : b.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY);
    }

    static boolean charging(Context c) {
        Intent i = c.registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
        int s = i == null ? -1 : i.getIntExtra(BatteryManager.EXTRA_STATUS, -1);
        return s == BatteryManager.BATTERY_STATUS_CHARGING || s == BatteryManager.BATTERY_STATUS_FULL;
    }

    static String network(Context c) {
        ConnectivityManager cm = (ConnectivityManager) c.getSystemService(Context.CONNECTIVITY_SERVICE);
        NetworkCapabilities n = cm == null ? null : cm.getNetworkCapabilities(cm.getActiveNetwork());
        if (n == null) return "Offline";
        if (n.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) return "Wi-Fi";
        if (n.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)) return "Mobile data";
        return "Other";
    }

    // ---------------------------------------------------------------- enrollment

    static void enroll(Context c, String method) throws Exception {
        Store s = new Store(c);
        if (s.server() == null || s.code() == null) throw new IllegalStateException("Enter the server address and enrollment code.");
        Policy.apply(c, null); // grants READ_PHONE_STATE first, so serial/IMEI can be read
        JSONObject b = new JSONObject()
            .put("code", s.code()).put("serial", serial(c)).put("imei", imei(c))
            .put("manufacturer", Build.MANUFACTURER).put("model", Build.MODEL).put("android_version", Build.VERSION.RELEASE)
            .put("sdk_int", Build.VERSION.SDK_INT).put("app_version", BuildConfigInfo.VERSION).put("device_owner", Policy.isOwner(c)).put("method", method);
        JSONObject r = Api.post(s.server(), "/api/device/enroll", null, b);
        finishEnroll(c, s, r);
        checkin(c);
    }

    /** Links this phone when IT added it on the portal for the signed-in employee (no code, no screen). */
    static void link(Context c, String server, String session) throws Exception {
        synchronized (LOCK) {
            Store s = new Store(c);
            if (s.token() != null || server == null || session == null || server.isEmpty() || session.isEmpty() || "null".equals(session)) return;
            JSONObject b = identity(c).put("method", "Invite");
            JSONObject r = Api.post(server, "/api/device/link", session, b);
            if (!r.has("token")) return; // IT hasn't added a phone for this person
            s.setEnrollment(server, null);
            finishEnroll(c, s, r);
        }
        checkin(c);
    }

    private static JSONObject identity(Context c) throws Exception {
        return new JSONObject().put("serial", serial(c)).put("imei", imei(c))
            .put("manufacturer", Build.MANUFACTURER).put("model", Build.MODEL).put("android_version", Build.VERSION.RELEASE)
            .put("sdk_int", Build.VERSION.SDK_INT).put("app_version", BuildConfigInfo.VERSION).put("device_owner", Policy.isOwner(c));
    }

    private static void finishEnroll(Context c, Store s, JSONObject r) throws Exception {
        JSONObject config = r.optJSONObject("config");
        s.setEnrolled(r.getString("device_id"), r.getString("token"), r.optString("company"), r.optString("state"), config == null ? new JSONObject() : config);
        Policy.apply(c, config);
        CheckinJob.schedule(c);
    }

    // ---------------------------------------------------------------- check-in

    /** Sends status (never location), applies lost mode and runs pending commands. */
    static void checkin(Context c) {
        synchronized (LOCK) {
            Store s = new Store(c);
            String token = s.token();
            if (s.server() == null || token == null) return;
            try {
                JSONObject b = new JSONObject().put("battery", battery(c)).put("charging", charging(c)).put("network", network(c))
                    .put("app_version", BuildConfigInfo.VERSION).put("android_version", Build.VERSION.RELEASE).put("device_owner", Policy.isOwner(c))
                    .put("can_lock", Policy.canLock(c)).put("can_locate", Policy.canLocate(c));
                JSONObject r = Api.post(s.server(), "/api/device/checkin", token, b);
                JSONObject config = r.optJSONObject("config");
                boolean wasTracking = s.tracking();
                boolean lost = r.optBoolean("lost"), tracking = r.optBoolean("tracking");
                s.setStatus(lost, tracking, config);
                Policy.apply(c, config);
                if (tracking != wasTracking || tracking) {
                    Policy.lostMode(c, tracking, s.lostMessage());
                    if (tracking) LostModeService.start(c); else LostModeService.stop(c);
                }
                // Android may not let lost mode start from the background on a phone that isn't
                // fully managed: each check-in then sends the latest position itself.
                if (tracking) LostModeService.sendOnce(c, s);
                JSONArray cmds = r.optJSONArray("commands");
                if (cmds != null) for (int i = 0; i < cmds.length(); i++) run(c, s, cmds.getJSONObject(i));
                if (config != null) CheckinJob.schedule(c);
            } catch (Api.Unenrolled e) {
                Log.w(TAG, "unenrolled: " + e.getMessage());
                s.forgetEnrollment();
                s.setError(e.getMessage());
                LostModeService.stop(c);
                Policy.lostMode(c, false, null);
            } catch (Exception e) {
                Log.w(TAG, "check-in failed", e);
                s.setError(e.getMessage());
            }
        }
    }

    private static void run(Context c, Store s, JSONObject cmd) {
        String id = cmd.optString("id"), kind = cmd.optString("kind");
        JSONObject payload = cmd.optJSONObject("payload");
        boolean ok = true;
        String result = null;
        try {
            switch (kind) {
                case "lock": Policy.lock(c, payload == null ? null : payload.optString("message", null)); result = "Locked"; break;
                case "ring": Policy.ring(c); result = "Ringing for 30 seconds"; break;
                case "message": Policy.setMessage(c, payload == null ? null : payload.optString("message")); result = "Message shown on the lock screen"; break;
                case "sync": result = "Synced"; break;
                case "wipe":
                    // Report first: after wiping, the phone can't answer.
                    report(s, id, true, "Wiping now");
                    Policy.wipe(c);
                    return;
                default: ok = false; result = "Unknown command";
            }
        } catch (Exception e) {
            ok = false;
            result = e.getMessage() == null ? e.toString() : e.getMessage();
        }
        report(s, id, ok, result);
    }

    private static void report(Store s, String id, boolean ok, String result) {
        try {
            Api.post(s.server(), "/api/device/commands/" + id, s.token(), new JSONObject().put("ok", ok).put("result", result));
        } catch (Exception e) {
            Log.w(TAG, "command result not sent", e);
        }
    }
}
