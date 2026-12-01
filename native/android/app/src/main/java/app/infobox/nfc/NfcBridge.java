package app.infobox.nfc;

import android.app.Activity;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

/**
 * JavaScript interface exposed as window.NativeNfc.
 *
 * Wails' own bridge only covers a fixed feature set; NFC is not part of it, so
 * this small interface is the cleanest way to call Android APIs without
 * touching the generated Go/JNI transport.
 */
public class NfcBridge {
    private final NfcController controller;

    public NfcBridge(Activity activity, WebView webView) {
        this.controller = new NfcController(activity, webView);
    }

    @JavascriptInterface
    public boolean isAvailable() {
        return controller.isAvailable();
    }

    @JavascriptInterface
    public void startPresent(String payload) {
        controller.startPresent(payload);
    }

    @JavascriptInterface
    public void startRead() {
        controller.startRead();
    }

    @JavascriptInterface
    public void stop() {
        controller.stop();
    }

    @JavascriptInterface
    public String mode() {
        return controller.mode();
    }
}
