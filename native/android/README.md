# native/android

`build/android` 是 Wails 生成的 Gradle 工程，`wails3 update build-assets`
会覆盖它。这里保留 NFC / BLE 相关的源文件，重新生成后按
`docs/ANDROID-PATCH.md` 复制回 `build/android`。

包含：

- `app/src/main/java/app/infobox/nfc/NfcPresenterService.java` — HCE 服务
- `.../nfc/NfcController.java` — 读卡 / 呈现 / 角色切换
- `.../nfc/NfcBridge.java` — `window.NativeNfc`
- `.../nfc/LinkBridge.java` — `window.NativeLinks`
- `app/src/main/java/app/infobox/ble/BleRadarController.java` — BLE 广播/扫描/GATT
- `.../ble/BleRadarBridge.java` — `window.NativeBle`
- `app/src/main/res/xml/apduservice.xml` — NFC AID 注册

Manifest、MainActivity、ProGuard 的补丁不在这个目录里，按文档手动打。
