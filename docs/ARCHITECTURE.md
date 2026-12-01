# 架构

```
┌──────────────────── Android (Wails v3) ────────────────────┐
│ React + TypeScript + Vite                                   │
│   ├─ 名片页 / 碰一碰 / 最近 / 设置                          │
│   ├─ SVG 雷达（不引入 ECharts）                             │
│   └─ @wailsio/runtime  ←→ Go 服务绑定                       │
│                                                             │
│ Go 核心（libwails.so）                                      │
│   ├─ service：GetState / SaveProfile / IngestCard ...       │
│   ├─ card：编码 + Ed25519 签名/验签                         │
│   ├─ platform：深链构建 + 分享链接解析                      │
│   └─ store：state.json（本机）                              │
│                                                             │
│ Java 原生层（build/android）                                │
│   ├─ NfcBridge        → window.NativeNfc                    │
│   ├─ LinkBridge       → window.NativeLinks                  │
│   ├─ NfcController    → HCE / Reader 角色切换               │
│   ├─ NfcPresenterService → HostApduService                  │
│   └─ BleRadarController → 广播 + 扫描 + GATT 读名片         │
└──────────────────────────┬──────────────────────────────────┘
                           │ 无后端（MVP）
                 ┌─────────┴──────────┐
                 │ 静态 H5 名片页      │
                 │ web/card/index.html │
                 └────────────────────┘
```

## 数据流

### 绑定账号

```
用户粘贴主页分享链接
  → SocialService.ImportAccount(platform, link)
  → platform.Resolve：短链跟随、正则提取 uid/sec_uid/handle
  → 返回 Account（不落盘）
  → 编辑器草稿
  → SaveProfile 一次性提交
```

### 碰一碰（发送方）

```
用户点「开始广播」
  → BuildNfcPayload()：读取 Profile + Device
  → card.FromProfile：canonical JSON + Ed25519 签名
  → window.NativeNfc.startPresent(json)
  → NfcPresenterService.setPayload / setActive
  → 对方 SELECT AID → GET LENGTH → READ 分片
```

### 碰一碰（接收方）

```
用户点「开始读取」
  → NativeNfc.startRead()
  → NfcController.enableReaderMode
  → 读卡线程：SELECT / GET LENGTH / READ
  → 校验状态字，拼装 JSON
  → window.__infoboxNfc({type:"card", data})
  → SocialService.IngestCard(data, "nfc")
  → card.Decode + Verify
  → store.AddEncounter
  → app.Event.Emit("card:received")
  → 前端刷新列表
```

### BLE 雷达

```
用户点「开启雷达」
  → BuildNfcPayload()：签名名片 JSON
  → window.NativeBle.start(name, json)
  → BleRadarController：
       gzip(json) → GATT characteristic
       广播 manufacturer data（会话 ID + 短名 + TX power）
       同时扫描同样的广播
  → 每 1 秒把 peers 快照推给前端
  → 点某个头像：GATT connect → read characteristic → gunzip → JSON
  → SocialService.IngestCard(json, "ble") → 验签 → 入库
```

雷达角度是稳定随机的（没有方向），半径由 RSSI 估算，只表示远近。

### 打开对方主页

```
点击平台 chip
  → AccountLink / LinkFor：构建 deep + web
  → window.NativeLinks.openExternal(deep)
  → true：已拉起 App
  → false：openExternal(web)，提示「未安装，已打开网页」
```

## 关键设计决定

1. **不做后端**：名片数据在 URL fragment 里，H5 纯静态。省掉账号、数据库、
   合规和运维成本；P4 再加云同步。
2. **NFC 走 Java，不走 Go/JNI**：Android NFC API 只在 Java 侧；Wails 没有绑定，
   自己加 JNI 导出会把升级成本放大。
3. **NFC 半双工**：Android 开读卡模式会关闭本机卡模拟，所以必须一台发、一台收；
   UI 用两个模式按钮明确分工，不用「自动互碰」的玄学。
4. **签名而非信任**：名片可伪造，接收方只显示「已验证/未验证」，不因为未验证而
   拒绝导入（首版体验优先）。
5. **深链永远有网页兜底**：所有平台都是非契约接口，Node/Go 两端都保留 web URL。

## 数据模型

```go
Profile  { id, name, bio, avatar, wechatId, wechatQr, tags[], accounts[], updatedAt }
Account  { platform, id, label, verified }
TagScore { name, value 0..100 }
Encounter{ id, name, bio, avatar, tags[], accounts[], at, method, verified }
Device   { id, publicKey, privateKey }   // Ed25519, base64url
```

存储：`state.json`（Android 在 app files 目录，桌面在用户配置目录）。
写入采用临时文件 + rename，Windows 下先删后 rename。

## 后续扩展点

- `store` 换成 SQLite（`ncruces/go-sqlite3`，纯 Go，避免 cgo）；
- `platform` 的 scheme 改为服务端远程配置；
- 增加 `sync` 包，做增量同步和「谁碰了我」；
- 增加举报/拉黑表；
- H5 页面加 Universal Links / App Links，安装后直接打开 App。
