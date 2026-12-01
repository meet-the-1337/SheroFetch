package com.sherofetch.server;

import android.content.Context;
import android.content.SharedPreferences;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

/** The worker's control API on this phone: 127.0.0.1:5052, token in the x-shero-token header. */
final class Api {
    static final String BASE = "http://127.0.0.1:5052";

    static class Unauthorized extends Exception {}
    static class Down extends Exception {}

    static SharedPreferences prefs(Context ctx) { return ctx.getSharedPreferences("shero", Context.MODE_PRIVATE); }
    static String token(Context ctx) { return prefs(ctx).getString("token", null); }
    static void setToken(Context ctx, String t) { prefs(ctx).edit().putString("token", t).apply(); }

    /** Blocking; call off the main thread. */
    static JSONObject call(Context ctx, String method, String path, JSONObject body) throws Exception {
        String token = token(ctx);
        if (token == null) throw new Unauthorized();
        HttpURLConnection c;
        try {
            c = (HttpURLConnection) new URL(BASE + path).openConnection();
            c.setConnectTimeout(2500);
            c.setReadTimeout(8000);
            c.setRequestMethod(method);
            c.setRequestProperty("x-shero-token", token);
            if (body != null) {
                c.setDoOutput(true);
                c.setRequestProperty("content-type", "application/json");
                try (OutputStream os = c.getOutputStream()) { os.write(body.toString().getBytes(StandardCharsets.UTF_8)); }
            }
            int code = c.getResponseCode();
            if (code == 401) throw new Unauthorized();
            try (InputStream in = code < 400 ? c.getInputStream() : c.getErrorStream()) {
                ByteArrayOutputStream b = new ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                int n;
                while (in != null && (n = in.read(buf)) > 0) b.write(buf, 0, n);
                return new JSONObject(b.size() == 0 ? "{}" : b.toString("UTF-8"));
            }
        } catch (Unauthorized e) {
            throw e;
        } catch (java.net.ConnectException | java.net.SocketTimeoutException e) {
            throw new Down();
        }
    }

    static JSONObject status(Context ctx) throws Exception { return call(ctx, "GET", "/status", null); }

    static JSONObject set(Context ctx, String key, Object value) throws Exception {
        return call(ctx, "POST", "/settings", new JSONObject().put(key, value));
    }

    static JSONObject set(Context ctx, JSONObject changes) throws Exception { return call(ctx, "POST", "/settings", changes); }
}
