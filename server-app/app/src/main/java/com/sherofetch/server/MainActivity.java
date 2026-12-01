package com.sherofetch.server;

import android.app.Activity;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.widget.AdapterView;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.CompoundButton;
import android.widget.RadioGroup;
import android.widget.SeekBar;
import android.widget.Spinner;
import android.widget.Switch;
import android.widget.TextView;
import android.widget.Toast;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Switches and settings for the SheroFetch server running in Termux on this phone. Reads the
 * server's state every few seconds while open; every change is sent at once and takes effect
 * without a restart.
 */
public class MainActivity extends Activity {
    private static final int[] SPEEDS = { 0, 5120, 2048, 1024, 512, 256 };
    private static final String[] SPEED_NAMES = { "No limit", "5 MB/s", "2 MB/s", "1 MB/s", "500 KB/s", "250 KB/s" };
    private static final int[] CAPS = { 1, 2, 3 };

    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ExecutorService net = Executors.newSingleThreadExecutor();
    private boolean binding;   // true while the screen is being filled from the server, so listeners stay quiet
    private boolean visible;
    private boolean pairing;
    private JSONObject last;

    private TextView state, powerHint, presetHint, now, log, minBatLabel, setupTitle, setupText;
    private View dot, setup, panels, pFull, pBal, pSave;
    private Switch power, soulseek, wifi, charging;
    private RadioGroup mode;
    private Spinner limit, serve, capacity;
    private SeekBar minBat;
    private Button setupBtn;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        setContentView(R.layout.main);
        state = findViewById(R.id.state);
        dot = findViewById(R.id.dot);
        setup = findViewById(R.id.setup);
        setupTitle = findViewById(R.id.setupTitle);
        setupText = findViewById(R.id.setupText);
        setupBtn = findViewById(R.id.setupBtn);
        panels = findViewById(R.id.panels);
        power = findViewById(R.id.power);
        powerHint = findViewById(R.id.powerHint);
        mode = findViewById(R.id.mode);
        pFull = findViewById(R.id.pFull);
        pBal = findViewById(R.id.pBal);
        pSave = findViewById(R.id.pSave);
        presetHint = findViewById(R.id.presetHint);
        limit = findViewById(R.id.limit);
        serve = findViewById(R.id.serve);
        capacity = findViewById(R.id.capacity);
        soulseek = findViewById(R.id.soulseek);
        wifi = findViewById(R.id.wifi);
        charging = findViewById(R.id.charging);
        minBat = findViewById(R.id.minBat);
        minBatLabel = findViewById(R.id.minBatLabel);
        now = findViewById(R.id.now);
        log = findViewById(R.id.log);

        limit.setAdapter(adapter(SPEED_NAMES));
        serve.setAdapter(adapter(SPEED_NAMES));
        capacity.setAdapter(adapter(new String[] { "1", "2", "3" }));

        power.setOnCheckedChangeListener((v, on) -> send("paused", !on));
        mode.setOnCheckedChangeListener((g, id) -> send("mode", id == R.id.local ? "local" : "global"));
        bindSwitch(soulseek, "soulseek");
        bindSwitch(wifi, "wifi_only");
        bindSwitch(charging, "charging_only");
        limit.setOnItemSelectedListener(onPick(i -> send("limit_kbps", SPEEDS[i])));
        serve.setOnItemSelectedListener(onPick(i -> send("serve_kbps", SPEEDS[i])));
        capacity.setOnItemSelectedListener(onPick(i -> send("capacity", CAPS[i])));
        minBat.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override public void onProgressChanged(SeekBar s, int p, boolean user) { minBatLabel.setText(String.format(Locale.US, "Stop below %d%% battery", 5 + p * 5)); }
            @Override public void onStartTrackingTouch(SeekBar s) {}
            @Override public void onStopTrackingTouch(SeekBar s) { send("min_battery", 5 + s.getProgress() * 5); }
        });

        pFull.setOnClickListener(v -> preset(0, 0, true, 2, false));
        pBal.setOnClickListener(v -> preset(2048, 1024, true, 1, false));
        pSave.setOnClickListener(v -> preset(512, 256, false, 1, true));

        findViewById(R.id.restart).setOnClickListener(v -> termux("Restarting the server…", "restart"));
        findViewById(R.id.stop).setOnClickListener(v -> termux("Stopping the server…", "stop"));
    }

    @Override protected void onResume() { super.onResume(); visible = true; tick(); }
    @Override protected void onPause() { super.onPause(); visible = false; ui.removeCallbacksAndMessages(null); }

    /* ------------------------------------------------------------ reading the server */

    private void tick() {
        ui.removeCallbacksAndMessages(null);
        if (!visible) return;
        net.execute(() -> {
            JSONObject st = null;
            String problem = null;
            try {
                st = Api.status(this);
            } catch (Api.Unauthorized e) {
                problem = "pair";
            } catch (Api.Down e) {
                problem = "down";
            } catch (Exception e) {
                problem = "down";
            }
            final JSONObject s = st;
            final String p = problem;
            ui.post(() -> {
                if (s != null) show(s); else trouble(p);
                if (visible) ui.postDelayed(this::tick, 3000);
            });
        });
    }

    private void show(JSONObject st) {
        last = st;
        setup.setVisibility(View.GONE);
        panels.setVisibility(View.VISIBLE);
        JSONObject set = st.optJSONObject("settings");
        if (set == null) set = new JSONObject();
        boolean paused = set.optBoolean("paused");
        boolean cloudOff = "off".equals(st.optString("power"));
        boolean global = "global".equals(set.optString("mode"));
        String waiting = st.isNull("waiting") ? null : st.optString("waiting");
        JSONArray active = st.optJSONArray("active");
        int busy = active == null ? 0 : active.length();

        binding = true;
        power.setChecked(!paused);
        mode.check(global ? R.id.global : R.id.local);
        soulseek.setChecked(set.optBoolean("soulseek", true));
        wifi.setChecked(set.optBoolean("wifi_only"));
        charging.setChecked(set.optBoolean("charging_only"));
        limit.setSelection(indexOf(SPEEDS, set.optInt("limit_kbps")), false);
        serve.setSelection(indexOf(SPEEDS, set.optInt("serve_kbps")), false);
        capacity.setSelection(Math.max(0, indexOf(CAPS, set.optInt("capacity", 1))), false);
        int mb = set.optInt("min_battery", 20);
        minBat.setProgress(Math.max(0, Math.min(9, (mb - 5) / 5)));
        minBatLabel.setText(String.format(Locale.US, "Stop below %d%% battery", mb));
        binding = false;

        int lim = set.optInt("limit_kbps"), srv = set.optInt("serve_kbps"), cap = set.optInt("capacity", 1);
        boolean ss = set.optBoolean("soulseek", true), wf = set.optBoolean("wifi_only");
        pFull.setSelected(lim == 0 && srv == 0 && ss && cap == 2 && !wf);
        pBal.setSelected(lim == 2048 && srv == 1024 && ss && cap == 1 && !wf);
        pSave.setSelected(lim == 512 && srv == 256 && !ss && cap == 1 && wf);
        presetHint.setText(pFull.isSelected() ? "Everything at full speed, two songs at a time."
            : pBal.isSelected() ? "One song at a time, YouTube capped at 2 MB/s, sending at 1 MB/s."
            : pSave.isSelected() ? "Wi-Fi only, YouTube at 500 KB/s, sending at 250 KB/s, no Soulseek."
            : "Your own mix of the settings below.");

        String title;
        int color;
        if (cloudOff) { title = "Switched off in the Control Room"; color = R.color.warn; }
        else if (paused) { title = "Off"; color = R.color.ink2; }
        else if (waiting != null) { title = waiting; color = R.color.warn; }
        else if (busy > 0) { title = "Fetching " + busy + (busy == 1 ? " song" : " songs") + (global ? ", serving worldwide" : ""); color = R.color.ok; }
        else { title = global ? ("Ready, " + ("up".equals(st.optString("tunnel")) ? "serving worldwide" : "opening the tunnel…")) : "Ready, this phone only"; color = R.color.ok; }
        state.setText(title);
        dot.setBackgroundTintList(ColorStateList.valueOf(getColor(color)));
        powerHint.setText(paused ? "Not fetching, not serving. The phone can sleep."
            : cloudOff ? "The owner switched this machine off on the website; switch it on there."
            : "Takes songs from the SheroFetch queue" + (global ? " and serves them to friends." : " and keeps them on this phone."));

        StringBuilder n = new StringBuilder();
        JSONObject bat = st.optJSONObject("battery");
        if (bat != null) n.append("Battery  ").append(bat.optInt("pct")).append('%').append(bat.optBoolean("charging") ? ", charging" : "").append('\n');
        n.append("Tunnel  ").append(st.optString("tunnel")).append('\n');
        if (!st.isNull("public_url")) n.append("Address  ").append(st.optString("public_url").replace("https://", "")).append('\n');
        n.append("This run  ").append(st.optInt("done")).append(" fetched, ").append(st.optInt("failed")).append(" failed, ")
            .append(mbytes(st.optLong("bytes_served"))).append(" sent\n");
        if (active != null) for (int i = 0; i < active.length(); i++) {
            JSONObject a = active.optJSONObject(i);
            n.append("Now  ").append(a.optString("query")).append(" (").append(a.optInt("for_s")).append(" s)\n");
        }
        n.append("Soulseek  ").append(st.optBoolean("soulseek_account") ? "account set up" : "no account (YouTube only)").append('\n');
        n.append("Up for  ").append(duration(st.optLong("uptime_s"))).append("\nSongs go to  ").append(st.optString("music_dir"));
        now.setText(n);

        JSONArray lines = st.optJSONArray("log");
        StringBuilder l = new StringBuilder();
        if (lines != null) for (int i = Math.max(0, lines.length() - 12); i < lines.length(); i++) l.append(lines.optString(i)).append('\n');
        log.setText(l.toString().trim());
    }

    private void trouble(String problem) {
        panels.setVisibility(View.GONE);
        setup.setVisibility(View.VISIBLE);
        dot.setBackgroundTintList(ColorStateList.valueOf(getColor(R.color.ink2)));
        if (!Termux.installed(this)) {
            state.setText("Termux is not installed");
            setupTitle.setText("Termux is needed");
            setupText.setText("The server runs inside Termux, which is free. Install Termux and Termux:Boot from F-Droid, then set up SheroFetch in it.");
            setupBtn.setVisibility(View.GONE);
            return;
        }
        setupBtn.setVisibility(View.VISIBLE);
        if ("pair".equals(problem)) {
            state.setText("Not connected yet");
            setupTitle.setText("Connect to the server");
            setupText.setText("Shero Server asks Termux for the server's key, once. Android will ask you to allow it to run commands in Termux.");
            setupBtn.setText(pairing ? "Connecting…" : "Connect");
            setupBtn.setOnClickListener(v -> pair());
        } else {
            state.setText("The server is not running");
            setupTitle.setText("Start the server");
            setupText.setText("It starts by itself when the phone boots. Start it now from here.");
            setupBtn.setText("Start server");
            setupBtn.setOnClickListener(v -> termux("Starting the server…", "start"));
        }
    }

    /* ------------------------------------------------------------ changing things */

    private void send(String key, Object value) {
        if (binding) return;
        // Spinners report their own selection after the screen is filled; nothing to send then.
        JSONObject cur = last == null ? null : last.optJSONObject("settings");
        if (cur != null && String.valueOf(cur.opt(key)).equals(String.valueOf(value))) return;
        net.execute(() -> {
            try {
                JSONObject st = Api.set(this, key, value);
                ui.post(() -> show(st));
            } catch (Exception e) {
                ui.post(() -> Toast.makeText(this, "The server did not take that change", Toast.LENGTH_SHORT).show());
            }
        });
    }

    private void preset(int lim, int srv, boolean ss, int cap, boolean wf) {
        try {
            JSONObject c = new JSONObject().put("limit_kbps", lim).put("serve_kbps", srv).put("soulseek", ss).put("capacity", cap).put("wifi_only", wf);
            net.execute(() -> {
                try { JSONObject st = Api.set(this, c); ui.post(() -> show(st)); }
                catch (Exception e) { ui.post(() -> Toast.makeText(this, "The server did not take that change", Toast.LENGTH_SHORT).show()); }
            });
        } catch (Exception ignored) { }
    }

    private void pair() {
        if (checkSelfPermission(Termux.PERMISSION) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[] { Termux.PERMISSION }, 1);
            return;
        }
        pairing = true;
        setupBtn.setText("Connecting…");
        Termux.run(this, (code, out, err) -> ui.post(() -> {
            pairing = false;
            String t = out == null ? "" : out.trim();
            if (code == 0 && t.length() >= 16 && !t.contains(" ")) {
                Api.setToken(this, t);
                Toast.makeText(this, "Connected", Toast.LENGTH_SHORT).show();
                tick();
            } else {
                setupText.setText("Termux said: " + (err == null || err.isEmpty() ? "no key (exit " + code + ")" : err.trim())
                    + "\n\nIn Termux, run:  echo allow-external-apps = true >> ~/.termux/termux.properties && termux-reload-settings");
                setupBtn.setText("Try again");
            }
        }), "control-token");
    }

    @Override
    public void onRequestPermissionsResult(int req, String[] perms, int[] res) {
        if (res.length > 0 && res[0] == PackageManager.PERMISSION_GRANTED) pair();
        else Toast.makeText(this, "Shero Server needs that to reach Termux", Toast.LENGTH_LONG).show();
    }

    private void termux(String msg, String... args) {
        if (checkSelfPermission(Termux.PERMISSION) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[] { Termux.PERMISSION }, 2);
            return;
        }
        Toast.makeText(this, msg, Toast.LENGTH_SHORT).show();
        state.setText(msg);
        Termux.run(this, (code, out, err) -> ui.post(() -> {
            if (code != 0 && !"stop".equals(args[0])) Toast.makeText(this, "Termux: " + (err == null || err.isEmpty() ? "exit " + code : err.trim()), Toast.LENGTH_LONG).show();
            ui.postDelayed(this::tick, 2500);
        }), args);
    }

    /* ------------------------------------------------------------ helpers */

    private void bindSwitch(Switch s, String key) { s.setOnCheckedChangeListener((CompoundButton v, boolean on) -> send(key, on)); }

    private interface Pick { void pick(int i); }

    private AdapterView.OnItemSelectedListener onPick(Pick p) {
        return new AdapterView.OnItemSelectedListener() {
            @Override public void onItemSelected(AdapterView<?> a, View v, int i, long id) { if (!binding && last != null) p.pick(i); }
            @Override public void onNothingSelected(AdapterView<?> a) {}
        };
    }

    private ArrayAdapter<String> adapter(String[] items) {
        ArrayAdapter<String> a = new ArrayAdapter<>(this, android.R.layout.simple_spinner_item, items);
        a.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        return a;
    }

    private static int indexOf(int[] arr, int v) { for (int i = 0; i < arr.length; i++) if (arr[i] == v) return i; return 0; }
    private static String mbytes(long b) { return b < 1048576 ? (b / 1024) + " KB" : String.format(Locale.US, "%.1f MB", b / 1048576.0); }
    private static String duration(long s) { return s < 3600 ? (s / 60) + " min" : s < 86400 ? (s / 3600) + " h " + (s % 3600 / 60) + " min" : (s / 86400) + " d " + (s % 86400 / 3600) + " h"; }
}
