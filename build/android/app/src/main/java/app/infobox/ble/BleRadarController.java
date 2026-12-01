package app.infobox.ble;

import android.Manifest;
import android.app.Activity;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattServer;
import android.bluetooth.BluetoothGattServerCallback;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.le.AdvertiseCallback;
import android.bluetooth.le.AdvertiseData;
import android.bluetooth.le.AdvertiseSettings;
import android.bluetooth.le.BluetoothLeAdvertiser;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanRecord;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.webkit.WebView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.zip.GZIPInputStream;
import java.util.zip.GZIPOutputStream;

/**
 * BLE proximity radar.
 *
 * Every phone advertises a small manufacturer-data record (ephemeral id, TX
 * power, short name) and scans for the same record. The card itself is served
 * over a GATT characteristic, so the exchange stays local and offline.
 *
 * RSSI is noisy: the UI should treat the distance as "约 X 米" and use rings,
 * not a precise position.
 */
public class BleRadarController {
    private static final String TAG = "InfoBoxBle";

    // 16-bit-derived UUID for the GATT service and a custom manufacturer id.
    private static final UUID SERVICE_UUID =
            UUID.fromString("0000F00D-0000-1000-8000-00805F9B34FB");
    private static final UUID CARD_CHAR_UUID =
            UUID.fromString("0000F00E-0000-1000-8000-00805F9B34FB");
    private static final int MANUFACTURER_ID = 0x1234;
    private static final int REQUEST_CODE = 8123;
    private static final int MAX_PEER_AGE_MS = 8000;

    private static BleRadarController instance;
    private static Runnable pendingPermissionAction;

    private final Activity activity;
    private final WebView webView;
    private final BluetoothAdapter adapter;
    private final Handler handler = new Handler(Looper.getMainLooper());

    private BluetoothLeAdvertiser advertiser;
    private BluetoothLeScanner scanner;
    private BluetoothGattServer gattServer;
    private final Map<String, Peer> peers = new HashMap<>();
    private final Map<String, BluetoothGatt> connections = new HashMap<>();

    private boolean running;
    private String selfId = "";
    private byte[] cardGzip;
    private String displayName = "";

    public BleRadarController(Activity activity, WebView webView) {
        this.activity = activity;
        this.webView = webView;
        BluetoothManager manager = (BluetoothManager) activity.getSystemService(Context.BLUETOOTH_SERVICE);
        this.adapter = manager == null ? null : manager.getAdapter();
        instance = this;
    }

    public boolean isAvailable() {
        return adapter != null
                && adapter.isEnabled()
                && adapter.isMultipleAdvertisementSupported();
    }

    public void start(String name, String cardJson) {
        runOnUi(() -> startInternal(name, cardJson));
    }

    private void startInternal(String name, String cardJson) {
        if (adapter == null) {
            fail("这台设备不支持蓝牙");
            return;
        }
        if (!adapter.isEnabled()) {
            fail("请先打开蓝牙");
            return;
        }
        if (!adapter.isMultipleAdvertisementSupported()) {
            fail("这台设备不支持 BLE 广播");
            return;
        }
        ensurePermissions(() -> doStart(name, cardJson));
    }

    private void fail(String message) {
        emitError(message);
        emitType("stopped");
    }

    public void stop() {
        runOnUi(this::stopInternal);
    }

    private void stopInternal() {
        running = false;
        stopScanning();
        stopAdvertising();
        closeGattServer();
        closeConnections();
        peers.clear();
        pendingPermissionAction = null;
        emitType("stopped");
        emitState("雷达已关闭");
    }

    public void connect(String id) {
        runOnUi(() -> connectInternal(id));
    }

    private void connectInternal(String id) {
        Peer peer = peers.get(id);
        if (peer == null || peer.device == null) {
            emitError("这个人已经离开附近");
            return;
        }
        if (connections.containsKey(id)) {
            closeGatt(id);
        }
        emitState("正在读取 " + (peer.name.isEmpty() ? "对方" : peer.name) + " 的名片…");
        BluetoothGatt gatt = peer.device.connectGatt(
                activity, false, new CardClient(peer.id), BluetoothDevice.TRANSPORT_LE);
        if (gatt == null) {
            emitError("无法连接对方，请靠近一点");
            return;
        }
        connections.put(id, gatt);
        handler.postDelayed(() -> {
            if (connections.containsKey(id)) {
                emitError("读取超时，请再试一次");
                closeGatt(id);
            }
        }, 10000);
    }

    private void runOnUi(Runnable action) {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            action.run();
        } else {
            handler.post(action);
        }
    }

    // ---------------------------------------------------------------------
    // permissions

    private void ensurePermissions(Runnable action) {
        List<String> missing = new ArrayList<>();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            // Use string literals: the Manifest.permission fields were added in
            // API 31 and resolving them on older devices can throw.
            addIfMissing(missing, "android.permission.BLUETOOTH_SCAN");
            addIfMissing(missing, "android.permission.BLUETOOTH_ADVERTISE");
            addIfMissing(missing, "android.permission.BLUETOOTH_CONNECT");
        } else {
            addIfMissing(missing, Manifest.permission.ACCESS_FINE_LOCATION);
        }
        if (missing.isEmpty()) {
            action.run();
            return;
        }
        pendingPermissionAction = action;
        activity.requestPermissions(missing.toArray(new String[0]), REQUEST_CODE);
    }

    private void addIfMissing(List<String> list, String permission) {
        if (activity.checkSelfPermission(permission) != PackageManager.PERMISSION_GRANTED) {
            list.add(permission);
        }
    }

    public static void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        if (requestCode != REQUEST_CODE) return;
        boolean allGranted = grantResults.length > 0;
        for (int result : grantResults) {
            if (result != PackageManager.PERMISSION_GRANTED) {
                allGranted = false;
                break;
            }
        }
        if (!allGranted) {
            if (instance != null) instance.fail("需要蓝牙权限才能使用雷达");
            pendingPermissionAction = null;
            return;
        }
        Runnable action = pendingPermissionAction;
        pendingPermissionAction = null;
        if (action != null) action.run();
    }

    // ---------------------------------------------------------------------
    // start / stop

    private void doStart(String name, String cardJson) {
        stopScanning();
        stopAdvertising();
        closeGattServer();
        closeConnections();
        peers.clear();

        displayName = shortName(name);
        cardGzip = gzip(cardJson.getBytes(StandardCharsets.UTF_8));
        selfId = randomHex(6);
        if (selfId.isEmpty()) {
            emitType("stopped");
            return;
        }

        if (!startGattServer()) {
            emitType("stopped");
            return;
        }
        if (!startAdvertising()) {
            closeGattServer();
            emitType("stopped");
            return;
        }
        if (!startScanning()) {
            stopAdvertising();
            closeGattServer();
            emitType("stopped");
            return;
        }
        running = true;
        emitType("started");
        emitState("雷达已开启，附近的人会出现");
        handler.post(emitPeersRunnable);
    }

    private String shortName(String name) {
        String value = name == null ? "" : name.trim();
        while (!value.isEmpty() && value.getBytes(StandardCharsets.UTF_8).length > 8) {
            value = value.substring(0, value.length() - 1);
        }
        return value;
    }

    private byte[] advertisePayload() {
        byte[] name = displayName.getBytes(StandardCharsets.UTF_8);
        int nameLen = Math.min(name.length, 8);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] id = hexToBytes(selfId);
        out.write(id, 0, Math.min(6, id.length));
        out.write((byte) -59); // calibrated TX power at 1 m
        out.write((byte) nameLen);
        out.write(name, 0, nameLen);
        return out.toByteArray();
    }

    private boolean startAdvertising() {
        advertiser = adapter.getBluetoothLeAdvertiser();
        if (advertiser == null) {
            emitError("这台设备不支持 BLE 广播");
            return false;
        }
        AdvertiseSettings settings = new AdvertiseSettings.Builder()
                .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_LOW_LATENCY)
                .setTxPowerLevel(AdvertiseSettings.ADVERTISE_TX_POWER_HIGH)
                .setConnectable(true)
                .setTimeout(0)
                .build();
        AdvertiseData data = new AdvertiseData.Builder()
                .addManufacturerData(MANUFACTURER_ID, advertisePayload())
                .setIncludeDeviceName(false)
                .setIncludeTxPowerLevel(false)
                .build();
        try {
            advertiser.startAdvertising(settings, data, advertiseCallback);
            return true;
        } catch (Exception e) {
            Log.e(TAG, "startAdvertising failed", e);
            emitError("启动广播失败: " + e.getMessage());
            return false;
        }
    }

    private void stopAdvertising() {
        if (advertiser != null) {
            try {
                advertiser.stopAdvertising(advertiseCallback);
            } catch (Exception ignored) {
            }
            advertiser = null;
        }
    }

    private final AdvertiseCallback advertiseCallback = new AdvertiseCallback() {
        @Override
        public void onStartSuccess(AdvertiseSettings settingsInEffect) {
            Log.d(TAG, "advertising started");
        }

        @Override
        public void onStartFailure(int errorCode) {
            Log.e(TAG, "advertising failed: " + errorCode);
            emitError("广播失败（错误 " + errorCode + "）");
            stop();
        }
    };

    private boolean startScanning() {
        scanner = adapter.getBluetoothLeScanner();
        if (scanner == null) {
            emitError("这台设备不支持 BLE 扫描");
            return false;
        }
        ScanSettings settings = new ScanSettings.Builder()
                .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY)
                .setReportDelay(0)
                .build();
        try {
            scanner.startScan(null, settings, scanCallback);
            return true;
        } catch (Exception e) {
            Log.e(TAG, "startScan failed", e);
            emitError("启动扫描失败: " + e.getMessage());
            return false;
        }
    }

    private void stopScanning() {
        if (scanner != null) {
            try {
                scanner.stopScan(scanCallback);
            } catch (Exception ignored) {
            }
            scanner = null;
        }
    }

    // ---------------------------------------------------------------------
    // scanning

    private final ScanCallback scanCallback = new ScanCallback() {
        @Override
        public void onScanResult(int callbackType, ScanResult result) {
            handleScanResult(result);
        }

        @Override
        public void onBatchScanResults(List<ScanResult> results) {
            for (ScanResult result : results) handleScanResult(result);
        }

        @Override
        public void onScanFailed(int errorCode) {
            Log.e(TAG, "scan failed: " + errorCode);
            emitError("扫描失败（错误 " + errorCode + "）");
        }
    };

    private void handleScanResult(ScanResult result) {
        if (!running || result == null) return;
        ScanRecord record = result.getScanRecord();
        if (record == null) return;
        byte[] data = record.getManufacturerSpecificData(MANUFACTURER_ID);
        if (data == null || data.length < 8) return;

        String id = bytesToHex(data, 0, 6);
        if (id.equals(selfId)) return;

        int tx = data[6];
        int nameLen = data[7] & 0xFF;
        int available = Math.max(0, data.length - 8);
        String name = new String(data, 8, Math.min(nameLen, available), StandardCharsets.UTF_8);

        int rssi = result.getRssi();
        double distance = Math.pow(10.0, (tx - rssi) / 20.0);
        if (distance < 0.3) distance = 0.3;
        if (distance > 30) distance = 30;

        Peer peer = peers.get(id);
        if (peer == null) {
            peer = new Peer();
            peer.id = id;
            peer.distance = distance;
            peers.put(id, peer);
        }
        peer.name = name;
        peer.device = result.getDevice();
        peer.rssi = rssi;
        peer.distance = peer.distance <= 0 ? distance : peer.distance * 0.65 + distance * 0.35;
        peer.lastSeen = System.currentTimeMillis();
    }

    private final Runnable emitPeersRunnable = new Runnable() {
        @Override
        public void run() {
            if (!running) return;
            long now = System.currentTimeMillis();
            JSONArray list = new JSONArray();
            Iterator<Map.Entry<String, Peer>> it = peers.entrySet().iterator();
            while (it.hasNext()) {
                Map.Entry<String, Peer> entry = it.next();
                Peer peer = entry.getValue();
                if (now - peer.lastSeen > MAX_PEER_AGE_MS) {
                    it.remove();
                    continue;
                }
                try {
                    JSONObject obj = new JSONObject();
                    obj.put("id", peer.id);
                    obj.put("name", peer.name.isEmpty() ? "附近的人" : peer.name);
                    obj.put("distance", Math.round(peer.distance * 10.0) / 10.0);
                    obj.put("rssi", peer.rssi);
                    list.put(obj);
                } catch (Exception ignored) {
                }
            }
            try {
                JSONObject event = new JSONObject();
                event.put("type", "peers");
                event.put("data", list);
                emit(event);
            } catch (Exception ignored) {
            }
            handler.postDelayed(this, 1000);
        }
    };

    // ---------------------------------------------------------------------
    // GATT server: serve the compressed card

    private boolean startGattServer() {
        gattServer = ((BluetoothManager) activity.getSystemService(Context.BLUETOOTH_SERVICE))
                .openGattServer(activity, serverCallback);
        if (gattServer == null) {
            emitError("无法开启名片服务");
            return false;
        }
        BluetoothGattService service = new BluetoothGattService(
                SERVICE_UUID, BluetoothGattService.SERVICE_TYPE_PRIMARY);
        BluetoothGattCharacteristic characteristic = new BluetoothGattCharacteristic(
                CARD_CHAR_UUID,
                BluetoothGattCharacteristic.PROPERTY_READ,
                BluetoothGattCharacteristic.PERMISSION_READ);
        service.addCharacteristic(characteristic);
        if (!gattServer.addService(service)) {
            emitError("无法注册名片服务");
            return false;
        }
        return true;
    }

    private void closeGattServer() {
        if (gattServer != null) {
            try {
                gattServer.close();
            } catch (Exception ignored) {
            }
            gattServer = null;
        }
    }

    private final BluetoothGattServerCallback serverCallback = new BluetoothGattServerCallback() {
        @Override
        public void onCharacteristicReadRequest(BluetoothDevice device, int requestId, int offset,
                                                BluetoothGattCharacteristic characteristic) {
            if (gattServer == null) return;
            if (!CARD_CHAR_UUID.equals(characteristic.getUuid()) || cardGzip == null) {
                gattServer.sendResponse(device, requestId, BluetoothGatt.GATT_FAILURE, offset, null);
                return;
            }
            if (offset >= cardGzip.length) {
                gattServer.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, offset, new byte[0]);
                return;
            }
            int end = Math.min(offset + 20, cardGzip.length);
            byte[] chunk = Arrays.copyOfRange(cardGzip, offset, end);
            gattServer.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, offset, chunk);
        }

        @Override
        public void onDescriptorReadRequest(BluetoothDevice device, int requestId, int offset,
                                            android.bluetooth.BluetoothGattDescriptor descriptor) {
            if (gattServer != null) {
                gattServer.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, offset, new byte[0]);
            }
        }
    };

    // ---------------------------------------------------------------------
    // GATT client: read the other phone's card

    private final class CardClient extends BluetoothGattCallback {
        private final String peerId;
        private boolean finished;

        CardClient(String peerId) {
            this.peerId = peerId;
        }

        @Override
        public void onConnectionStateChange(BluetoothGatt gatt, int status, int newState) {
            if (newState == BluetoothProfile.STATE_CONNECTED) {
                if (!gatt.requestMtu(517)) {
                    gatt.discoverServices();
                }
            } else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                closeGatt(peerId);
            }
        }

        @Override
        public void onMtuChanged(BluetoothGatt gatt, int mtu, int status) {
            gatt.discoverServices();
        }

        @Override
        public void onServicesDiscovered(BluetoothGatt gatt, int status) {
            if (status != BluetoothGatt.GATT_SUCCESS) {
                fail(gatt, "无法读取对方服务");
                return;
            }
            BluetoothGattService service = gatt.getService(SERVICE_UUID);
            if (service == null) {
                fail(gatt, "对方不是 InfoBox 雷达");
                return;
            }
            BluetoothGattCharacteristic characteristic = service.getCharacteristic(CARD_CHAR_UUID);
            if (characteristic == null || !gatt.readCharacteristic(characteristic)) {
                fail(gatt, "读取名片失败");
            }
        }

        @Override
        public void onCharacteristicRead(BluetoothGatt gatt, BluetoothGattCharacteristic characteristic, int status) {
            handleRead(gatt, characteristic.getValue(), status);
        }

        @Override
        public void onCharacteristicRead(BluetoothGatt gatt, BluetoothGattCharacteristic characteristic,
                                         byte[] value, int status) {
            handleRead(gatt, value, status);
        }

        private synchronized void handleRead(BluetoothGatt gatt, byte[] value, int status) {
            if (finished) return;
            if (status != BluetoothGatt.GATT_SUCCESS || value == null || value.length == 0) {
                fail(gatt, "没有读到名片");
                return;
            }
            finished = true;
            try {
                String card = new String(gunzip(value), StandardCharsets.UTF_8);
                JSONObject event = new JSONObject();
                event.put("type", "card");
                event.put("data", card);
                event.put("peerId", peerId);
                emit(event);
                emitState("已收到对方名片");
                closeGatt(peerId);
            } catch (Exception e) {
                fail(gatt, "名片解析失败");
            }
        }

        private void fail(BluetoothGatt gatt, String message) {
            if (finished) return;
            finished = true;
            emitError(message);
            closeGatt(peerId);
        }
    }

    private void closeGatt(String id) {
        BluetoothGatt gatt = connections.remove(id);
        if (gatt != null) {
            try {
                gatt.disconnect();
                gatt.close();
            } catch (Exception ignored) {
            }
        }
    }

    private void closeConnections() {
        for (String id : new ArrayList<>(connections.keySet())) {
            closeGatt(id);
        }
    }

    // ---------------------------------------------------------------------
    // helpers

    private static byte[] gzip(byte[] input) {
        try {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            GZIPOutputStream gz = new GZIPOutputStream(out);
            gz.write(input);
            gz.close();
            return out.toByteArray();
        } catch (Exception e) {
            return input;
        }
    }

    private static byte[] gunzip(byte[] input) {
        try {
            GZIPInputStream gz = new GZIPInputStream(new ByteArrayInputStream(input));
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[1024];
            int read;
            while ((read = gz.read(buffer)) > 0) out.write(buffer, 0, read);
            gz.close();
            return out.toByteArray();
        } catch (Exception e) {
            return input;
        }
    }

    private static String randomHex(int bytes) {
        byte[] data = new byte[bytes];
        new SecureRandom().nextBytes(data);
        return bytesToHex(data, 0, data.length);
    }

    private static String bytesToHex(byte[] data, int offset, int length) {
        StringBuilder sb = new StringBuilder(length * 2);
        for (int i = offset; i < offset + length && i < data.length; i++) {
            sb.append(String.format("%02x", data[i] & 0xFF));
        }
        return sb.toString();
    }

    private static byte[] hexToBytes(String hex) {
        int len = hex.length() / 2;
        byte[] out = new byte[len];
        for (int i = 0; i < len; i++) {
            out[i] = (byte) Integer.parseInt(hex.substring(i * 2, i * 2 + 2), 16);
        }
        return out;
    }

    private void emitType(String type) {
        try {
            JSONObject event = new JSONObject();
            event.put("type", type);
            emit(event);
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
        final String js = "window.__infoboxBle&&window.__infoboxBle(" + event.toString() + ")";
        webView.post(() -> webView.evaluateJavascript(js, null));
    }

    private static final class Peer {
        String id;
        String name = "";
        BluetoothDevice device;
        double distance;
        int rssi;
        long lastSeen;
    }
}
