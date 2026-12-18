package co.vantora.app.mdm;

import co.vantora.app.R;

import android.annotation.SuppressLint;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.Looper;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;

/**
 * Lost mode. Runs only while Vantora says IT is tracking this phone (reported lost). Shows a
 * permanent notification, reports location at the company's interval, and checks in at the
 * same time so IT's commands (ring, wipe) arrive quickly. Stops as soon as tracking ends.
 */
public class LostModeService extends Service implements LocationListener {
    private static final String TAG = "VantoraDevice";
    private static final String CHANNEL = "lost-mode";
    private static final int NOTE_ID = 7;

    private final List<JSONObject> buffer = new ArrayList<>();
    private HandlerThread thread;
    private Handler handler;
    private LocationManager lm;

    static void start(Context c) {
        try { c.startForegroundService(new Intent(c, LostModeService.class)); } catch (Exception e) { Log.w(TAG, "lost mode not started", e); }
    }

    static void stop(Context c) {
        c.stopService(new Intent(c, LostModeService.class));
    }

    @Override public IBinder onBind(Intent i) { return null; }

    /** One position now (latest known), sent with the check-in. */
    @SuppressLint("MissingPermission")
    static void sendOnce(Context c, Store s) {
        if (!Policy.canLocate(c) || s.token() == null) return;
        LocationManager lm = c.getSystemService(LocationManager.class);
        Location best = null;
        for (String p : new String[]{LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER, LocationManager.FUSED_PROVIDER}) {
            try {
                Location l = lm.getLastKnownLocation(p);
                if (l != null && (best == null || l.getTime() > best.getTime())) best = l;
            } catch (Exception ignored) { }
        }
        if (best == null) return;
        try {
            SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US);
            f.setTimeZone(TimeZone.getTimeZone("UTC"));
            JSONObject o = new JSONObject().put("lat", best.getLatitude()).put("lng", best.getLongitude())
                .put("recorded_at", f.format(new Date(best.getTime()))).put("battery", Sync.battery(c));
            if (best.hasAccuracy()) o.put("accuracy", (double) best.getAccuracy());
            Api.post(s.server(), "/api/device/locations", s.token(), new JSONObject().put("points", new JSONArray().put(o)));
        } catch (Exception e) {
            Log.w(TAG, "position not sent", e);
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        NotificationManager nm = getSystemService(NotificationManager.class);
        // Quiet: Android requires this notice while location runs; it never pops up or makes a sound.
        nm.createNotificationChannel(new NotificationChannel(CHANNEL, "Lost mode", NotificationManager.IMPORTANCE_LOW));
        Store s = new Store(this);
        String company = s.company() == null ? "your company" : s.company();
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, co.vantora.app.MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
        Notification n = new Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_notify)
            .setContentTitle("Lost mode: this phone is being located")
            .setContentText(company + " IT is locating this phone because it was reported lost.")
            .setStyle(new Notification.BigTextStyle().bigText(company + " IT is locating this phone because it was reported lost. " + s.lostMessage()))
            .setOngoing(true).setContentIntent(open).build();
        try {
            startForeground(NOTE_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
        } catch (Exception e) {
            // No location permission, or Android refused a start from the background: check-ins send positions instead.
            Log.w(TAG, "lost mode can't run in the foreground", e);
            stopSelf();
            return;
        }
        thread = new HandlerThread("lost-mode");
        thread.start();
        handler = new Handler(thread.getLooper());
        lm = getSystemService(LocationManager.class);
        requestUpdates();
        handler.post(tick);
    }

    @SuppressLint("MissingPermission")
    private void requestUpdates() {
        long ms = new Store(this).lostIntervalSeconds() * 1000L;
        for (String p : new String[]{LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER}) {
            try {
                if (lm.isProviderEnabled(p)) lm.requestLocationUpdates(p, ms, 0f, this, thread.getLooper());
            } catch (Exception e) {
                Log.w(TAG, "provider " + p + " unavailable", e);
            }
        }
    }

    private final Runnable tick = new Runnable() {
        @Override public void run() {
            Store s = new Store(LostModeService.this);
            flush(s);
            Sync.checkin(LostModeService.this);
            if (!new Store(LostModeService.this).tracking()) { stopSelf(); return; }
            handler.postDelayed(this, s.lostIntervalSeconds() * 1000L);
        }
    };

    @SuppressLint("MissingPermission")
    private void flush(Store s) {
        List<JSONObject> points;
        synchronized (buffer) {
            if (buffer.isEmpty()) {
                // No fix since last time: send the last known one so IT still sees something.
                Location best = null;
                for (String p : new String[]{LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER}) {
                    try {
                        Location l = lm.getLastKnownLocation(p);
                        if (l != null && (best == null || l.getTime() > best.getTime())) best = l;
                    } catch (Exception ignored) { }
                }
                if (best != null) buffer.add(point(best));
            }
            points = new ArrayList<>(buffer);
            buffer.clear();
        }
        if (points.isEmpty() || s.token() == null) return;
        try {
            JSONObject r = Api.post(s.server(), "/api/device/locations", s.token(), new JSONObject().put("points", new JSONArray(points)));
            if (!r.optBoolean("tracking", true)) s.setStatus(s.lost(), false, null);
        } catch (Exception e) {
            // Keep them for the next try (bounded).
            synchronized (buffer) { if (buffer.size() < 400) buffer.addAll(0, points); }
            Log.w(TAG, "locations not sent", e);
        }
    }

    private JSONObject point(Location l) {
        JSONObject o = new JSONObject();
        try {
            SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US);
            f.setTimeZone(TimeZone.getTimeZone("UTC"));
            o.put("lat", l.getLatitude()).put("lng", l.getLongitude()).put("recorded_at", f.format(new Date(l.getTime())))
                .put("battery", Sync.battery(this));
            if (l.hasAccuracy()) o.put("accuracy", (double) l.getAccuracy());
        } catch (Exception ignored) { }
        return o;
    }

    @Override public void onLocationChanged(Location l) {
        synchronized (buffer) { buffer.add(point(l)); }
    }

    @Override
    public void onDestroy() {
        try { lm.removeUpdates(this); } catch (Exception ignored) { }
        if (handler != null) handler.removeCallbacksAndMessages(null);
        if (thread != null) thread.quitSafely();
        super.onDestroy();
    }
}
