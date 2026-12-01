package app.infobox.ble;

import android.app.Activity;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

/**
 * JavaScript interface exposed as window.NativeBle.
 */
public class BleRadarBridge {
    private final BleRadarController controller;

    public BleRadarBridge(Activity activity, WebView webView) {
        this.controller = new BleRadarController(activity, webView);
    }

    @JavascriptInterface
    public boolean isAvailable() {
        return controller.isAvailable();
    }

    @JavascriptInterface
    public void start(String name, String cardJson) {
        controller.start(name, cardJson);
    }

    @JavascriptInterface
    public void stop() {
        controller.stop();
    }

    @JavascriptInterface
    public void connect(String id) {
        controller.connect(id);
    }
}
