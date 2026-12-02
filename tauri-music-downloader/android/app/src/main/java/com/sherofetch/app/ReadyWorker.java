package com.sherofetch.app;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import androidx.work.Constraints;
import androidx.work.NetworkType;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Every 15 minutes, even with the app closed, asks SheroFetch which of this person's songs
 * finished, and says so in a notification. It asks with the person's notify key (it reveals only
 * song titles), so no password or session is kept for it.
 */
public class ReadyWorker extends Worker {
    static final String CHANNEL = "ready";
    static final String NAME = "sherofetch-ready";

    public ReadyWorker(@NonNull Context c, @NonNull WorkerParameters p) { super(c, p); }

    static SharedPreferences prefs(Context c) { return c.getSharedPreferences("sherofetch-ready", Context.MODE_PRIVATE); }

    static void schedule(Context c) {
        Constraints net = new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build();
        PeriodicWorkRequest req = new PeriodicWorkRequest.Builder(ReadyWorker.class, 15, TimeUnit.MINUTES).setConstraints(net).build();
        WorkManager.getInstance(c).enqueueUniquePeriodicWork(NAME, ExistingPeriodicWorkPolicy.UPDATE, req);
    }

    static void cancel(Context c) { WorkManager.getInstance(c).cancelUniqueWork(NAME); }

    static String iso(long ms) {
        SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        f.setTimeZone(TimeZone.getTimeZone("UTC"));
        return f.format(new Date(ms));
    }

    @NonNull @Override
    public Result doWork() {
        Context c = getApplicationContext();
        SharedPreferences p = prefs(c);
        String url = p.getString("url", null), anon = p.getString("anon", null), key = p.getString("key", null);
        if (url == null || anon == null || key == null) { android.util.Log.i("SheroReady", "not set up"); return Result.success(); }
        long since = Math.max(p.getLong("checked", 0), p.getLong("seen", 0));
        if (since == 0) since = System.currentTimeMillis() - 15 * 60 * 1000;
        long now = System.currentTimeMillis();
        try {
            HttpURLConnection h = (HttpURLConnection) new URL(url + "/rest/v1/rpc/notify_done").openConnection();
            h.setConnectTimeout(15000);
            h.setReadTimeout(20000);
            h.setRequestMethod("POST");
            h.setDoOutput(true);
            h.setRequestProperty("apikey", anon);
            h.setRequestProperty("authorization", "Bearer " + anon);
            h.setRequestProperty("content-type", "application/json");
            try (OutputStream os = h.getOutputStream()) {
                os.write(new JSONObject().put("p_key", key).put("p_since", iso(since)).toString().getBytes(StandardCharsets.UTF_8));
            }
            int code = h.getResponseCode();
            android.util.Log.i("SheroReady", "checked since " + iso(since) + ": HTTP " + code);
            if (code != 200) return Result.retry();
            ByteArrayOutputStream b = new ByteArrayOutputStream();
            try (InputStream in = h.getInputStream()) { byte[] buf = new byte[8192]; int n; while ((n = in.read(buf)) > 0) b.write(buf, 0, n); }
            JSONArray rows = new JSONArray(b.toString("UTF-8"));
            p.edit().putLong("checked", now).apply();
            android.util.Log.i("SheroReady", rows.length() + " song(s) ready");
            if (rows.length() > 0) notifyReady(c, rows);
            return Result.success();
        } catch (Exception e) {
            android.util.Log.w("SheroReady", "check failed: " + e);
            return Result.retry();
        }
    }

    private static void notifyReady(Context c, JSONArray rows) {
        if (Build.VERSION.SDK_INT >= 33 && c.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return;
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm.getNotificationChannel(CHANNEL) == null) {
            nm.createNotificationChannel(new NotificationChannel(CHANNEL, "Songs ready", NotificationManager.IMPORTANCE_DEFAULT));
        }
        JSONObject first = rows.optJSONObject(0);
        String title = rows.length() == 1 ? "Yatta! " + first.optString("title") + " is ready" : "Yatta! " + rows.length() + " songs are ready";
        StringBuilder text = new StringBuilder();
        for (int i = 0; i < Math.min(rows.length(), 6); i++) {
            JSONObject r = rows.optJSONObject(i);
            if (text.length() > 0) text.append('\n');
            text.append(r.optString("title")).append(r.isNull("artist") ? "" : ", " + r.optString("artist"));
        }
        if (rows.length() > 6) text.append("\nand ").append(rows.length() - 6).append(" more");
        Intent open = new Intent(c, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP).putExtra("open", "library");
        PendingIntent pi = PendingIntent.getActivity(c, 11, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        nm.notify(11, new NotificationCompat.Builder(c, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_shero)
            .setContentTitle(title)
            .setContentText(rows.length() == 1 ? "Ready in your library. Tap to open." : text.toString().split("\n")[0])
            .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
            .setContentIntent(pi)
            .setAutoCancel(true)
            .build());
    }
}
