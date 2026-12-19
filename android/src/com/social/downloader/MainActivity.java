package com.social.downloader;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.LinearLayout;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MainActivity extends Activity {
    private static final String SHELL_VERSION = "1.3.19";
    private static final String PREFS = "mediadrop_shell";
    private static final String KEY_BUNDLE_VER = "bundle_version";
    private static final String KEY_LIVE_URL = "live_url";
    private static final String DEFAULT_UA =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

    private WebView webView;
    private ExecutorService pool;
    private SharedPreferences prefs;
    private String pendingShareText = "";

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        pool = Executors.newCachedThreadPool();

        webView = new WebView(this);
        WebSettings ws = webView.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        ws.setDatabaseEnabled(true);
        ws.setAllowFileAccess(true);
        ws.setAllowContentAccess(true);
        ws.setAllowFileAccessFromFileURLs(true);
        ws.setAllowUniversalAccessFromFileURLs(true);
        ws.setMediaPlaybackRequiresUserGesture(false);
        ws.setCacheMode(WebSettings.LOAD_DEFAULT);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            ws.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        }

        webView.setBackgroundColor(0xFFF2F2F7);
        webView.setWebChromeClient(new WebChromeClient());
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, android.webkit.WebResourceRequest request) {
                String u = request != null && request.getUrl() != null ? request.getUrl().toString() : "";
                if (u.startsWith("file://")) return false;
                String liveUrl = prefs.getString(KEY_LIVE_URL, "");
                if (liveUrl != null && !liveUrl.isEmpty() && u.startsWith(liveUrl)) return false;
                // 严禁主 WebView 跳转外部 App（如 tiktok:// / snssdk*:// / intent:// / App Links）
                return true;
            }

            @Override
            @SuppressWarnings("deprecation")
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                if (url != null && url.startsWith("file://")) return false;
                String liveUrl = prefs.getString(KEY_LIVE_URL, "");
                if (url != null && liveUrl != null && !liveUrl.isEmpty() && url.startsWith(liveUrl)) return false;
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                if (pendingShareText != null && !pendingShareText.isEmpty()) {
                    String text = pendingShareText;
                    pendingShareText = "";
                    injectSharedText(text);
                }
            }
        });
        webView.addJavascriptInterface(new NativeBridge(), "AndroidBridge");
        setContentView(webView);

        handleShareIntent(getIntent());
        loadCurrentBundle();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) {
            webView.postDelayed(() -> {
                if (webView != null) {
                    webView.evaluateJavascript("window.__onAppResume && window.__onAppResume();", null);
                }
            }, 300);
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleShareIntent(intent);
        if (pendingShareText != null && !pendingShareText.isEmpty()) {
            String text = pendingShareText;
            pendingShareText = "";
            injectSharedText(text);
        }
    }

    private void handleShareIntent(Intent intent) {
        if (intent == null) return;
        if (Intent.ACTION_SEND.equals(intent.getAction()) && "text/plain".equals(intent.getType())) {
            String text = intent.getStringExtra(Intent.EXTRA_TEXT);
            if (text != null && !text.trim().isEmpty()) {
                pendingShareText = text.trim();
            }
        }
    }

    private void injectSharedText(String text) {
        String quoted = JSONObject.quote(text);
        String js = "(function(){var el=document.getElementById('urlInput');if(el){el.value=" + quoted
                + ";var btn=document.getElementById('parseBtn');if(btn)btn.click();}})();";
        runOnUiThread(() -> webView.evaluateJavascript(js, null));
    }

    private File getHotUpdateDir() {
        return new File(getFilesDir(), "web_hotupdate");
    }

    private void loadCurrentBundle() {
        String liveUrl = prefs.getString(KEY_LIVE_URL, "");
        if (liveUrl != null && !liveUrl.isEmpty()) {
            webView.loadUrl(liveUrl);
            return;
        }
        File hotIndex = new File(getHotUpdateDir(), "index.html");
        if (hotIndex.exists() && hotIndex.isFile()) {
            webView.loadUrl("file://" + hotIndex.getAbsolutePath());
        } else {
            webView.loadUrl("file:///android_asset/web/index.html");
        }
    }

    private void reply(final String id, final boolean ok, final Object payload) {
        final String data;
        if (payload instanceof JSONObject || payload instanceof JSONArray) {
            data = payload.toString();
        } else {
            data = JSONObject.quote(payload == null ? "" : String.valueOf(payload));
        }
        final String js = "window.__nativeCallback && window.__nativeCallback("
                + JSONObject.quote(id) + "," + ok + "," + data + ");";
        runOnUiThread(() -> {
            if (webView != null) {
                webView.evaluateJavascript(js, null);
            }
        });
    }

    private class NativeBridge {
        @JavascriptInterface
        public void postMessage(final String raw) {
            pool.execute(() -> {
                String id = "";
                try {
                    JSONObject msg = new JSONObject(raw);
                    id = msg.optString("id", "");
                    String action = msg.optString("action", "");
                    JSONObject params = msg.optJSONObject("params");
                    if (params == null) params = new JSONObject();

                    switch (action) {
                        case "getInfo":
                            handleGetInfo(id);
                            break;
                        case "readClipboard":
                            handleReadClipboard(id);
                            break;
                        case "httpFetch":
                            handleHttpFetch(id, params);
                            break;
                        case "resolveUrl":
                            handleResolveUrl(id, params);
                            break;
                        case "saveMedia":
                            handleSaveMedia(id, params);
                            break;
                        case "applyHotUpdate":
                            handleApplyHotUpdate(id, params);
                            break;
                        case "openLiveUrl":
                            handleOpenLiveUrl(id, params);
                            break;
                        case "resetBuiltin":
                            handleResetBuiltin(id);
                            break;
                        case "openPlatformLogin":
                            handleOpenPlatformLogin(id, params);
                            break;
                        default:
                            reply(id, false, "未知原生方法: " + action);
                    }
                } catch (Throwable t) {
                    reply(id, false, t.getMessage() != null ? t.getMessage() : t.toString());
                }
            });
        }
    }

    private void handleGetInfo(String id) throws Exception {
        JSONObject info = new JSONObject();
        info.put("platform", "android");
        info.put("shellVersion", SHELL_VERSION);
        String liveUrl = prefs.getString(KEY_LIVE_URL, "");
        File hotIndex = new File(getHotUpdateDir(), "index.html");
        if (liveUrl != null && !liveUrl.isEmpty()) {
            info.put("source", "live");
            info.put("bundleVersion", "live");
        } else if (hotIndex.exists()) {
            info.put("source", "hotupdate");
            info.put("bundleVersion", prefs.getString(KEY_BUNDLE_VER, "hotupdate"));
        } else {
            info.put("source", "builtin");
            info.put("bundleVersion", "v" + SHELL_VERSION);
        }
        reply(id, true, info);
    }

    private void handleReadClipboard(String id) {
        runOnUiThread(() -> {
            try {
                ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                String text = "";
                if (cm != null && cm.hasPrimaryClip()) {
                    ClipData clip = cm.getPrimaryClip();
                    if (clip != null && clip.getItemCount() > 0) {
                        ClipData.Item item = clip.getItemAt(0);
                        CharSequence cs = item.getText();
                        if (cs == null) {
                            cs = item.coerceToText(MainActivity.this);
                        }
                        text = cs != null ? cs.toString() : "";
                    }
                }
                JSONObject res = new JSONObject();
                res.put("text", text);
                reply(id, true, res);
            } catch (Throwable t) {
                reply(id, false, t.getMessage());
            }
        });
    }

    private void applyHeaders(HttpURLConnection conn, JSONObject headers) {
        applyHeaders(conn, headers, true);
    }

    private void applyHeaders(HttpURLConnection conn, JSONObject headers, boolean includeCookie) {
        boolean hasUa = false;
        if (headers != null) {
            Iterator<String> keys = headers.keys();
            while (keys.hasNext()) {
                String k = keys.next();
                String v = headers.optString(k, "");
                if (!k.isEmpty() && !v.isEmpty()) {
                    if (!includeCookie && k.equalsIgnoreCase("Cookie")) continue;
                    conn.setRequestProperty(k, v);
                    if (k.equalsIgnoreCase("User-Agent")) hasUa = true;
                }
            }
        }
        if (!hasUa) {
            conn.setRequestProperty("User-Agent", DEFAULT_UA);
        }
    }

    private boolean sharesCookieDomain(String hostA, String hostB) {
        String a = hostA == null ? "" : hostA.toLowerCase();
        String b = hostB == null ? "" : hostB.toLowerCase();
        if (a.isEmpty() || b.isEmpty()) return false;
        if (a.equals(b)) return true;
        String[] roots = new String[]{"tiktok.com", "instagram.com", "x.com", "twitter.com"};
        for (String root : roots) {
            boolean matchA = a.equals(root) || a.endsWith("." + root);
            boolean matchB = b.equals(root) || b.endsWith("." + root);
            if (matchA && matchB) return true;
        }
        return false;
    }

    private String collectSetCookies(HttpURLConnection conn) {
        StringBuilder sb = new StringBuilder();
        Map<String, List<String>> hdrs = conn.getHeaderFields();
        if (hdrs == null) return "";
        for (Map.Entry<String, List<String>> e : hdrs.entrySet()) {
            if (e.getKey() != null && e.getKey().equalsIgnoreCase("Set-Cookie") && e.getValue() != null) {
                for (String c : e.getValue()) {
                    if (sb.length() > 0) sb.append(", ");
                    sb.append(c);
                }
            }
        }
        return sb.toString();
    }

    private void handleHttpFetch(String id, JSONObject params) throws Exception {
        String urlStr = params.getString("url");
        String method = params.optString("method", "GET").toUpperCase();
        JSONObject headers = params.optJSONObject("headers");
        String body = params.optString("body", "");
        boolean follow = params.optBoolean("followRedirects", true);

        URL initialUrl = new URL(urlStr);
        String originalHost = initialUrl.getHost() != null ? initialUrl.getHost().toLowerCase() : "";
        String curUrl = urlStr;
        String curMethod = method;
        String curBody = body;

        HttpURLConnection conn = null;
        int status = 0;
        String location = "";
        StringBuilder allSetCookies = new StringBuilder();
        int maxHops = follow ? 6 : 0;

        for (int hop = 0; hop <= maxHops; hop++) {
            URL u = new URL(curUrl);
            String curHost = u.getHost() != null ? u.getHost().toLowerCase() : "";
            boolean keepCookie = hop == 0 || sharesCookieDomain(originalHost, curHost);

            conn = (HttpURLConnection) u.openConnection();
            conn.setRequestMethod(curMethod);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(20000);
            conn.setInstanceFollowRedirects(false);
            applyHeaders(conn, headers, keepCookie);

            if (!"GET".equals(curMethod) && !"HEAD".equals(curMethod)) {
                byte[] data = curBody.getBytes(StandardCharsets.UTF_8);
                conn.setDoOutput(true);
                try (OutputStream os = conn.getOutputStream()) {
                    os.write(data);
                }
            }

            status = conn.getResponseCode();
            location = conn.getHeaderField("Location");
            String hopCookie = collectSetCookies(conn);
            if (!hopCookie.isEmpty()) {
                if (allSetCookies.length() > 0) allSetCookies.append(", ");
                allSetCookies.append(hopCookie);
            }

            boolean isRedirect = follow && hop < maxHops && location != null && !location.isEmpty()
                    && (status == 301 || status == 302 || status == 303 || status == 307 || status == 308);
            if (isRedirect) {
                String nextUrl = new URL(u, location).toString();
                if (!nextUrl.startsWith("http://") && !nextUrl.startsWith("https://")) {
                    break;
                }
                conn.disconnect();
                curUrl = nextUrl;
                if (status == 303 || ((status == 301 || status == 302) && "POST".equals(curMethod))) {
                    curMethod = "GET";
                    curBody = "";
                }
            } else {
                break;
            }
        }

        InputStream is = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
        String respBody = "";
        if (is != null) {
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = is.read(buf)) != -1) {
                baos.write(buf, 0, n);
            }
            respBody = new String(baos.toByteArray(), StandardCharsets.UTF_8);
            is.close();
        }
        String finalUrl = conn.getURL() != null ? conn.getURL().toString() : curUrl;
        String setCookie = allSetCookies.toString();
        conn.disconnect();

        JSONObject res = new JSONObject();
        res.put("status", status);
        res.put("body", respBody);
        res.put("url", finalUrl);
        res.put("location", location == null ? "" : location);
        res.put("setCookie", setCookie);
        reply(id, true, res);
    }

    private void handleResolveUrl(String id, JSONObject params) throws Exception {
        String cur = params.getString("url");
        JSONObject headers = params.optJSONObject("headers");
        for (int i = 0; i < 6; i++) {
            if (!cur.startsWith("http://") && !cur.startsWith("https://")) break;
            HttpURLConnection conn = (HttpURLConnection) new URL(cur).openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(10000);
            conn.setReadTimeout(10000);
            applyHeaders(conn, headers);
            int code = conn.getResponseCode();
            String loc = conn.getHeaderField("Location");
            conn.disconnect();
            if (loc != null && !loc.isEmpty() && code >= 300 && code < 400) {
                String next = new URL(new URL(cur), loc).toString();
                if (!next.startsWith("http://") && !next.startsWith("https://")) break;
                cur = next;
            } else {
                break;
            }
        }
        JSONObject res = new JSONObject();
        res.put("url", cur);
        reply(id, true, res);
    }

    private void handleSaveMedia(String id, JSONObject params) throws Exception {
        String urlStr = params.getString("url");
        String filename = params.optString("filename", "mediadrop_" + System.currentTimeMillis() + ".mp4");
        String mediaType = params.optString("mediaType", "video");
        JSONObject headers = params.optJSONObject("headers");
        boolean isImage = "image".equalsIgnoreCase(mediaType);

        String safeName = filename.replaceAll("[\\\\/:*?\"<>|\\r\\n]+", "_");
        if (isImage && !safeName.matches(".*\\.(jpg|jpeg|png|webp)$")) {
            safeName += ".jpg";
        } else if (!isImage && !safeName.endsWith(".mp4")) {
            safeName += ".mp4";
        }
        String mime = isImage ? "image/jpeg" : "video/mp4";

        // 先尝试 Range 4 线程并发分段下载（视频 >= 1MB 且官方 CDN 支持 206）
        File fastTmp = null;
        if (!isImage) {
            fastTmp = tryParallelRangeDownload(urlStr, headers);
        }

        if (fastTmp != null && fastTmp.exists()) {
            try {
                writeFileToGallery(fastTmp, safeName, mime, isImage);
            } finally {
                fastTmp.delete();
            }
        } else {
            // 单流高速回退（64KB 缓冲 + 关闭无谓压缩协商）
            HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(60000);
            conn.setInstanceFollowRedirects(true);
            conn.setRequestProperty("Accept-Encoding", "identity");
            applyHeaders(conn, headers);

            int code = conn.getResponseCode();
            if (code < 200 || code >= 300) {
                conn.disconnect();
                throw new Exception("下载失败，官方服务器返回 HTTP " + code);
            }

            try (InputStream is = new BufferedInputStream(conn.getInputStream(), 65536)) {
                writeStreamToGallery(is, safeName, mime, isImage);
            } finally {
                conn.disconnect();
            }
        }

        JSONObject res = new JSONObject();
        res.put("message", "已保存到相册 MediaDrop/" + safeName);
        reply(id, true, res);
    }

    private File tryParallelRangeDownload(String urlStr, JSONObject headers) {
        try {
            // 探测是否支持 206 Partial Content 并解析最终重定向 URL 与总字节数
            HttpURLConnection probe = (HttpURLConnection) new URL(urlStr).openConnection();
            probe.setConnectTimeout(10000);
            probe.setReadTimeout(10000);
            probe.setInstanceFollowRedirects(true);
            probe.setRequestProperty("Accept-Encoding", "identity");
            probe.setRequestProperty("Range", "bytes=0-0");
            applyHeaders(probe, headers);
            int code = probe.getResponseCode();
            String contentRange = probe.getHeaderField("Content-Range");
            String finalUrl = probe.getURL() != null ? probe.getURL().toString() : urlStr;
            probe.disconnect();

            if (code != 206 || contentRange == null || !contentRange.contains("/")) {
                return null;
            }
            String totalStr = contentRange.substring(contentRange.lastIndexOf('/') + 1).trim();
            long totalLen = Long.parseLong(totalStr);
            if (totalLen < 1024 * 1024) {
                return null;
            }

            final int threads = 4;
            final File tmp = new File(getCacheDir(), "dl_" + System.nanoTime() + ".mp4");
            try (java.io.RandomAccessFile raf = new java.io.RandomAccessFile(tmp, "rw")) {
                raf.setLength(totalLen);
            }

            final long chunkSize = (totalLen + threads - 1) / threads;
            final java.util.concurrent.CountDownLatch latch = new java.util.concurrent.CountDownLatch(threads);
            final java.util.concurrent.atomic.AtomicBoolean failed = new java.util.concurrent.atomic.AtomicBoolean(false);

            for (int i = 0; i < threads; i++) {
                final long start = i * chunkSize;
                final long end = Math.min(totalLen - 1, start + chunkSize - 1);
                if (start > end) {
                    latch.countDown();
                    continue;
                }
                pool.execute(() -> {
                    HttpURLConnection c = null;
                    try {
                        c = (HttpURLConnection) new URL(finalUrl).openConnection();
                        c.setConnectTimeout(12000);
                        c.setReadTimeout(45000);
                        c.setInstanceFollowRedirects(true);
                        c.setRequestProperty("Accept-Encoding", "identity");
                        c.setRequestProperty("Range", "bytes=" + start + "-" + end);
                        applyHeaders(c, headers);
                        int rc = c.getResponseCode();
                        if (rc != 206 && rc != 200) {
                            failed.set(true);
                            return;
                        }
                        try (InputStream is = new BufferedInputStream(c.getInputStream(), 65536);
                             java.io.RandomAccessFile raf = new java.io.RandomAccessFile(tmp, "rw")) {
                            raf.seek(start);
                            byte[] buf = new byte[65536];
                            long remaining = end - start + 1;
                            int n;
                            while (remaining > 0 && !failed.get() && (n = is.read(buf, 0, (int) Math.min(buf.length, remaining))) != -1) {
                                raf.write(buf, 0, n);
                                remaining -= n;
                            }
                            if (remaining != 0) failed.set(true);
                        }
                    } catch (Throwable t) {
                        failed.set(true);
                    } finally {
                        if (c != null) c.disconnect();
                        latch.countDown();
                    }
                });
            }

            boolean done = latch.await(90, java.util.concurrent.TimeUnit.SECONDS);
            if (!done || failed.get() || tmp.length() != totalLen) {
                tmp.delete();
                return null;
            }
            return tmp;
        } catch (Throwable ignored) {
            return null;
        }
    }

    private void writeFileToGallery(File src, String safeName, String mime, boolean isImage) throws Exception {
        try (InputStream is = new BufferedInputStream(new java.io.FileInputStream(src), 65536)) {
            writeStreamToGallery(is, safeName, mime, isImage);
        }
    }

    private void writeStreamToGallery(InputStream is, String safeName, String mime, boolean isImage) throws Exception {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentResolver resolver = getContentResolver();
            ContentValues values = new ContentValues();
            values.put(MediaStore.MediaColumns.DISPLAY_NAME, safeName);
            values.put(MediaStore.MediaColumns.MIME_TYPE, mime);
            String relDir = (isImage ? Environment.DIRECTORY_PICTURES : Environment.DIRECTORY_MOVIES) + "/MediaDrop";
            values.put(MediaStore.MediaColumns.RELATIVE_PATH, relDir);
            Uri collection = isImage
                    ? MediaStore.Images.Media.EXTERNAL_CONTENT_URI
                    : MediaStore.Video.Media.EXTERNAL_CONTENT_URI;
            Uri itemUri = resolver.insert(collection, values);
            if (itemUri == null) throw new Exception("创建相册文件失败");
            try (OutputStream os = resolver.openOutputStream(itemUri)) {
                byte[] buf = new byte[65536];
                int n;
                while ((n = is.read(buf)) != -1) {
                    os.write(buf, 0, n);
                }
            }
        } else {
            File baseDir = Environment.getExternalStoragePublicDirectory(
                    isImage ? Environment.DIRECTORY_PICTURES : Environment.DIRECTORY_MOVIES);
            File dir = new File(baseDir, "MediaDrop");
            if (!dir.exists()) dir.mkdirs();
            File out = new File(dir, safeName);
            try (FileOutputStream os = new FileOutputStream(out)) {
                byte[] buf = new byte[65536];
                int n;
                while ((n = is.read(buf)) != -1) {
                    os.write(buf, 0, n);
                }
            }
            MediaScannerConnection.scanFile(this, new String[]{out.getAbsolutePath()}, new String[]{mime}, null);
        }
    }

    private void handleApplyHotUpdate(String id, JSONObject params) throws Exception {
        String baseUrl = params.getString("baseUrl").replaceAll("/+$", "");
        String manifestText = downloadText(baseUrl + "/manifest.json");
        JSONObject manifest = new JSONObject(manifestText);
        String version = manifest.optString("version", "updated");
        JSONArray files = manifest.getJSONArray("files");

        File tmpDir = new File(getFilesDir(), "web_hotupdate_tmp");
        deleteRec(tmpDir);
        tmpDir.mkdirs();

        for (int i = 0; i < files.length(); i++) {
            String rel = files.getString(i).replaceFirst("^/+", "");
            if (rel.contains("..")) continue;
            byte[] content = downloadBytes(baseUrl + "/" + rel + "?t=" + System.currentTimeMillis());
            File dest = new File(tmpDir, rel);
            File parent = dest.getParentFile();
            if (parent != null && !parent.exists()) parent.mkdirs();
            try (FileOutputStream fos = new FileOutputStream(dest)) {
                fos.write(content);
            }
        }

        File target = getHotUpdateDir();
        deleteRec(target);
        if (!tmpDir.renameTo(target)) {
            throw new Exception("写入热更新目录失败");
        }
        prefs.edit().putString(KEY_BUNDLE_VER, version).remove(KEY_LIVE_URL).apply();

        JSONObject res = new JSONObject();
        res.put("message", "热更新成功（" + version + "），正在重载...");
        reply(id, true, res);
        runOnUiThread(this::loadCurrentBundle);
    }

    private void handleOpenLiveUrl(String id, JSONObject params) throws Exception {
        String url = params.getString("url");
        prefs.edit().putString(KEY_LIVE_URL, url).apply();
        JSONObject res = new JSONObject();
        res.put("ok", true);
        reply(id, true, res);
        runOnUiThread(() -> webView.loadUrl(url));
    }

    private void handleResetBuiltin(String id) throws Exception {
        deleteRec(getHotUpdateDir());
        prefs.edit().remove(KEY_BUNDLE_VER).remove(KEY_LIVE_URL).apply();
        JSONObject res = new JSONObject();
        res.put("ok", true);
        reply(id, true, res);
        runOnUiThread(this::loadCurrentBundle);
    }

    private boolean hasValidPlatformCookie(String platform, String cookie) {
        return hasValidPlatformCookie(platform, cookie, true);
    }

    private boolean hasValidPlatformCookie(String platform, String cookie, boolean allowPartial) {
        if (cookie == null || cookie.isEmpty()) return false;
        if ("x".equals(platform)) {
            return cookie.contains("auth_token=") && cookie.contains("ct0=");
        }
        if ("tiktok".equals(platform)) {
            if (cookie.contains("sessionid=")
                    || cookie.contains("sessionid_ss=")
                    || cookie.contains("sid_tt=")) {
                return true;
            }
            return allowPartial && cookie.contains("sid_guard=");
        }
        return cookie.contains("sessionid=");
    }

    private String mergeCookieHeader(String... cookieStrings) {
        java.util.LinkedHashMap<String, String> map = new java.util.LinkedHashMap<>();
        if (cookieStrings != null) {
            for (String raw : cookieStrings) {
                if (raw == null || raw.isEmpty()) continue;
                String[] parts = raw.split(";");
                for (String p : parts) {
                    int idx = p.indexOf('=');
                    if (idx <= 0) continue;
                    String k = p.substring(0, idx).trim();
                    String v = p.substring(idx + 1).trim();
                    if (!k.isEmpty() && !v.isEmpty()) {
                        map.put(k, v);
                    }
                }
            }
        }
        StringBuilder sb = new StringBuilder();
        for (Map.Entry<String, String> e : map.entrySet()) {
            if (sb.length() > 0) sb.append("; ");
            sb.append(e.getKey()).append("=").append(e.getValue());
        }
        return sb.toString();
    }

    private String cookieKeyNames(String cookie) {
        if (cookie == null || cookie.isEmpty()) return "(empty)";
        StringBuilder sb = new StringBuilder();
        for (String p : cookie.split(";")) {
            int idx = p.indexOf('=');
            if (idx > 0) {
                if (sb.length() > 0) sb.append(",");
                sb.append(p.substring(0, idx).trim());
            }
        }
        return sb.length() > 0 ? sb.toString() : "(none)";
    }

    private String readPlatformCookie(CookieManager cm, String platform, String cookieHost, String currentUrl) {
        String curCookie = "";
        if (currentUrl != null && (currentUrl.startsWith("http://") || currentUrl.startsWith("https://"))) {
            String low = currentUrl.toLowerCase();
            if (("tiktok".equals(platform) && low.contains("tiktok.com"))
                    || ("x".equals(platform) && (low.contains("x.com") || low.contains("twitter.com")))
                    || ("instagram".equals(platform) && low.contains("instagram.com"))) {
                curCookie = cm.getCookie(currentUrl);
            }
        }
        if ("x".equals(platform)) {
            return mergeCookieHeader(
                    cm.getCookie("https://twitter.com/"),
                    cm.getCookie("https://x.com/"),
                    curCookie
            );
        }
        if ("tiktok".equals(platform)) {
            return mergeCookieHeader(
                    cm.getCookie("https://tiktok.com/"),
                    cm.getCookie("https://m.tiktok.com/"),
                    cm.getCookie("https://www.tiktok.com/"),
                    curCookie
            );
        }
        return mergeCookieHeader(
                cm.getCookie("https://instagram.com/"),
                cm.getCookie(cookieHost),
                curCookie
        );
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void configureLoginWebView(WebView wv, CookieManager cm) {
        WebSettings s = wv.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setSupportMultipleWindows(true);
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            cm.setAcceptThirdPartyCookies(wv, true);
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void handleOpenPlatformLogin(String id, JSONObject params) throws Exception {
        String rawPlatform = params.optString("platform", "instagram").toLowerCase();
        String platform;
        String loginUrl;
        String cookieHost;
        String title;
        if ("x".equals(rawPlatform)) {
            platform = "x";
            loginUrl = "https://x.com/i/flow/login";
            cookieHost = "https://x.com/";
            title = "登录 X 官方账号";
        } else if ("tiktok".equals(rawPlatform)) {
            platform = "tiktok";
            loginUrl = "https://www.tiktok.com/login";
            cookieHost = "https://www.tiktok.com/";
            title = "登录 TikTok 官方账号";
        } else {
            platform = "instagram";
            loginUrl = "https://www.instagram.com/accounts/login/";
            cookieHost = "https://www.instagram.com/";
            title = "登录 Instagram 官方账号";
        }

        JSONObject okRes = new JSONObject();
        okRes.put("ok", true);
        reply(id, true, okRes);

        runOnUiThread(() -> {
            android.app.Dialog dialog = new android.app.Dialog(MainActivity.this, android.R.style.Theme_DeviceDefault_NoActionBar);
            LinearLayout root = new LinearLayout(MainActivity.this);
            root.setOrientation(LinearLayout.VERTICAL);
            root.setBackgroundColor(0xFF0B0E14);
            root.setLayoutParams(new ViewGroup.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT));

            // 顶部导航栏
            LinearLayout bar = new LinearLayout(MainActivity.this);
            bar.setOrientation(LinearLayout.HORIZONTAL);
            bar.setGravity(android.view.Gravity.CENTER_VERTICAL);
            bar.setBackgroundColor(0xFF141923);
            float dp = getResources().getDisplayMetrics().density;
            int padH = (int) (12 * dp);
            int padV = (int) (10 * dp);
            bar.setPadding(padH, padV, padH, padV);

            android.widget.Button cancelBtn = new android.widget.Button(MainActivity.this);
            cancelBtn.setText("取消");
            cancelBtn.setTextColor(0xFFCBD5E1);
            cancelBtn.setBackgroundColor(0x00000000);
            cancelBtn.setAllCaps(false);

            android.widget.TextView titleTv = new android.widget.TextView(MainActivity.this);
            titleTv.setText(title);
            titleTv.setTextColor(0xFFF3F6FC);
            titleTv.setTextSize(16);
            titleTv.setGravity(android.view.Gravity.CENTER);
            LinearLayout.LayoutParams titleLp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
            titleTv.setLayoutParams(titleLp);

            android.widget.Button doneBtn = new android.widget.Button(MainActivity.this);
            doneBtn.setText("完成并保存");
            doneBtn.setTextColor(0xFFFFFFFF);
            doneBtn.setBackgroundColor(0xFF3B6FF5);
            doneBtn.setAllCaps(false);
            doneBtn.setPadding((int) (12 * dp), (int) (6 * dp), (int) (12 * dp), (int) (6 * dp));

            bar.addView(cancelBtn);
            bar.addView(titleTv);
            bar.addView(doneBtn);

            android.widget.FrameLayout webContainer = new android.widget.FrameLayout(MainActivity.this);
            webContainer.setLayoutParams(new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

            CookieManager cm = CookieManager.getInstance();
            cm.setAcceptCookie(true);

            WebView loginWv = new WebView(MainActivity.this);
            configureLoginWebView(loginWv, cm);
            loginWv.setLayoutParams(new android.widget.FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT));
            webContainer.addView(loginWv);

            root.addView(bar, new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
            root.addView(webContainer);

            final boolean[] closed = new boolean[]{false};
            final boolean[] autoScheduled = new boolean[]{false};
            final WebView[] popupRef = new WebView[]{null};
            final android.os.Handler pollHandler = new android.os.Handler(android.os.Looper.getMainLooper());
            final Runnable[] pollTaskRef = new Runnable[]{null};

            Runnable closePopup = () -> {
                if (popupRef[0] != null) {
                    WebView pw = popupRef[0];
                    popupRef[0] = null;
                    webContainer.removeView(pw);
                    pw.stopLoading();
                    pw.destroy();
                }
            };

            Runnable cleanupOnly = () -> {
                if (pollTaskRef[0] != null) {
                    pollHandler.removeCallbacks(pollTaskRef[0]);
                }
                closePopup.run();
                loginWv.stopLoading();
                loginWv.destroy();
            };

            Runnable captureAndClose = () -> {
                if (closed[0]) return;
                closed[0] = true;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                    cm.flush();
                }
                String curUrl = popupRef[0] != null ? popupRef[0].getUrl() : loginWv.getUrl();
                String cookie = readPlatformCookie(cm, platform, cookieHost, curUrl);
                boolean valid = hasValidPlatformCookie(platform, cookie);
                android.util.Log.d("MediaDropLogin", "capture platform=" + platform + " valid=" + valid
                        + " url=" + curUrl + " keys=" + cookieKeyNames(cookie));
                if (dialog.isShowing()) {
                    dialog.dismiss();
                }
                cleanupOnly.run();
                String payloadCookie = valid ? cookie : "";
                String js = "window.__onPlatformCookie && window.__onPlatformCookie("
                        + JSONObject.quote(platform) + "," + JSONObject.quote(payloadCookie) + ");";
                webView.evaluateJavascript(js, null);
            };

            Runnable checkCookieAndAutoClose = () -> {
                if (closed[0] || autoScheduled[0]) return;
                String curUrl = popupRef[0] != null ? popupRef[0].getUrl() : loginWv.getUrl();
                String c = readPlatformCookie(cm, platform, cookieHost, curUrl);
                if (hasValidPlatformCookie(platform, c, false)) {
                    autoScheduled[0] = true;
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                        cm.flush();
                    }
                    android.util.Log.d("MediaDropLogin", "auto-detected valid cookie for " + platform
                            + " at " + curUrl + " keys=" + cookieKeyNames(c));
                    pollHandler.postDelayed(captureAndClose, 800);
                }
            };

            pollTaskRef[0] = new Runnable() {
                @Override
                public void run() {
                    if (closed[0]) return;
                    checkCookieAndAutoClose.run();
                    if (!closed[0] && !autoScheduled[0]) {
                        pollHandler.postDelayed(this, 1000);
                    }
                }
            };

            cancelBtn.setOnClickListener(v -> {
                if (closed[0]) return;
                closed[0] = true;
                if (dialog.isShowing()) {
                    dialog.dismiss();
                }
                cleanupOnly.run();
            });
            doneBtn.setOnClickListener(v -> captureAndClose.run());

            dialog.setOnDismissListener(d -> {
                if (!closed[0]) {
                    closed[0] = true;
                    cleanupOnly.run();
                }
            });

            loginWv.setWebChromeClient(new WebChromeClient() {
                @Override
                public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, android.os.Message resultMsg) {
                    closePopup.run();
                    WebView popupWv = new WebView(MainActivity.this);
                    configureLoginWebView(popupWv, cm);
                    popupWv.setLayoutParams(new android.widget.FrameLayout.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT,
                            ViewGroup.LayoutParams.MATCH_PARENT));
                    popupWv.setWebChromeClient(new WebChromeClient() {
                        @Override
                        public void onCloseWindow(WebView window) {
                            closePopup.run();
                            checkCookieAndAutoClose.run();
                        }
                    });
                    popupWv.setWebViewClient(new WebViewClient() {
                        @Override
                        public boolean shouldOverrideUrlLoading(WebView v, android.webkit.WebResourceRequest request) {
                            String u = request.getUrl() != null ? request.getUrl().toString() : "";
                            if (!(u.startsWith("http://") || u.startsWith("https://"))) {
                                android.util.Log.d("MediaDropLogin", "popup blocked scheme: " + u);
                                checkCookieAndAutoClose.run();
                                return true;
                            }
                            return false;
                        }

                        @Override
                        @SuppressWarnings("deprecation")
                        public boolean shouldOverrideUrlLoading(WebView v, String url) {
                            if (!(url != null && (url.startsWith("http://") || url.startsWith("https://")))) {
                                checkCookieAndAutoClose.run();
                                return true;
                            }
                            return false;
                        }

                        @Override
                        public void onPageFinished(WebView v, String url) {
                            super.onPageFinished(v, url);
                            checkCookieAndAutoClose.run();
                        }

                        @Override
                        public void doUpdateVisitedHistory(WebView v, String url, boolean isReload) {
                            super.doUpdateVisitedHistory(v, url, isReload);
                            checkCookieAndAutoClose.run();
                        }
                    });
                    popupRef[0] = popupWv;
                    webContainer.addView(popupWv);
                    WebView.WebViewTransport transport = (WebView.WebViewTransport) resultMsg.obj;
                    transport.setWebView(popupWv);
                    resultMsg.sendToTarget();
                    return true;
                }

                @Override
                public void onCloseWindow(WebView window) {
                    android.util.Log.d("MediaDropLogin", "main loginWv onCloseWindow");
                    checkCookieAndAutoClose.run();
                }
            });

            loginWv.setWebViewClient(new WebViewClient() {
                @Override
                public boolean shouldOverrideUrlLoading(WebView view, android.webkit.WebResourceRequest request) {
                    String u = request.getUrl() != null ? request.getUrl().toString() : "";
                    if (!(u.startsWith("http://") || u.startsWith("https://"))) {
                        android.util.Log.d("MediaDropLogin", "blocked deep link: " + u);
                        checkCookieAndAutoClose.run();
                        return true;
                    }
                    return false;
                }

                @Override
                @SuppressWarnings("deprecation")
                public boolean shouldOverrideUrlLoading(WebView view, String url) {
                    if (!(url != null && (url.startsWith("http://") || url.startsWith("https://")))) {
                        checkCookieAndAutoClose.run();
                        return true;
                    }
                    return false;
                }

                @Override
                public void onReceivedError(WebView view, android.webkit.WebResourceRequest request, android.webkit.WebResourceError error) {
                    super.onReceivedError(view, request, error);
                    if (request != null && request.isForMainFrame()) {
                        String info = "登录页加载错误 " + error.getErrorCode() + ": " + error.getDescription() + " (" + request.getUrl() + ")";
                        android.util.Log.e("MediaDropLogin", info);
                        String js = "var sb=document.getElementById('statusBar');if(sb){sb.className='status-bar err';sb.textContent=" + JSONObject.quote(info) + ";}";
                        webView.evaluateJavascript(js, null);
                    }
                }

                @Override
                public void onReceivedHttpError(WebView view, android.webkit.WebResourceRequest request, android.webkit.WebResourceResponse errorResponse) {
                    super.onReceivedHttpError(view, request, errorResponse);
                    if (request != null && request.isForMainFrame()) {
                        String info = "登录页 HTTP " + errorResponse.getStatusCode() + " (" + request.getUrl() + ")";
                        android.util.Log.e("MediaDropLogin", info);
                        String js = "var sb=document.getElementById('statusBar');if(sb){sb.className='status-bar err';sb.textContent=" + JSONObject.quote(info) + ";}";
                        webView.evaluateJavascript(js, null);
                    }
                }

                @Override
                public void onReceivedSslError(WebView view, android.webkit.SslErrorHandler handler, android.net.http.SslError error) {
                    String info = "登录页 SSL 错误 code=" + (error != null ? error.getPrimaryError() : -1) + " (" + (error != null ? error.getUrl() : "") + ")";
                    android.util.Log.e("MediaDropLogin", info);
                    String js = "var sb=document.getElementById('statusBar');if(sb){sb.className='status-bar err';sb.textContent=" + JSONObject.quote(info) + ";}";
                    webView.evaluateJavascript(js, null);
                    super.onReceivedSslError(view, handler, error);
                }

                @Override
                public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) {
                    super.doUpdateVisitedHistory(view, url, isReload);
                    android.util.Log.d("MediaDropLogin", "history url=" + url);
                    checkCookieAndAutoClose.run();
                }

                @Override
                public void onPageFinished(WebView view, String url) {
                    super.onPageFinished(view, url);
                    android.util.Log.d("MediaDropLogin", "finished url=" + url);
                    checkCookieAndAutoClose.run();
                }
            });

            dialog.setContentView(root);
            if (dialog.getWindow() != null) {
                dialog.getWindow().setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
                dialog.getWindow().setSoftInputMode(android.view.WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
            }
            dialog.show();

            loginWv.loadUrl(loginUrl);
            pollHandler.postDelayed(pollTaskRef[0], 1500);
        });
    }

    private String downloadText(String url) throws Exception {
        return new String(downloadBytes(url), StandardCharsets.UTF_8);
    }

    private byte[] downloadBytes(String urlStr) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setConnectTimeout(12000);
        conn.setReadTimeout(20000);
        int code = conn.getResponseCode();
        if (code < 200 || code >= 300) {
            conn.disconnect();
            throw new Exception("拉取更新文件失败 HTTP " + code + " (" + urlStr + ")");
        }
        try (InputStream is = conn.getInputStream(); ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = is.read(buf)) != -1) baos.write(buf, 0, n);
            return baos.toByteArray();
        } finally {
            conn.disconnect();
        }
    }

    private void deleteRec(File f) {
        if (f == null || !f.exists()) return;
        if (f.isDirectory()) {
            File[] children = f.listFiles();
            if (children != null) {
                for (File c : children) deleteRec(c);
            }
        }
        f.delete();
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        if (pool != null) pool.shutdownNow();
        if (webView != null) webView.destroy();
    }
}
