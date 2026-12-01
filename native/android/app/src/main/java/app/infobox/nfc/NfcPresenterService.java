package app.infobox.nfc;

import android.content.Context;
import android.content.SharedPreferences;
import android.nfc.cardemulation.HostApduService;
import android.os.Bundle;
import android.util.Log;

import java.nio.charset.StandardCharsets;
import java.util.Arrays;

/**
 * Host card emulation endpoint for InfoBox.
 *
 * Protocol (proprietary AID F0494E464F424F58 = "INFOBOX"):
 *   SELECT 00 A4 04 00 08 F0 49 4E 46 4F 42 4F 58 00  -> 90 00
 *   LENGTH 00 CA 01 00 00                             -> 4-byte big endian length + 90 00
 *   READ   00 B0 <offset hi> <offset lo> <Le>         -> data + 90 00
 *
 * The payload is the signed card JSON produced by the Go side. It is small
 * (well under 1 KB), so a handful of 200-byte reads is enough.
 */
public class NfcPresenterService extends HostApduService {
    private static final String TAG = "InfoBoxNfc";
    private static final String PREFS = "infobox_nfc";
    private static final String KEY_PAYLOAD = "payload";

    public static final byte[] AID = new byte[]{
            (byte) 0xF0, 0x49, 0x4E, 0x46, 0x4F, 0x42, 0x4F, 0x58
    };

    private static final byte[] SW_OK = new byte[]{ (byte) 0x90, 0x00 };
    private static final byte[] SW_NOT_FOUND = new byte[]{ (byte) 0x6A, (byte) 0x82 };
    private static final byte[] SW_WRONG_PARAMS = new byte[]{ (byte) 0x6B, 0x00 };
    private static final byte[] SW_INS_NOT_SUPPORTED = new byte[]{ (byte) 0x6D, 0x00 };

    private static volatile byte[] sPayload;
    private static volatile boolean sActive;

    public static void setPayload(String payload, Context context) {
        sPayload = payload == null ? null : payload.getBytes(StandardCharsets.UTF_8);
        prefs(context).edit().putString(KEY_PAYLOAD, payload == null ? "" : payload).apply();
    }

    public static void setActive(boolean active, Context context) {
        // Deliberately not persisted: a process restart must not leave the
        // phone broadcasting an old card while the app is idle.
        sActive = active;
    }

    public static boolean isActive(Context context) {
        return sActive;
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private byte[] payload(Context context) {
        if (sPayload != null) return sPayload;
        String stored = prefs(context).getString(KEY_PAYLOAD, "");
        if (stored == null || stored.isEmpty()) return null;
        sPayload = stored.getBytes(StandardCharsets.UTF_8);
        return sPayload;
    }

    @Override
    public byte[] processCommandApdu(byte[] apdu, Bundle extras) {
        if (apdu == null || apdu.length < 4) return SW_WRONG_PARAMS;
        if (!isActive(this)) return SW_NOT_FOUND;

        int ins = apdu[1] & 0xFF;
        int p1 = apdu[2] & 0xFF;
        int p2 = apdu[3] & 0xFF;

        if (ins == 0xA4) { // SELECT
            if (apdu.length < 5) return SW_WRONG_PARAMS;
            int lc = apdu[4] & 0xFF;
            if (apdu.length < 5 + lc) return SW_WRONG_PARAMS;
            byte[] selected = Arrays.copyOfRange(apdu, 5, 5 + lc);
            return Arrays.equals(selected, AID) ? SW_OK : SW_NOT_FOUND;
        }

        byte[] card = payload(this);
        if (card == null || card.length == 0) return SW_NOT_FOUND;

        if (ins == 0xCA && p1 == 0x01 && p2 == 0x00) { // GET LENGTH
            int len = card.length;
            return concat(new byte[]{
                    (byte) ((len >>> 24) & 0xFF),
                    (byte) ((len >>> 16) & 0xFF),
                    (byte) ((len >>> 8) & 0xFF),
                    (byte) (len & 0xFF)
            }, SW_OK);
        }

        if (ins == 0xB0) { // READ BINARY
            int offset = (p1 << 8) | p2;
            if (offset < 0 || offset >= card.length) return SW_WRONG_PARAMS;
            int le = apdu.length > 4 ? (apdu[4] & 0xFF) : 0;
            if (le == 0) le = 256;
            int count = Math.min(le, card.length - offset);
            byte[] chunk = Arrays.copyOfRange(card, offset, offset + count);
            return concat(chunk, SW_OK);
        }

        return SW_INS_NOT_SUPPORTED;
    }

    @Override
    public void onDeactivated(int reason) {
        Log.d(TAG, "HCE deactivated: " + reason);
    }

    private static byte[] concat(byte[] a, byte[] b) {
        byte[] out = new byte[a.length + b.length];
        System.arraycopy(a, 0, out, 0, a.length);
        System.arraycopy(b, 0, out, a.length, b.length);
        return out;
    }
}
