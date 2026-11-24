package co.coreops.app.mdm;

import android.content.Context;

import java.util.HashMap;
import java.util.Map;

/** What the Flutter UI can ask of device management (status, enroll by code, check in). */
public final class Bridge {
    public interface Reply {
        void ok(Object value);
        void error(String message);
    }

    public static void handle(Context c, String method, Object args, Reply r) {
        switch (method) {
            case "status": r.ok(status(c)); return;
            case "enroll": {
                @SuppressWarnings("unchecked") Map<String, Object> a = (Map<String, Object>) args;
                new Store(c).setEnrollment(String.valueOf(a.get("server")), String.valueOf(a.get("code")));
                new Thread(() -> {
                    try { Sync.enroll(c, "Manual"); r.ok(status(c)); } catch (Exception e) { r.error(e.getMessage() == null ? e.toString() : e.getMessage()); }
                }).start();
                return;
            }
            case "checkin":
                new Thread(() -> { Sync.checkin(c); r.ok(status(c)); }).start();
                return;
            default: r.error("Unknown call " + method);
        }
    }

    static Map<String, Object> status(Context c) {
        Store s = new Store(c);
        Map<String, Object> m = new HashMap<>();
        m.put("deviceOwner", Policy.isOwner(c));
        m.put("enrolled", s.token() != null);
        m.put("company", s.company());
        m.put("server", s.server());
        m.put("lost", s.lost());
        m.put("tracking", s.tracking());
        m.put("lastCheckin", s.lastCheckin());
        m.put("lastError", s.lastError());
        m.put("lostMessage", s.lostMessage());
        m.put("checkinMinutes", s.checkinMinutes());
        return m;
    }
}
