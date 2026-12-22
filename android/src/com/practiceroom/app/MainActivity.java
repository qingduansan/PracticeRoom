package com.practiceroom.app;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.util.Base64;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import java.io.File;
import java.io.FileOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

import org.json.JSONObject;

/**
 * Practice Room 安卓版：用系统 WebView 加载打包在 assets/ 里的页面。
 * 页面通过 https://appassets.practiceroom/ 这个虚拟地址提供（使 IndexedDB / localStorage / 麦克风正常工作）。
 */
public class MainActivity extends Activity {
    private static final String HOST = "appassets.practiceroom";
    private WebView web;
    private PermissionRequest pendingPerm;
    private ValueCallback<Uri[]> fileCb;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        web = new WebView(this);
        setContentView(web);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setTextZoom(100);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.addJavascriptInterface(new Bridge(), "PRAndroid");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (!HOST.equals(u.getHost())) return null;
                String path = u.getPath();
                if (path == null || path.equals("/")) path = "/index.html";
                try {
                    InputStream in = getAssets().open("www" + path);
                    String mime = path.endsWith(".html") ? "text/html" : path.endsWith(".js") ? "application/javascript" : path.endsWith(".json") ? "application/json" : "application/octet-stream";
                    return new WebResourceResponse(mime, "utf-8", in);
                } catch (Exception e) {
                    return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", null, null);
                }
            }
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                return !HOST.equals(req.getUrl().getHost());
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest req) {
                runOnUiThread(() -> {
                    boolean mic = false;
                    for (String r : req.getResources()) if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r)) mic = true;
                    if (!mic) { req.deny(); return; }
                    if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                        req.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
                    } else {
                        pendingPerm = req;
                        requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, 7);
                    }
                });
            }
            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                fileCb = cb;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("*/*");
                i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                try { startActivityForResult(Intent.createChooser(i, "选择文件"), 8); }
                catch (Exception e) { fileCb = null; return false; }
                return true;
            }
        });

        web.loadUrl("https://" + HOST + "/index.html");
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] res) {
        if (code == 7 && pendingPerm != null) {
            if (res.length > 0 && res[0] == PackageManager.PERMISSION_GRANTED) pendingPerm.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
            else pendingPerm.deny();
            pendingPerm = null;
        }
    }

    @Override
    protected void onActivityResult(int code, int result, Intent data) {
        if (code == 8 && fileCb != null) {
            Uri[] r = null;
            if (result == RESULT_OK && data != null) {
                if (data.getClipData() != null) {
                    int n = data.getClipData().getItemCount();
                    r = new Uri[n];
                    for (int k = 0; k < n; k++) r[k] = data.getClipData().getItemAt(k).getUri();
                } else if (data.getData() != null) r = new Uri[]{data.getData()};
            }
            fileCb.onReceiveValue(r);
            fileCb = null;
        }
    }

    /* 返回键：交给页面处理（相当于桌面版的 Esc）；页面在主页时再退出 */
    /* 电纸书翻页键：不同机型发出的键码不同，这里全部识别。
     * 只有在视奏练习页时才拦截（换一组 / 上一组）；其他页面里音量键等照常工作。 */
    private static int pageDir(int k) {
        switch (k) {
            case KeyEvent.KEYCODE_PAGE_DOWN: case KeyEvent.KEYCODE_DPAD_RIGHT: case KeyEvent.KEYCODE_DPAD_DOWN:
            case KeyEvent.KEYCODE_MEDIA_NEXT: case KeyEvent.KEYCODE_VOLUME_DOWN: case KeyEvent.KEYCODE_SPACE:
                return 1;
            case KeyEvent.KEYCODE_PAGE_UP: case KeyEvent.KEYCODE_DPAD_LEFT: case KeyEvent.KEYCODE_DPAD_UP:
            case KeyEvent.KEYCODE_MEDIA_PREVIOUS: case KeyEvent.KEYCODE_VOLUME_UP:
                return -1;
        }
        return 0;
    }
    private volatile boolean onSightPage = false;

    @Override
    public boolean dispatchKeyEvent(KeyEvent e) {
        int dir = pageDir(e.getKeyCode());
        if (dir != 0 && onSightPage) {
            if (e.getAction() == KeyEvent.ACTION_DOWN && e.getRepeatCount() == 0) {
                web.evaluateJavascript("(window.__srPageKey ? window.__srPageKey(" + dir + ") : false)", null);
            }
            return true; // 吞掉按下和抬起，避免同时触发音量调节或页面滚动
        }
        return super.dispatchKeyEvent(e);
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent e) {
        if (keyCode == KeyEvent.KEYCODE_BACK) {
            web.evaluateJavascript("(window.__androidBack ? window.__androidBack() : false)", v -> {
                if (!"true".equals(v)) finish();
            });
            return true;
        }
        return super.onKeyDown(keyCode, e);
    }

    @Override protected void onPause() { super.onPause(); web.onPause(); }
    @Override protected void onResume() { super.onResume(); web.onResume(); }

    /* 页面调用的原生功能：保存导出文件到 下载/PracticeRoom/ */
    class Bridge {
        @JavascriptInterface
        public String saveFile(String name, String base64) {
            try {
                File dir = new File(getExternalFilesDir(null), "导出");
                if (Build.VERSION.SDK_INT <= 29) {
                    File pub = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "PracticeRoom");
                    if (pub.exists() || pub.mkdirs()) dir = pub;
                }
                if (!dir.exists()) dir.mkdirs();
                File f = new File(dir, name.replaceAll("[\\\\/:*?\"<>|]", "_"));
                try (FileOutputStream o = new FileOutputStream(f)) { o.write(Base64.decode(base64, Base64.DEFAULT)); }
                final String p = f.getAbsolutePath();
                runOnUiThread(() -> Toast.makeText(MainActivity.this, "已保存：" + p, Toast.LENGTH_LONG).show());
                return p;
            } catch (Exception e) {
                return "";
            }
        }
        @JavascriptInterface
        public boolean isAndroid() { return true; }
        /* 页面告诉原生：当前是否在视奏练习页（决定翻页键 / 音量键是否用来换谱） */
        @JavascriptInterface
        public void setSightPage(boolean on) { onSightPage = on; }
        /* 下载网页文本（iReal 歌单导入）：后台线程下载，完成后回调 window.__prFetchDone(id, ok, text) */
        @JavascriptInterface
        public void fetchText(final String id, final String url) {
            new Thread(() -> {
                boolean ok = false; String res;
                try { res = download(url, 5); ok = true; }
                catch (Exception e) { res = String.valueOf(e.getMessage()); }
                final String js = "window.__prFetchDone && window.__prFetchDone(" + JSONObject.quote(id) + "," + ok + "," + JSONObject.quote(res) + ")";
                runOnUiThread(() -> web.evaluateJavascript(js, null));
            }).start();
        }
    }

    /* 只允许 http / https，最多 20 MB；手动跟随重定向（含 http ↔ https） */
    private static String download(String url, int hops) throws Exception {
        URL u = new URL(url);
        if (!"https".equals(u.getProtocol()) && !"http".equals(u.getProtocol())) throw new Exception("只支持 http / https 网址");
        HttpURLConnection c = (HttpURLConnection) u.openConnection();
        try {
            c.setConnectTimeout(30000); c.setReadTimeout(30000);
            c.setInstanceFollowRedirects(false);
            c.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android) PracticeRoom");
            int code = c.getResponseCode();
            if (code >= 300 && code < 400 && hops > 0) {
                String loc = c.getHeaderField("Location");
                if (loc != null) return download(new URL(u, loc).toString(), hops - 1);
            }
            if (code >= 400) throw new Exception("HTTP " + code);
            try (InputStream in = c.getInputStream(); ByteArrayOutputStream o = new ByteArrayOutputStream()) {
                byte[] buf = new byte[65536]; int n;
                while ((n = in.read(buf)) > 0) {
                    o.write(buf, 0, n);
                    if (o.size() > 20 * 1024 * 1024) throw new Exception("网页太大（超过 20 MB）");
                }
                return new String(o.toByteArray(), StandardCharsets.UTF_8);
            }
        } finally { c.disconnect(); }
    }
}
