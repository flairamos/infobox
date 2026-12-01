# Android 原生补丁说明

`build/android` 是 Wails 生成的 Gradle 工程。`wails3 update build-assets` 会用
模板覆盖它，所以 NFC / BLE 相关改动在 `native/android/` 留了一份源文件。

## 重新打补丁的步骤

### 1. 复制 Java 与资源

```powershell
# Windows PowerShell
Copy-Item -Recurse -Force native\android\app\src\main\java\app build\android\app\src\main\java\
Copy-Item -Force native\android\app\src\main\res\xml\apduservice.xml build\android\app\src\main\res\xml\
```

```bash
# WSL / Linux
cp -r native/android/app/src/main/java/app build/android/app/src/main/java/
cp native/android/app/src/main/res/xml/apduservice.xml build/android/app/src/main/res/xml/
```

### 2. `build/android/app/build.gradle`

```gradle
defaultConfig {
    applicationId = "app.infobox"
    minSdk = 23
    targetSdk = 36
    versionCode = 1
    versionName = "0.1.0"
}
```

`namespace` 保持 `com.wails.app` 不要动，否则 `MainActivity` 里的
`BuildConfig` 引用会断。

`compileOptions` 里加 UTF-8，避免中文 Windows 用 GBK 编译 Java 时报
“编码 GBK 的不可映射字符”：

```gradle
compileOptions {
    encoding = "UTF-8"
    sourceCompatibility = JavaVersion.VERSION_11
    targetCompatibility = JavaVersion.VERSION_11
}
```

### 3. `AndroidManifest.xml`

权限与 feature：

```xml
<uses-permission android:name="android.permission.NFC" />
<uses-feature android:name="android.hardware.nfc" android:required="false" />

<!-- BLE 雷达：Android 12+ 用拆分权限；11 及以下扫描需要定位 -->
<uses-permission android:name="android.permission.BLUETOOTH" android:maxSdkVersion="30" />
<uses-permission android:name="android.permission.BLUETOOTH_ADMIN" android:maxSdkVersion="30" />
<uses-permission
    android:name="android.permission.BLUETOOTH_SCAN"
    android:usesPermissionFlags="neverForLocation" />
<uses-permission android:name="android.permission.BLUETOOTH_ADVERTISE" />
<uses-permission android:name="android.permission.BLUETOOTH_CONNECT" />
<uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" android:maxSdkVersion="30" />
<uses-feature android:name="android.hardware.bluetooth_le" android:required="false" />
```

`<queries>` 里追加（每个 scheme 一个 intent）：

```xml
<intent><action android:name="android.intent.action.VIEW" /><data android:scheme="weixin" /></intent>
<intent><action android:name="android.intent.action.VIEW" /><data android:scheme="sinaweibo" /></intent>
<intent><action android:name="android.intent.action.VIEW" /><data android:scheme="snssdk1128" /></intent>
<intent><action android:name="android.intent.action.VIEW" /><data android:scheme="kwai" /></intent>
<intent><action android:name="android.intent.action.VIEW" /><data android:scheme="twitter" /></intent>
<intent><action android:name="android.intent.action.VIEW" /><data android:scheme="xhsdiscover" /></intent>
<intent><action android:name="android.intent.action.VIEW" /><data android:scheme="bilibili" /></intent>
```

`<application>` 内追加：

```xml
<service
    android:name="app.infobox.nfc.NfcPresenterService"
    android:exported="true"
    android:permission="android.permission.BIND_NFC_SERVICE">
    <intent-filter>
        <action android:name="android.nfc.cardemulation.action.HOST_APDU_SERVICE" />
    </intent-filter>
    <meta-data
        android:name="android.nfc.cardemulation.host_apdu_service"
        android:resource="@xml/apduservice" />
</service>
```

### 4. `MainActivity.java`

字段（在 `private WailsBridge bridge;` 后面）：

```java
private app.infobox.nfc.NfcBridge nfcBridge;
private app.infobox.ble.BleRadarBridge bleBridge;
```

`setupWebView()` 里，`addJavascriptInterface(new WailsJSBridge(...), "wails");`
之后：

```java
nfcBridge = new app.infobox.nfc.NfcBridge(this, webView);
webView.addJavascriptInterface(nfcBridge, "NativeNfc");
webView.addJavascriptInterface(new app.infobox.nfc.LinkBridge(this), "NativeLinks");
bleBridge = new app.infobox.ble.BleRadarBridge(this, webView);
webView.addJavascriptInterface(bleBridge, "NativeBle");
```

`onPause()` 里、`bridge.onPause()` 之前：

```java
if (nfcBridge != null) {
    nfcBridge.stop();
}
```

`onStop()` 里停 BLE（不要放在 `onPause`，否则权限弹窗会让待授权的启动被取消）：

```java
if (bleBridge != null) {
    bleBridge.stop();
}
```

权限回调转发给 BLE 控制器：

```java
@Override
public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
    super.onRequestPermissionsResult(requestCode, permissions, grantResults);
    app.infobox.ble.BleRadarController.onRequestPermissionsResult(requestCode, permissions, grantResults);
}
```

### 5. `proguard-rules.pro`

```proguard
-keep class app.infobox.** { *; }
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
-keep class app.infobox.nfc.NfcPresenterService { *; }
```

### 6. `res/values/strings.xml`

```xml
<string name="app_name">InfoBox</string>
<string name="nfc_service_desc">InfoBox 碰一碰名片</string>
<string name="nfc_aid_desc">InfoBox 名片交换</string>
```

---

## 验证补丁是否生效

```bash
# 编译
wails3 task android:run:device

# 看日志
wails3 task android:logs | grep -i infobox
```

App 里打开「碰一碰」，如果按钮提示「当前环境没有 NFC 桥接」，说明
`NativeNfc` 没注入成功，检查 `MainActivity` 的三行和 ProGuard。
