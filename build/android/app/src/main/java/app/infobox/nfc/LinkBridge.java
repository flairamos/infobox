package app.infobox.nfc;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.webkit.JavascriptInterface;

import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;

/**
 * Opens a custom scheme and tells the frontend whether a handler existed.
 *
 * Wails' Android.OpenURL silently swallows ActivityNotFoundException, which
 * makes "app not installed" impossible to detect. This bridge returns a real
 * boolean so the UI can fall back to the web profile.
 */
public class LinkBridge {
    private static final Set<String> ALLOWED = new HashSet<>(Arrays.asList(
            "http", "https",
            "weixin",
            "sinaweibo", "weibo",
            "snssdk1128", "snssdk2329", "snssdk1112",
            "kwai", "kwai-pro",
            "twitter",
            "xhsdiscover",
            "bilibili", "bili",
            "mqq"
    ));

    private final Activity activity;

    public LinkBridge(Activity activity) {
        this.activity = activity;
    }

    @JavascriptInterface
    public boolean openExternal(String url) {
        if (url == null || url.isEmpty()) return false;
        Uri uri = Uri.parse(url);
        String scheme = uri.getScheme();
        if (scheme == null || !ALLOWED.contains(scheme.toLowerCase())) return false;

        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, uri);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            activity.startActivity(intent);
            return true;
        } catch (ActivityNotFoundException notInstalled) {
            return false;
        } catch (Exception e) {
            return false;
        }
    }
}
