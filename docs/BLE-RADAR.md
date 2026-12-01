# BLE 近场雷达（10 米）

## 它是什么

「雷达」页用蓝牙低功耗（BLE）做**相对距离**发现：

- 每台手机同时广播一个小记录，并扫描同样的记录；
- 扫描到的人按 RSSI 估算距离，画在雷达的同心圆上；
- 点某个头像，通过 GATT 读取对方的签名名片；
- 全程本地、可离线，不需要 GPS、不需要后端。

它**不是** GPS 附近的人，也**不提供方向**。RSSI 受身体、手机壳、墙壁影响很大，
只能表达「很近 / 附近 / 稍远」。

## 广播与 GATT

| 项 | 值 |
|---|---|
| 广播方式 | Manufacturer Data（`0x1234`，原型用） |
| GATT Service | `0000F00D-0000-1000-8000-00805F9B34FB` |
| Card Characteristic | `0000F00E-0000-1000-8000-00805F9B34FB`（read） |
| 名片传输 | gzip(JSON)，分片 GATT 长读 |
| 会话 ID | 每次开启雷达随机 6 字节，用于忽略自己、区分 peer |

广播载荷（最多 16 字节）：

```
[0..5]  ephemeral id (6 bytes)
[6]     TX power at 1m (signed, prototype -59)
[7]     name length (<= 8)
[8..]   UTF-8 short name (<= 8 bytes)
```

距离估算：

```
distance = 10 ^ ((txPower - rssi) / 20)
```

代码里做了 EMA 平滑和 0.3~30m 截断。UI 只显示「很近 / 约 Xm」。

## 交互

1. 双方打开「雷达」页，点「开启雷达」。
2. 双方开始 BLE 广播 + 扫描。
3. 扫描到对方后，头像出现在雷达上（角度是稳定随机，距离按 RSSI）。
4. 点对方头像 → GATT 连接 → 读取 gzip 名片 → 解压 → `IngestCard` 验签。
5. 退出页面 / App 进入后台 → 停止广播和扫描。

## 权限

| Android 版本 | 权限 |
|---|---|
| 12+ (API 31+) | `BLUETOOTH_SCAN`（`neverForLocation`）、`BLUETOOTH_ADVERTISE`、`BLUETOOTH_CONNECT` |
| 6~11 (API 23~30) | `BLUETOOTH`、`BLUETOOTH_ADMIN`（安装时）、`ACCESS_FINE_LOCATION`（运行时） |

`neverForLocation` 表示 App 不推导绝对位置。我们只展示相对远近，不保存坐标。
**Google Play 审核注意**：如果审核认为 RSSI 距离属于位置推导，可能需要改为申请
`ACCESS_FINE_LOCATION` 并去掉该 flag；国内商店一般按隐私政策说明即可。

## 已知限制

- **没有方向**：雷达角度是为了可读性随机分配的，不是真实方位。
- **距离不准**：RSSI 误差可达 ±50%，10m 只是量级。
- **同时广播+扫描**：多数手机支持，少数机型会降速或失败；失败时 UI 会提示。
- **后台**：只在雷达页前台运行；切后台/锁屏会停止广播，避免被持续追踪。
- **名字未验证**：广播里的短名字可伪造；完整名片读取后才会验签。
- **厂商 ID**：`0x1234` 是原型值，正式发布前应注册 Bluetooth SIG Company ID，
  或改用 Service Data + 自定义 16-bit UUID。
- **iOS**：不参与；iPhone 只能看 H5 名片或扫码。

## 正式发布前的检查

- [ ] 10 台以上真机（小米/华为/OPPO/vivo/三星/Pixel）互相发现
- [ ] 同时广播+扫描的成功率
- [ ] 手机壳、口袋、身体遮挡下的距离表现
- [ ] 连接读取成功率、超时率
- [ ] 退出页面后广播确实停止（用 nRF Connect 检查）
- [ ] 替换 `0x1234` 为正式 Company ID
- [ ] 校准 TX power（不同机型发射功率不同）
- [ ] 增加拉黑/举报，避免近距离骚扰
- [ ] 隐私政策写明 BLE 近场发现、不采集 GPS
- [ ] 评估 Google Play 的 `neverForLocation` 政策

## 调试

```bash
adb logcat -s InfoBoxBle
```

用 nRF Connect 可以看到：

- 广播里的 Manufacturer Data（`0x1234`）；
- GATT 服务 `F00D` 和可读特征 `F00E`；
- 读取到的内容是 gzip，不是明文 JSON。

如果雷达上一直没人：

1. 两台手机都点过「开启雷达」；
2. 蓝牙已打开；
3. 权限已授予；
4. 两台手机距离 < 10m，且没有金属遮挡；
5. 看 logcat 是否有 `advertising failed` / `scan failed`。
