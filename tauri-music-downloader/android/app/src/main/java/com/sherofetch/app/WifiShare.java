package com.sherofetch.app;

import android.content.Context;
import android.media.MediaScannerConnection;
import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Locale;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/**
 * A small web server for the local Wi-Fi, running only while the person keeps it on: a PC on the
 * same network opens its address (shown as a QR code in the app) and downloads Music/SheroFetch,
 * one song or everything as a zip, or uploads songs to the phone. Every request needs the random
 * key in the address, so other devices on the network cannot browse the phone.
 */
final class WifiShare {
    private static final String[] AUDIO = { ".flac", ".mp3", ".opus", ".ogg", ".m4a", ".wav", ".lrc", ".m3u8" };
    private final File root;
    private final Context ctx;
    private final String key;
    private ServerSocket server;
    private volatile boolean running;
    // The song list, built once in the background when sharing starts: on a big library (thousands
    // of files) walking the folder takes many seconds, so the page should not do it on every visit.
    private volatile List<File> listed;
    private volatile Map<File, Long> sizes = new HashMap<>();
    private volatile long listedAt;

    WifiShare(Context ctx, File root) {
        this.ctx = ctx.getApplicationContext();
        this.root = root;
        byte[] b = new byte[12];
        new SecureRandom().nextBytes(b);
        StringBuilder k = new StringBuilder();
        for (byte x : b) k.append(String.format(Locale.US, "%02x", x));
        this.key = k.toString();
    }

    /** Starts listening; returns http://<wifi address>:<port>/?k=<key>. */
    String start() throws Exception {
        String ip = wifiAddress();
        if (ip == null) throw new Exception("Connect the phone to Wi-Fi first");
        server = new ServerSocket(8765);
        server.setReuseAddress(true);
        running = true;
        Thread t = new Thread(() -> {
            while (running) {
                try {
                    Socket s = server.accept();
                    new Thread(() -> serve(s)).start();
                } catch (Exception e) {
                    if (!running) return;
                }
            }
        });
        t.setDaemon(true);
        t.start();
        new Thread(this::songs).start();
        return "http://" + ip + ":8765/?k=" + key;
    }

    void stop() {
        running = false;
        try { if (server != null) server.close(); } catch (Exception ignored) { }
    }

    private static String wifiAddress() throws Exception {
        for (NetworkInterface n : Collections.list(NetworkInterface.getNetworkInterfaces())) {
            if (!n.isUp() || n.isLoopback()) continue;
            String name = n.getName();
            if (!(name.startsWith("wlan") || name.startsWith("ap") || name.startsWith("swlan"))) continue;
            for (InetAddress a : Collections.list(n.getInetAddresses())) {
                if (a instanceof Inet4Address && a.isSiteLocalAddress()) return a.getHostAddress();
            }
        }
        return null;
    }

    private void serve(Socket s) {
        try (Socket sock = s) {
            sock.setSoTimeout(30000);
            InputStream in = new BufferedInputStream(sock.getInputStream());
            OutputStream out = sock.getOutputStream();
            String requestLine = readLine(in);
            if (requestLine == null) return;
            long length = -1;
            String line;
            while ((line = readLine(in)) != null && !line.isEmpty()) {
                if (line.toLowerCase(Locale.US).startsWith("content-length:")) length = Long.parseLong(line.substring(15).trim());
            }
            String[] parts = requestLine.split(" ");
            if (parts.length < 2) return;
            String method = parts[0], target = parts[1];
            String path = target.contains("?") ? target.substring(0, target.indexOf('?')) : target;
            String query = target.contains("?") ? target.substring(target.indexOf('?') + 1) : "";
            if (!query.contains("k=" + key)) { send(out, 403, "text/plain", "Wrong or missing key. Scan the code in the app again.".getBytes(StandardCharsets.UTF_8)); return; }
            path = URLDecoder.decode(path, "UTF-8");
            if (method.equals("GET") && path.equals("/")) send(out, 200, "text/html; charset=utf-8", page().getBytes(StandardCharsets.UTF_8));
            else if (method.equals("GET") && path.equals("/all.zip")) zipAll(out);
            else if (method.equals("GET") && path.startsWith("/f/")) file(out, path.substring(3));
            else if (method.equals("PUT") && path.startsWith("/up/")) upload(in, out, path.substring(4), length);
            else send(out, 404, "text/plain", "Not found".getBytes(StandardCharsets.UTF_8));
        } catch (Exception ignored) { }
    }

    private static String readLine(InputStream in) throws Exception {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        int c;
        while ((c = in.read()) != -1) {
            if (c == '\n') break;
            if (c != '\r') b.write(c);
            if (b.size() > 8192) return null;
        }
        return c == -1 && b.size() == 0 ? null : b.toString("UTF-8");
    }

    private static void send(OutputStream out, int code, String type, byte[] body) throws Exception {
        out.write(("HTTP/1.1 " + code + " OK\r\nContent-Type: " + type + "\r\nContent-Length: " + body.length + "\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.UTF_8));
        out.write(body);
        out.flush();
    }

    private synchronized List<File> songs() {
        if (listed != null && System.currentTimeMillis() - listedAt < 120_000) return listed;
        List<File> list = new ArrayList<>();
        Map<File, Long> size = new HashMap<>();
        walk(root, list, size, 0);
        Collections.sort(list, (a, b) -> a.getPath().compareToIgnoreCase(b.getPath()));
        sizes = size;
        listedAt = System.currentTimeMillis();
        listed = list;
        return list;
    }

    private long size(File f) { Long n = sizes.get(f); return n != null ? n : f.length(); }

    /** One stat per file (type and size together) instead of three; much faster on shared storage. */
    private void walk(File dir, List<File> list, Map<File, Long> size, int depth) {
        if (depth > 5) return;
        if (android.os.Build.VERSION.SDK_INT >= 26) {
            try (java.nio.file.DirectoryStream<java.nio.file.Path> ds = java.nio.file.Files.newDirectoryStream(dir.toPath())) {
                for (java.nio.file.Path p : ds) {
                    java.nio.file.attribute.BasicFileAttributes a;
                    try { a = java.nio.file.Files.readAttributes(p, java.nio.file.attribute.BasicFileAttributes.class); } catch (Exception e) { continue; }
                    File f = p.toFile();
                    if (a.isDirectory()) walk(f, list, size, depth + 1);
                    else if (isShared(f.getName())) { list.add(f); size.put(f, a.size()); }
                }
            } catch (Exception ignored) { }
            return;
        }
        File[] files = dir.listFiles();
        if (files == null) return;
        for (File f : files) {
            if (f.isDirectory()) walk(f, list, size, depth + 1);
            else if (isShared(f.getName())) { list.add(f); size.put(f, f.length()); }
        }
    }

    private static boolean isShared(String name) {
        String n = name.toLowerCase(Locale.US);
        if (n.contains(".part.")) return false;
        for (String e : AUDIO) if (n.endsWith(e)) return true;
        return false;
    }

    private String rel(File f) { return f.getPath().substring(root.getPath().length() + 1); }

    private File inRoot(String rel) throws Exception {
        File f = new File(root, rel).getCanonicalFile();
        if (!f.getPath().startsWith(root.getCanonicalPath() + File.separator)) throw new Exception("outside");
        return f;
    }

    private static String esc(String s) { return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;"); }

    private String page() throws Exception {
        List<File> list = songs();
        long total = 0;
        StringBuilder rows = new StringBuilder();
        for (File f : list) {
            if (f.getName().toLowerCase(Locale.US).endsWith(".lrc")) continue;
            total += size(f);
            String r = rel(f);
            rows.append("<li><a href=\"/f/").append(esc(URLEncoder.encode(r, "UTF-8").replace("+", "%20"))).append("?k=").append(key).append("\" download>")
                .append(esc(f.getName())).append("</a><span>").append(esc(r.contains("/") ? r.substring(0, r.lastIndexOf('/')) : "")).append(", ")
                .append(String.format(Locale.US, "%.1f MB", size(f) / 1048576.0)).append("</span></li>");
        }
        return "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>SheroFetch on your phone</title>"
            + "<style>:root{color-scheme:light dark;--p:#f8f1e4;--i:#2b1f17;--a:#b3261e;--m:#6b5a4c}@media(prefers-color-scheme:dark){:root{--p:#15110e;--i:#f4ecdf;--a:#f29a2e;--m:#b8a998}}"
            + "body{margin:0;font:16px/1.5 system-ui,sans-serif;background:var(--p);color:var(--i)}main{max-width:52rem;margin:0 auto;padding:24px 16px 64px}"
            + "h1{margin:0 0 4px;font-size:28px}p{color:var(--m)}a.btn,label.btn{display:inline-block;margin:8px 8px 0 0;padding:10px 18px;border-radius:999px;background:var(--a);color:var(--p);font-weight:700;text-decoration:none;cursor:pointer}"
            + "label.btn input{display:none}ul{list-style:none;padding:0;margin:24px 0 0}li{display:flex;flex-wrap:wrap;gap:4px 12px;justify-content:space-between;padding:10px 0;border-top:1px solid color-mix(in srgb,var(--m) 30%,transparent)}"
            + "li a{color:var(--i);font-weight:600;overflow-wrap:anywhere}li span{color:var(--m);font-size:14px}#msg{font-weight:700;color:var(--i)}</style></head><body><main>"
            + "<h1>SheroFetch on your phone</h1><p>" + list.size() + " files, " + String.format(Locale.US, "%.0f MB", total / 1048576.0) + ". Keep the Wi-Fi share open in the app while you copy. Yatta!</p>"
            + "<a class=\"btn\" href=\"/all.zip?k=" + key + "\" download=\"SheroFetch.zip\">Download everything (zip)</a>"
            + "<label class=\"btn\">Send songs to the phone<input type=\"file\" multiple accept=\"audio/*,.flac,.lrc\" id=\"up\"></label><p id=\"msg\"></p>"
            + "<ul>" + rows + "</ul></main><script>document.getElementById('up').onchange=async e=>{const m=document.getElementById('msg');let n=0;"
            + "for(const f of e.target.files){m.textContent='Sending '+f.name+'…';const r=await fetch('/up/'+encodeURIComponent(f.name)+'?k=" + key + "',{method:'PUT',body:f});if(r.ok)n++}"
            + "m.textContent='Sent '+n+' of '+e.target.files.length+' to Music/SheroFetch/From PC on the phone.';setTimeout(()=>location.reload(),1500)}</script></body></html>";
    }

    private void file(OutputStream out, String rel) throws Exception {
        File f = inRoot(rel);
        if (!f.isFile() || !isShared(f.getName())) { send(out, 404, "text/plain", "Not found".getBytes(StandardCharsets.UTF_8)); return; }
        String name = URLEncoder.encode(f.getName(), "UTF-8").replace("+", "%20");
        out.write(("HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nContent-Length: " + f.length()
            + "\r\nContent-Disposition: attachment; filename*=UTF-8''" + name + "\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.UTF_8));
        try (InputStream in = new FileInputStream(f)) { copy(in, out); }
        out.flush();
    }

    private void zipAll(OutputStream out) throws Exception {
        out.write("HTTP/1.1 200 OK\r\nContent-Type: application/zip\r\nContent-Disposition: attachment; filename=\"SheroFetch.zip\"\r\nConnection: close\r\n\r\n".getBytes(StandardCharsets.UTF_8));
        ZipOutputStream z = new ZipOutputStream(out);
        z.setLevel(0); // songs are already compressed; storing them is fast and costs no battery
        for (File f : songs()) {
            z.putNextEntry(new ZipEntry("SheroFetch/" + rel(f)));
            try (InputStream in = new FileInputStream(f)) { copy(in, z); }
            z.closeEntry();
        }
        z.finish();
        out.flush();
    }

    private void upload(InputStream in, OutputStream out, String name, long length) throws Exception {
        String clean = new File(name).getName().replaceAll("[\\\\/:*?\"<>|]", "_");
        if (length <= 0 || length > 400L * 1024 * 1024 || !isShared(clean)) { send(out, 400, "text/plain", "Songs only, up to 400 MB".getBytes(StandardCharsets.UTF_8)); return; }
        File dir = new File(root, "From PC");
        if (!dir.exists() && !dir.mkdirs()) throw new Exception("Could not make the folder");
        File dest = new File(dir, clean);
        try (OutputStream fo = new FileOutputStream(dest)) {
            byte[] buf = new byte[65536];
            long left = length;
            int n;
            while (left > 0 && (n = in.read(buf, 0, (int) Math.min(buf.length, left))) > 0) { fo.write(buf, 0, n); left -= n; }
        }
        MediaScannerConnection.scanFile(ctx, new String[] { dest.getAbsolutePath() }, null, null);
        listed = null; // the new song shows on the next page load
        send(out, 200, "text/plain", "ok".getBytes(StandardCharsets.UTF_8));
    }

    private static void copy(InputStream in, OutputStream out) throws Exception {
        byte[] buf = new byte[65536];
        int n;
        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
    }
}
