package app.infobox.nfc;

import android.app.Activity;
import android.nfc.NdefMessage;
import android.nfc.NdefRecord;
import android.nfc.NfcAdapter;
import android.nfc.Tag;
import android.nfc.tech.IsoDep;
import android.nfc.tech.Ndef;
import android.os.Bundle;
import android.os.Vibrator;
import android.util.Log;
import android.webkit.WebView;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;

/**
 * Owns the two NFC roles:
 *
 *  - present: enable the HCE service so another InfoBox phone can read us
 *  - read:    enable reader mode and pull the card from another phone
 *
 * Android disables card emulation while reader mode is active, so the two
 * roles are mutually exclusive. The UI makes the user pick one.
 */
public class NfcController {
    private static final String TAG = "InfoBoxNfc";
    private static final int READER_FLAGS =
            NfcAdapter.FLAG_READER_NFC_A | NfcAdapter.FLAG_READER_SKIP_NDEF_CHECK;

    private final Activity activity;
    private final WebView webView;
    private final NfcAdapter adapter;
    private volatile boolean reading;
    private volatile String mode = "idle";

    public NfcController(Activity activity, WebView webView) {
        this.activity = activity;
        this.webView = webView;
        this.adapter = NfcAdapter.getDefaultAdapter(activity);
        // Clear any state left by a previous process.
        NfcPresenterService.setActive(false, activity);
    }

    public boolean isAvailable() {
        return adapter != null && adapter.isEnabled();
    }

    public String mode() {
        return mode;
    }

    public void startPresent(String payload) {
        if (adapter == null) {
            emitError("这台手机没有 NFC");
            return;
        }
        if (!adapter.isEnabled()) {
            emitError("系统 NFC 未开启");
            return;
        }
        stopReaderOnly();
        NfcPresenterService.setPayload(payload, activity);
        NfcPresenterService.setActive(true, activity);
        mode = "present";
        emitState("正在广播你的名片，把另一台手机贴上来…");
    }

    public void startRead() {
        if (adapter == null) {
            emitError("这台手机没有 NFC");
            return;
        }
        if (!adapter.isEnabled()) {
            emitError("系统 NFC 未开启");
            return;
        }
        stopReaderOnly();
        NfcPresenterService.setActive(false, activity);
        reading = true;
        mode = "read";
        final Bundle extras = new Bundle();
        extras.putInt(NfcAdapter.EXTRA_READER_PRESENCE_CHECK_DELAY, 250);
        activity.runOnUiThread(() -> {
            try {
                adapter.enableReaderMode(activity, this::onTag, READER_FLAGS, extras);
            } catch (Exception e) {
                Log.e(TAG, "enableReaderMode failed", e);
                emitError("无法启动读卡: " + e.getMessage());
            }
        });
        emitState("正在读取，请贴近对方手机…");
    }

    public void stop() {
        stopReaderOnly();
        NfcPresenterService.setActive(false, activity);
        mode = "idle";
        emitState("已停止");
    }

    private void stopReaderOnly() {
        if (!reading) return;
        reading = false;
        activity.runOnUiThread(() -> {
            try {
                if (adapter != null) adapter.disableReaderMode(activity);
            } catch (Exception e) {
                Log.w(TAG, "disableReaderMode failed", e);
            }
        });
    }

    private void onTag(Tag tag) {
        new Thread(() -> {
            try {
                byte[] data = readCustom(tag);
                if (data == null) data = readNdef(tag);
                if (data == null) {
                    emitError("没有读到 InfoBox 名片，靠近一点再试");
                    return;
                }
                String card = new String(data, StandardCharsets.UTF_8).trim();
                if (card.isEmpty()) {
                    emitError("名片是空的");
                    return;
                }
                vibrate();
                JSONObject event = new JSONObject();
                event.put("type", "card");
                event.put("data", card);
                emit(event);
            } catch (Exception e) {
                Log.e(TAG, "read failed", e);
                emitError("读取失败: " + e.getMessage());
            }
        }, "infobox-nfc-read").start();
    }

    /** Reads our custom ISO-DEP APDU protocol. */
    private byte[] readCustom(Tag tag) {
        IsoDep iso = IsoDep.get(tag);
        if (iso == null) return null;
        try {
            iso.connect();
            iso.setTimeout(4000);

            byte[] select = new byte[5 + NfcPresenterService.AID.length + 1];
            select[0] = 0x00;
            select[1] = (byte) 0xA4;
            select[2] = 0x04;
            select[3] = 0x00;
            select[4] = (byte) NfcPresenterService.AID.length;
            System.arraycopy(NfcPresenterService.AID, 0, select, 5, NfcPresenterService.AID.length);
            select[select.length - 1] = 0x00;

            if (!ok(iso.transceive(select))) return null;

            byte[] lenResp = iso.transceive(new byte[]{0x00, (byte) 0xCA, 0x01, 0x00, 0x00});
            if (lenResp == null || lenResp.length < 6 || !ok(lenResp)) return null;
            int len = ((lenResp[0] & 0xFF) << 24)
                    | ((lenResp[1] & 0xFF) << 16)
                    | ((lenResp[2] & 0xFF) << 8)
                    | (lenResp[3] & 0xFF);
            if (len <= 0 || len > 64 * 1024) return null;

            ByteArrayOutputStream out = new ByteArrayOutputStream(len);
            int offset = 0;
            while (offset < len) {
                int chunk = Math.min(200, len - offset);
                byte[] cmd = new byte[]{
                        0x00, (byte) 0xB0,
                        (byte) ((offset >>> 8) & 0xFF),
                        (byte) (offset & 0xFF),
                        (byte) chunk
                };
                byte[] resp = iso.transceive(cmd);
                if (resp == null || resp.length < 2 || !ok(resp)) return null;
                int n = resp.length - 2;
                if (n <= 0) return null;
                out.write(resp, 0, n);
                offset += n;
            }
            return out.toByteArray();
        } catch (Exception e) {
            Log.d(TAG, "custom APDU read failed: " + e.getMessage());
            return null;
        } finally {
            try {
                iso.close();
            } catch (Exception ignored) {
            }
        }
    }

    /** Falls back to a normal NDEF tag (sticker/card or a third-party writer). */
    private byte[] readNdef(Tag tag) {
        Ndef ndef = Ndef.get(tag);
        if (ndef == null) return null;
        try {
            ndef.connect();
            NdefMessage message = ndef.getNdefMessage();
            if (message == null) return null;
            for (NdefRecord record : message.getRecords()) {
                byte[] payload = record.getPayload();
                if (payload == null || payload.length == 0) continue;
                if (record.getTnf() == NdefRecord.TNF_WELL_KNOWN
                        && Arrays.equals(record.getType(), NdefRecord.RTD_URI)) {
                    String[] prefixes = {
                            "", "http://www.", "https://www.", "http://", "https://",
                            "tel:", "mailto:", "ftp://anonymous:anonymous@", "ftp://ftp.",
                            "ftps://", "sftp://", "smb://", "nfs://", "ftp://", "dav://",
                            "news:", "telnet://", "imap:", "rtsp://", "urn:", "pop:",
                            "sip:", "sips:", "tftp:", "btspp://", "btl2cap://", "btgoep://",
                            "tcpobex://", "irdaobex://", "file://", "urn:epc:id:",
                            "urn:epc:tag:", "urn:epc:pat:", "urn:epc:raw:", "urn:epc:",
                            "urn:nfc:"
                    };
                    int code = payload[0] & 0xFF;
                    String prefix = code < prefixes.length ? prefixes[code] : "";
                    String uri = prefix + new String(payload, 1, payload.length - 1, StandardCharsets.UTF_8);
                    return uri.getBytes(StandardCharsets.UTF_8);
                }
                if (record.getTnf() == NdefRecord.TNF_WELL_KNOWN
                        && Arrays.equals(record.getType(), NdefRecord.RTD_TEXT)) {
                    int status = payload[0] & 0xFF;
                    int langLen = status & 0x3F;
                    int start = 1 + langLen;
                    if (start < payload.length) {
                        return new String(payload, start, payload.length - start, StandardCharsets.UTF_8)
                                .getBytes(StandardCharsets.UTF_8);
                    }
                }
            }
            return null;
        } catch (Exception e) {
            Log.d(TAG, "NDEF read failed: " + e.getMessage());
            return null;
        } finally {
            try {
                ndef.close();
            } catch (Exception ignored) {
            }
        }
    }

    private static boolean ok(byte[] response) {
        return response != null
                && response.length >= 2
                && response[response.length - 2] == (byte) 0x90
                && response[response.length - 1] == 0x00;
    }

    private void vibrate() {
        try {
            Vibrator v = (Vibrator) activity.getSystemService(Activity.VIBRATOR_SERVICE);
            if (v != null) v.vibrate(70);
        } catch (Exception ignored) {
        }
    }

    private void emitState(String message) {
        try {
            JSONObject event = new JSONObject();
            event.put("type", "state");
            event.put("message", message);
            emit(event);
        } catch (Exception ignored) {
        }
    }

    private void emitError(String message) {
        try {
            JSONObject event = new JSONObject();
            event.put("type", "error");
            event.put("message", message);
            emit(event);
        } catch (Exception ignored) {
        }
    }

    private void emit(JSONObject event) {
        if (webView == null) return;
        final String js = "window.__infoboxNfc&&window.__infoboxNfc(" + event.toString() + ")";
        webView.post(() -> webView.evaluateJavascript(js, null));
    }
}
