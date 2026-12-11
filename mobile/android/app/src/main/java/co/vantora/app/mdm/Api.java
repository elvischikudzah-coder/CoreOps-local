package co.vantora.app.mdm;

import co.vantora.app.R;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/** Minimal JSON client for the Vantora device API. Runs on background threads only. */
final class Api {
    static final class Unenrolled extends Exception {
        Unenrolled(String m) { super(m); }
    }
    static final class Failed extends Exception {
        Failed(String m) { super(m); }
    }

    static JSONObject post(String server, String path, String token, JSONObject body) throws Unenrolled, Failed {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(server + path).openConnection();
            c.setConnectTimeout(15000);
            c.setReadTimeout(20000);
            c.setRequestMethod("POST");
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/json");
            c.setRequestProperty("User-Agent", "Vantora-Device/" + BuildConfigInfo.VERSION);
            if (token != null) c.setRequestProperty("Authorization", "Bearer " + token);
            try (OutputStream o = c.getOutputStream()) {
                o.write(body.toString().getBytes(StandardCharsets.UTF_8));
            }
            int code = c.getResponseCode();
            String text = read(code >= 400 ? c.getErrorStream() : c.getInputStream());
            JSONObject json = text.isEmpty() ? new JSONObject() : new JSONObject(text);
            if (code == 401) throw new Unenrolled(json.optString("message", "This phone is not enrolled."));
            if (code >= 400) throw new Failed(json.optString("message", "Vantora answered " + code));
            return json;
        } catch (Unenrolled | Failed e) {
            throw e;
        } catch (Exception e) {
            throw new Failed("Can't reach Vantora: " + e.getMessage());
        } finally {
            if (c != null) c.disconnect();
        }
    }

    private static String read(InputStream in) throws Exception {
        if (in == null) return "";
        try (InputStream s = in; ByteArrayOutputStream b = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = s.read(buf)) > 0) b.write(buf, 0, n);
            return b.toString(StandardCharsets.UTF_8.name());
        }
    }
}
