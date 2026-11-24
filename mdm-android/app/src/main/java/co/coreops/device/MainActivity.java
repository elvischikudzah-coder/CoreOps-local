package co.coreops.device;

import android.app.Activity;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.text.InputType;
import android.text.format.DateUtils;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

/**
 * Transparency screen: who manages this phone, what CoreOps collects and when. Also lets IT enroll
 * a phone that was made Device Owner by cable (testing), and check in on demand.
 */
public class MainActivity extends Activity {
    private LinearLayout root;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        ScrollView sv = new ScrollView(this);
        root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        int pad = dp(20);
        root.setPadding(pad, dp(32), pad, pad);
        sv.addView(root);
        setContentView(sv);
    }

    @Override
    protected void onResume() {
        super.onResume();
        render();
    }

    private void render() {
        root.removeAllViews();
        Store s = new Store(this);
        boolean owner = Policy.isOwner(this);
        boolean enrolled = s.token() != null;

        text("CoreOps Device", 24, true);
        text(enrolled ? "This phone is managed by " + (s.company() == null || s.company().isEmpty() ? "your company" : s.company()) + "." : "This phone is not enrolled yet.", 16, false);

        if (s.tracking()) {
            card("Lost mode is on", "This phone was reported lost. " + s.lostMessage() + "\n\nIts location is being sent to IT until it is found.", Color.parseColor("#DC2626"));
        }

        card("What CoreOps collects", "• Always: phone model, serial number, IMEI, Android and app version, battery, network type and when the phone last checked in.\n"
            + "• Location: ONLY if the phone is reported lost and IT starts tracking it. You'll see a \"Lost mode\" notice the whole time.\n"
            + "• Never: your messages, photos, calls, browsing or app content.", Color.parseColor("#8B5CF6"));

        String status = "Device Owner: " + (owner ? "yes" : "NO") + "\n"
            + "Last check-in: " + (s.lastCheckin() == 0 ? "never" : DateUtils.getRelativeTimeSpanString(s.lastCheckin()).toString()) + "\n"
            + "Server: " + (s.server() == null ? "—" : s.server()) + "\n"
            + "Version: " + BuildConfigInfo.VERSION
            + (s.lastError() == null ? "" : "\n\nLast problem: " + s.lastError());
        card("Status", status, Color.GRAY);

        if (enrolled) {
            button("Check in now", v -> runBg(() -> Sync.checkin(getApplicationContext()), "Checked in."));
        } else {
            if (!owner) card("Not Device Owner", "CoreOps Device must be installed from the enrollment QR code on a new or wiped phone (tap the welcome screen 6 times). For testing: adb shell dpm set-device-owner co.coreops.device/.AdminReceiver", Color.parseColor("#D97706"));
            text("Enroll manually", 18, true);
            EditText server = input("Server address, e.g. https://coreops.company.co.zw", s.server() == null ? "http://10.0.2.2:8080" : s.server(), InputType.TYPE_TEXT_VARIATION_URI);
            EditText code = input("Enrollment code (from IT → Enroll a phone)", s.code() == null ? "" : s.code(), InputType.TYPE_CLASS_TEXT);
            button("Enroll this phone", v -> {
                String sv = server.getText().toString().trim().replaceAll("/+$", "");
                String cv = code.getText().toString().trim();
                if (sv.isEmpty() || cv.isEmpty()) { toast("Enter both the server address and the code."); return; }
                s.setEnrollment(sv, cv);
                runBg(() -> {
                    try { Sync.enroll(getApplicationContext(), "Manual"); } catch (Exception e) { s.setError(e.getMessage()); }
                }, null);
            });
        }
    }

    private void runBg(Runnable r, String done) {
        new Thread(() -> {
            r.run();
            runOnUiThread(() -> {
                render();
                String err = new Store(this).lastError();
                toast(err != null ? err : done);
            });
        }).start();
    }

    // ---------------------------------------------------------------- tiny UI helpers

    private int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }

    private void toast(String m) {
        if (m != null) android.widget.Toast.makeText(this, m, android.widget.Toast.LENGTH_LONG).show();
    }

    private TextView text(String t, int sp, boolean bold) {
        TextView v = new TextView(this);
        v.setText(t);
        v.setTextSize(sp);
        if (bold) v.setTypeface(Typeface.DEFAULT_BOLD);
        v.setPadding(0, dp(6), 0, dp(6));
        root.addView(v);
        return v;
    }

    private void card(String title, String body, int accent) {
        LinearLayout c = new LinearLayout(this);
        c.setOrientation(LinearLayout.VERTICAL);
        c.setPadding(dp(16), dp(14), dp(16), dp(14));
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(dp(16));
        bg.setStroke(dp(1), accent);
        c.setBackground(bg);
        TextView h = new TextView(this);
        h.setText(title);
        h.setTypeface(Typeface.DEFAULT_BOLD);
        h.setTextColor(accent);
        h.setTextSize(15);
        TextView p = new TextView(this);
        p.setText(body);
        p.setTextSize(14);
        p.setPadding(0, dp(6), 0, 0);
        c.addView(h);
        c.addView(p);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(12);
        root.addView(c, lp);
    }

    private EditText input(String hint, String value, int type) {
        EditText e = new EditText(this);
        e.setHint(hint);
        e.setText(value);
        e.setInputType(InputType.TYPE_CLASS_TEXT | type);
        e.setSingleLine(true);
        root.addView(e);
        return e;
    }

    private void button(String label, View.OnClickListener l) {
        Button b = new Button(this);
        b.setText(label);
        b.setAllCaps(false);
        b.setGravity(Gravity.CENTER);
        b.setOnClickListener(l);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(12);
        root.addView(b, lp);
    }
}
