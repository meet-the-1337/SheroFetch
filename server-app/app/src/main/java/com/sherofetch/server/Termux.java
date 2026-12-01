package com.sherofetch.server;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Runs the server script inside Termux through its RUN_COMMAND service and hands back what it
 * printed. Termux only accepts this from apps the person allowed (the RUN_COMMAND permission) and
 * only when allow-external-apps is on in ~/.termux/termux.properties.
 */
final class Termux {
    static final String HOME = "/data/data/com.termux/files/home";
    static final String SCRIPT = HOME + "/sherofetch/termux/sherofetch-server.sh";
    static final String PERMISSION = "com.termux.permission.RUN_COMMAND";

    interface Done { void done(int code, String out, String err); }

    private static final AtomicInteger IDS = new AtomicInteger(1);
    private static final Map<Integer, Done> WAITING = new ConcurrentHashMap<>();

    static boolean installed(Context ctx) {
        try { ctx.getPackageManager().getPackageInfo("com.termux", 0); return true; } catch (Exception e) { return false; }
    }

    /** sherofetch-server.sh <args...>, in the background. */
    static void run(Context ctx, Done done, String... args) {
        int id = IDS.getAndIncrement();
        WAITING.put(id, done);
        Intent back = new Intent(ctx, Result.class).putExtra("id", id);
        int flags = PendingIntent.FLAG_ONE_SHOT | (android.os.Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
        PendingIntent pi = PendingIntent.getBroadcast(ctx, id, back, flags);
        Intent i = new Intent("com.termux.RUN_COMMAND")
            .setClassName("com.termux", "com.termux.app.RunCommandService")
            .putExtra("com.termux.RUN_COMMAND_PATH", SCRIPT)
            .putExtra("com.termux.RUN_COMMAND_ARGUMENTS", args)
            .putExtra("com.termux.RUN_COMMAND_WORKDIR", HOME)
            .putExtra("com.termux.RUN_COMMAND_BACKGROUND", true)
            .putExtra("com.termux.RUN_COMMAND_PENDING_INTENT", pi);
        try {
            ctx.startService(i);
        } catch (Exception e) {
            WAITING.remove(id);
            done.done(-1, "", e.getMessage() == null ? "Termux could not be reached" : e.getMessage());
            return;
        }
        // Termux never answers if it refused the command outright; give up after a while.
        new Handler(Looper.getMainLooper()).postDelayed(() -> {
            Done d = WAITING.remove(id);
            if (d != null) d.done(-2, "", "Termux did not answer. Is \"allow-external-apps = true\" set in Termux?");
        }, 45000);
    }

    public static class Result extends BroadcastReceiver {
        @Override public void onReceive(Context ctx, Intent intent) {
            Done d = WAITING.remove(intent.getIntExtra("id", 0));
            if (d == null) return;
            Bundle r = intent.getBundleExtra("result");
            if (r == null) { d.done(-3, "", "No answer from Termux"); return; }
            String err = r.getString("stderr", "");
            String errmsg = r.getString("errmsg", "");
            // err is Activity.RESULT_OK (-1) when Termux ran the command; exitCode is then the script's own.
            int code = r.getInt("err", -1) == -1 ? r.getInt("exitCode", 0) : -4;
            d.done(code, r.getString("stdout", ""), err.isEmpty() ? errmsg : err);
        }
    }
}
