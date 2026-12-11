package co.vantora.app.mdm;

import co.vantora.app.R;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * App state. The device secret (issued by Vantora at enrollment) is encrypted with an AES key
 * that lives in the Android Keystore and never leaves it; only the ciphertext is in preferences.
 */
final class Store {
    private static final String PREFS = "vantora";
    private static final String KEY_ALIAS = "vantora-device-secret";

    private final SharedPreferences p;

    Store(Context c) {
        p = c.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    String server() { return p.getString("server", null); }
    String code() { return p.getString("code", null); }
    String company() { return p.getString("company", null); }
    String deviceId() { return p.getString("device_id", null); }
    String state() { return p.getString("state", null); }
    boolean lost() { return p.getBoolean("lost", false); }
    boolean tracking() { return p.getBoolean("tracking", false); }
    long lastCheckin() { return p.getLong("last_checkin", 0); }
    String lastError() { return p.getString("last_error", null); }

    JSONObject config() {
        try { return new JSONObject(p.getString("config", "{}")); } catch (Exception e) { return new JSONObject(); }
    }
    int checkinMinutes() { return Math.max(15, config().optInt("checkin_minutes", 15)); }
    int lostIntervalSeconds() { return Math.max(30, config().optInt("lost_interval_seconds", 60)); }
    String lostMessage() { return config().optString("lost_message", "This phone has been reported lost. Please contact IT."); }

    void setEnrollment(String server, String code) {
        p.edit().putString("server", server).putString("code", code).apply();
    }
    void setEnrolled(String deviceId, String token, String company, String state, JSONObject config) {
        p.edit().putString("device_id", deviceId).putString("token", encrypt(token)).putString("company", company)
            .putString("state", state).putString("config", config.toString()).remove("code").remove("last_error").apply();
    }
    void setStatus(boolean lost, boolean tracking, JSONObject config) {
        SharedPreferences.Editor e = p.edit().putBoolean("lost", lost).putBoolean("tracking", tracking).putLong("last_checkin", System.currentTimeMillis()).remove("last_error");
        if (config != null) e.putString("config", config.toString());
        e.apply();
    }
    void setError(String msg) { p.edit().putString("last_error", msg).apply(); }
    void forgetEnrollment() {
        p.edit().remove("token").remove("device_id").putString("state", "Not enrolled").putBoolean("tracking", false).putBoolean("lost", false).apply();
    }

    String token() {
        String t = p.getString("token", null);
        return t == null ? null : decrypt(t);
    }

    // ---------------------------------------------------------------- keystore

    private static SecretKey key() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(KEY_ALIAS)) return ((KeyStore.SecretKeyEntry) ks.getEntry(KEY_ALIAS, null)).getSecretKey();
        KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        g.init(new KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build());
        return g.generateKey();
    }

    private static String encrypt(String plain) {
        try {
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.ENCRYPT_MODE, key());
            byte[] iv = c.getIV();
            byte[] ct = c.doFinal(plain.getBytes(StandardCharsets.UTF_8));
            return Base64.encodeToString(iv, Base64.NO_WRAP) + ":" + Base64.encodeToString(ct, Base64.NO_WRAP);
        } catch (Exception e) {
            throw new IllegalStateException("Could not protect the device secret", e);
        }
    }

    private static String decrypt(String stored) {
        try {
            String[] parts = stored.split(":", 2);
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP)));
            return new String(c.doFinal(Base64.decode(parts[1], Base64.NO_WRAP)), StandardCharsets.UTF_8);
        } catch (Exception e) {
            return null;
        }
    }
}
