package com.niyanta.buyer;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.webkit.CookieManager;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

public final class MainActivity extends Activity {
    private final Uri shop = Uri.parse(BuildConfig.SHOP_URL);
    private FrameLayout frame;
    private WebView web;
    private LinearLayout message;

    @Override
    public void onCreate(Bundle savedState) {
        super.onCreate(savedState);
        frame = new FrameLayout(this);
        frame.setBackgroundColor(Color.rgb(235, 229, 216));
        frame.setOnApplyWindowInsetsListener((view, insets) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                var safe = insets.getInsets(WindowInsets.Type.systemBars() |
                        WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(safe.left, safe.top, safe.right, safe.bottom);
            } else {
                view.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                        insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            }
            return insets;
        });
        setContentView(frame);

        if (BuildConfig.SHOP_URL.isEmpty()) {
            showMessage("This build needs the Niyanta HTTPS address.", false);
            return;
        }
        web = new WebView(this);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setUserAgentString(settings.getUserAgentString() + " NiyantaBuyer/1");
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        web.setWebViewClient(new ShopClient());
        frame.addView(web, new FrameLayout.LayoutParams(-1, -1));
        if (savedState == null || web.restoreState(savedState) == null) web.loadUrl(shop.toString());
    }

    private static int port(Uri url) {
        return url.getPort() != -1 ? url.getPort() : "https".equals(url.getScheme()) ? 443 : 80;
    }

    private boolean sameOrigin(Uri url) {
        return shop.getScheme().equals(url.getScheme())
                && shop.getHost().equalsIgnoreCase(url.getHost()) && port(shop) == port(url);
    }

    private final class ShopClient extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            if (!request.isForMainFrame()) return false;
            Uri url = request.getUrl();
            if (sameOrigin(url)) return false;
            String scheme = url.getScheme();
            if (request.hasGesture() && ("https".equals(scheme) || "tel".equals(scheme))) {
                try {
                    startActivity(new Intent("tel".equals(scheme) ? Intent.ACTION_DIAL : Intent.ACTION_VIEW, url));
                } catch (ActivityNotFoundException error) {
                    Toast.makeText(MainActivity.this, "No app can open this link.", Toast.LENGTH_SHORT).show();
                }
            }
            return true;
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request.isForMainFrame()) showMessage("Could not connect to Niyanta.", true);
        }

        @Override
        public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
            if (request.isForMainFrame()) showMessage("Niyanta could not load. Try again.", true);
        }
    }

    private void showMessage(String text, boolean retry) {
        if (message != null) frame.removeView(message);
        message = new LinearLayout(this);
        message.setOrientation(LinearLayout.VERTICAL);
        message.setGravity(Gravity.CENTER);
        message.setBackgroundColor(Color.rgb(235, 229, 216));
        TextView label = new TextView(this);
        label.setText(text);
        label.setTextSize(18);
        label.setGravity(Gravity.CENTER);
        message.addView(label);
        if (retry) {
            Button button = new Button(this);
            button.setText("Try again");
            button.setOnClickListener(view -> {
                frame.removeView(message);
                message = null;
                web.loadUrl(shop.toString());
            });
            message.addView(button);
        }
        frame.addView(message, new FrameLayout.LayoutParams(-1, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        if (web != null) web.saveState(state);
    }

    @Override
    public void onBackPressed() {
        if (message == null && web != null && web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }
}
