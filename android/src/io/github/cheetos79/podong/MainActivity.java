package io.github.cheetos79.podong;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.File;
import java.io.OutputStream;

/**
 * 포동포동 사이트를 앱 안에 띄운다. 화면과 기능은 모두 사이트에 있고,
 * 여기서는 사이트가 휴대폰에서 못 하는 세 가지만 돕는다: 사진 고르기(카메라 포함), 파일 저장, 뒤로 가기.
 */
public class MainActivity extends Activity {
    private static final String HOME = "https://cheetos79.github.io/podong/";
    private static final String HOST = "cheetos79.github.io";
    private static final String PATH = "/podong";
    private static final int PICK_PHOTO = 1;
    private static final int MAX_SAVE_CHARS = 28 * 1024 * 1024;
    private static final long OLD_SHOT_MS = 10 * 60 * 1000L;

    // 열려 있는 아래 창이 있으면 닫고 true 를 돌려준다.
    private static final String CLOSE_SHEET =
            "(function(){var d=document.getElementById('sheet');"
            + "if(d&&d.open){d.close();return true}return false})()";

    private WebView web;
    private ValueCallback<Uri[]> pending;
    private File shot;
    private boolean offline;
    private volatile boolean onSite;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        web = new WebView(this);
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setTextZoom(100);
        s.setSupportZoom(false);
        s.setAllowFileAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setUserAgentString(s.getUserAgentString() + " PodongApp/" + versionName());

        web.setBackgroundColor(getColor(R.color.canvas));
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.addJavascriptInterface(new Bridge(), "PodongApp");
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new Chrome());

        if (saved == null || web.restoreState(saved) == null) web.loadUrl(HOME);
    }

    private String versionName() {
        try {
            return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
        } catch (Exception e) {
            return "0";
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        if (web != null) web.saveState(out);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
    }

    @Override
    protected void onPause() {
        if (web != null) web.onPause();
        CookieManager.getInstance().flush();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        if (pending != null) {
            pending.onReceiveValue(null);
            pending = null;
        }
        if (web != null) {
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }

    // 뒤로 가기: 열린 창 닫기 → 앞 화면 → 앱 나가기 순서.
    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (web == null || offline) {
            super.onBackPressed();
            return;
        }
        web.evaluateJavascript(CLOSE_SHEET, new ValueCallback<String>() {
            @Override
            public void onReceiveValue(String closed) {
                if ("true".equals(closed)) return;
                if (web != null && web.canGoBack()) web.goBack();
                else leave();
            }
        });
    }

    @SuppressWarnings("deprecation")
    private void leave() {
        super.onBackPressed();
    }

    private static boolean isOurs(Uri u) {
        if (u == null || !"https".equals(u.getScheme()) || !HOST.equals(u.getHost())) return false;
        String p = u.getPath();
        return p != null && (p.equals(PATH) || p.startsWith(PATH + "/"));
    }

    private void openOutside(Uri u) {
        String scheme = u.getScheme();
        if (!"https".equals(scheme) && !"http".equals(scheme) && !"mailto".equals(scheme) && !"tel".equals(scheme)) return;
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, u));
        } catch (ActivityNotFoundException e) {
            // 열 수 있는 앱이 없으면 그대로 둔다.
        }
    }

    private void showOffline() {
        offline = true;
        String html = "<!DOCTYPE html><html lang=\"ko\"><head><meta charset=\"utf-8\">"
                + "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">"
                + "<style>"
                + "body{margin:0;min-height:100vh;display:grid;place-items:center;background:#F2F3F5;color:#22262B;"
                + "font-family:sans-serif;text-align:center}"
                + "main{padding:32px 24px}h1{font-size:20px;margin:0 0 8px}p{margin:0 0 24px;color:#6B727C;font-size:15px}"
                + "a{display:inline-block;padding:14px 28px;border-radius:16px;background:#22262B;color:#fff;"
                + "font-weight:700;text-decoration:none}"
                + "@media (prefers-color-scheme: dark){body{background:#000;color:#F1F2F4}p{color:#9BA1AA}"
                + "a{background:#F1F2F4;color:#17181A}}"
                + "</style></head><body><main>"
                + "<h1>" + getString(R.string.offline_title) + "</h1>"
                + "<p>" + getString(R.string.offline_body) + "</p>"
                + "<a href=\"" + HOME + "\">" + getString(R.string.offline_retry) + "</a>"
                + "</main></body></html>";
        web.loadDataWithBaseURL(null, html, "text/html", "UTF-8", null);
    }

    private class Client extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri u = request.getUrl();
            if (isOurs(u)) return false;
            openOutside(u);
            return true;
        }

        @Override
        public void onPageStarted(WebView view, String url, Bitmap favicon) {
            onSite = url != null && isOurs(Uri.parse(url));
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            if (offline && url != null && isOurs(Uri.parse(url))) {
                offline = false;
                view.clearHistory();
            }
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request.isForMainFrame()) showOffline();
        }

        // 화면을 그리던 프로세스가 죽어도 앱이 같이 꺼지지 않게 화면을 새로 만든다.
        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            if (web != null) {
                ViewGroup parent = (ViewGroup) web.getParent();
                if (parent != null) parent.removeView(web);
                web.destroy();
                web = null;
            }
            recreate();
            return true;
        }
    }

    private class Chrome extends WebChromeClient {
        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (pending != null) pending.onReceiveValue(null);
            pending = callback;

            Intent pick = new Intent(Intent.ACTION_GET_CONTENT);
            pick.addCategory(Intent.CATEGORY_OPENABLE);
            pick.setType("image/*");
            Intent chooser = Intent.createChooser(pick, getString(R.string.pick_photo));
            Intent camera = cameraIntent();
            if (camera != null) chooser.putExtra(Intent.EXTRA_INITIAL_INTENTS, new Intent[] { camera });
            try {
                startActivityForResult(chooser, PICK_PHOTO);
            } catch (ActivityNotFoundException e) {
                pending = null;
                callback.onReceiveValue(null);
            }
            return true;
        }
    }

    // 카메라가 찍은 사진을 앱의 임시 자리에 받는다. 사진첩에는 남지 않는다.
    private Intent cameraIntent() {
        shot = null;
        try {
            File dir = new File(getCacheDir(), ShotProvider.DIR);
            if (!dir.isDirectory() && !dir.mkdirs()) return null;
            File[] old = dir.listFiles();
            long now = System.currentTimeMillis();
            if (old != null) {
                for (File f : old) {
                    if (now - f.lastModified() > OLD_SHOT_MS) f.delete();
                }
            }
            File file = new File(dir, "shot-" + now + ".jpg");
            Uri uri = ShotProvider.uriFor(file);
            Intent camera = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
            camera.putExtra(MediaStore.EXTRA_OUTPUT, uri);
            camera.setClipData(ClipData.newRawUri("shot", uri));
            camera.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            shot = file;
            return camera;
        } catch (RuntimeException e) {
            return null;
        }
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        if (request != PICK_PHOTO) {
            super.onActivityResult(request, result, data);
            return;
        }
        ValueCallback<Uri[]> callback = pending;
        pending = null;
        if (callback == null) return;

        Uri[] files = null;
        if (result == RESULT_OK) {
            Uri picked = data != null ? data.getData() : null;
            if (picked == null && data != null && data.getClipData() != null && data.getClipData().getItemCount() > 0) {
                picked = data.getClipData().getItemAt(0).getUri();
            }
            if (picked != null) files = new Uri[] { picked };
            else if (shot != null && shot.length() > 0) files = new Uri[] { ShotProvider.uriFor(shot) };
        }
        callback.onReceiveValue(files);
    }

    /** 사이트가 부르는 기능. 사이트가 만든 파일(엑셀)을 휴대폰의 내려받기 폴더에 저장한다. */
    private class Bridge {
        @JavascriptInterface
        public boolean saveFile(String name, String mime, String base64) {
            if (!onSite || base64 == null || base64.length() > MAX_SAVE_CHARS) return false;
            if (Build.VERSION.SDK_INT < 29) return false;
            try {
                return Downloads.save(getContentResolver(), name, mime, Base64.decode(base64, Base64.DEFAULT));
            } catch (Exception e) {
                return false;
            }
        }
    }

    /** 안드로이드 10 이상에서만 쓰는 저장 방법이라 따로 떼어 둔다. */
    private static final class Downloads {
        static boolean save(ContentResolver resolver, String name, String mime, byte[] bytes) throws Exception {
            String safe = name == null ? "" : name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").trim();
            if (safe.isEmpty()) safe = "podong";

            ContentValues row = new ContentValues();
            row.put(MediaStore.MediaColumns.DISPLAY_NAME, safe);
            if (mime != null && !mime.isEmpty()) row.put(MediaStore.MediaColumns.MIME_TYPE, mime);
            row.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
            row.put(MediaStore.MediaColumns.IS_PENDING, 1);
            Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, row);
            if (uri == null) return false;
            try {
                OutputStream out = resolver.openOutputStream(uri);
                if (out == null) throw new java.io.IOException("no stream");
                try {
                    out.write(bytes);
                } finally {
                    out.close();
                }
                ContentValues done = new ContentValues();
                done.put(MediaStore.MediaColumns.IS_PENDING, 0);
                resolver.update(uri, done, null, null);
                return true;
            } catch (Exception e) {
                resolver.delete(uri, null, null);
                throw e;
            }
        }
    }
}
