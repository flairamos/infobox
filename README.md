# InfoBox · 碰一碰社交名片

用 Go + Wails v3 写的安卓端「跨平台社交名片」：把自己的微信、微博、抖音、快手、X
聚合成一张卡，两台手机碰一碰（NFC）或扫码完成交换；对方点卡片上的按钮，直接跳到对应
App 的主页。

> **它不是**一个能自动读取对方微信/抖音账号、自动关注、自动加好友的软件。
> 这些能力平台没有开放接口，产品边界见下文。

---

## 现在能做什么

- **名片编辑**：昵称、简介、6 维兴趣雷达、7 个平台账号。
- **账号绑定**：粘贴主页分享链接自动解析深链 ID；也支持手动输入和微信二维码。
- **BLE 近场雷达**：10 米内同样开着雷达的安卓用户出现在雷达上，点头像读取名片；
  距离是蓝牙 RSSI 估算，不用 GPS、不需要后端。
- **NFC 碰一碰**：Android HCE 呈现 + Reader 读取，Ed25519 签名，支持离线。
- **二维码 / H5 名片**：对方没装 App、用 iPhone 也能看。
- **最近碰过**：本地保存收到的名片。
- **深链打开**：微博、抖音、快手、X、小红书、B 站直达主页；微信走方案 A
  （展示二维码 + 打开微信扫一扫）。

## 明确不做 / 做不到

| 需求 | 结论 |
|---|---|
| 微信一键打开个人主页 / 加好友 | ❌ 微信没有公开接口，只能扫码或复制微信号 |
| 一键关注 | ❌ 抖音/快手/微信无开放关注接口；微博/X 需 OAuth 与审核 |
| iPhone 碰一碰 | ❌ iOS 第三方 App 不能做卡模拟 |
| 自动识别截图里的任意账号 | ⚠️ 只能辅助；截图上的「抖音号」不等于深链需要的 uid |
| 自动抓取对方账号 | ❌ 无接口，且违反平台条款 |

---

## 目录结构

```
.
├── main.go                     # Wails 入口
├── internal/
│   ├── model/                  # 名片、账号、雷达、设备
│   ├── platform/               # 深链构建 + 分享链接解析
│   ├── card/                   # 名片编码、Ed25519 签名/验签
│   ├── store/                  # 本机 JSON 存储
│   └── service/                # 绑定给前端的服务
├── frontend/                   # React + TypeScript + Vite
│   ├── src/                    # 页面、雷达、弹层
│   └── bindings/               # wails3 生成的 TS 绑定
├── build/android/              # Wails 生成的 Gradle 工程（含 NFC / BLE Java）
├── native/android/             # NFC / BLE 源码备份，重新生成 build-assets 后用它恢复
├── web/card/index.html         # 纯静态 H5 名片（无后端）
└── docs/                       # 架构、NFC 协议、P0 清单、合规
```

---

## 快速开始（桌面）

要求：Go 1.26+、Node 20+、`wails3` v3.1.0。

```bash
go install github.com/wailsapp/wails/v3/cmd/wails3@v3.1.0
wails3 generate bindings -ts -i
wails3 dev
```

或者构建：

```bash
wails3 build
./bin/infobox
```

桌面端没有 NFC，在「碰一碰」页点「模拟收到一张名片」即可走完整流程。

只想看 UI 也可以直接跑前端（没有 Wails 时会自动使用内存 demo 数据）：

```bash
cd frontend
npm run dev
# http://127.0.0.1:9245
```

---

## Android 构建

> **Windows 原生构建目前不可用**（Wails issue #6569：`uname`/NDK 路径/`gradlew`
> 都不兼容）。请在 WSL2 或 Linux/macOS 构建。

### 依赖

- Go 1.26+
- Node 20+
- JDK 21（模板的 Gradle 需要 11，但 Wails 文档要求 21；装 21 最稳）
- Android SDK：platform 36、build-tools 36、platform-tools
- NDK 29.x
- `wails3` v3.1.0

### WSL2 步骤

```bash
# 在 WSL 里装 Go / Node / JDK / SDK 后
export ANDROID_HOME=$HOME/Android/Sdk
export ANDROID_NDK_HOME=$(ls -d $ANDROID_HOME/ndk/* | sort -V | tail -1)
export JAVA_HOME=/usr/lib/jvm/java-21-openjdk-amd64

cd /mnt/d/gitrepo/infobox
wails3 task android:run:device
# 或指定设备
DEVICE_ID=<adb serial> wails3 task android:run:device
```

生产包：

```bash
ANDROID_KEYSTORE_FILE=/path/release.jks \
ANDROID_KEYSTORE_PASSWORD=... \
ANDROID_KEY_ALIAS=... \
ANDROID_KEY_PASSWORD=... \
  wails3 task android:bundle:fat
```

构建后检查 release 包没有误带 debug tag：

```bash
go version -m build/android/app/src/main/jniLibs/arm64-v8a/libwails.so | grep tags
# 期望看到 production,android
```

### 原生改动位置

| 文件 | 作用 |
|---|---|
| `build/android/.../app/infobox/nfc/NfcPresenterService.java` | HCE 卡模拟，APDU 协议 |
| `.../NfcController.java` | 读卡 / 呈现代办、WebView 事件回传 |
| `.../NfcBridge.java` | `window.NativeNfc` |
| `.../LinkBridge.java` | `window.NativeLinks`，深链失败可降级 |
| `build/android/app/src/main/AndroidManifest.xml` | NFC 权限、HCE service、`<queries>` |
| `build/android/app/src/main/res/xml/apduservice.xml` | AID 注册 |
| `build/android/app/src/main/java/com/wails/app/MainActivity.java` | 注入两个 JS bridge（3 行） |
| `build/android/app/proguard-rules.pro` | 保留 `@JavascriptInterface` 与 HCE service |

> `wails3 update build-assets` 会覆盖 `build/android`。升级 Wails 或重新生成前，
> 先把 `native/android` 里的文件同步回去，并按 `docs/ANDROID-PATCH.md` 重打
> `MainActivity` / Manifest 补丁。

---

## H5 名片（接收端不需要安装）

`web/card/index.html` 是纯静态页面，名片数据 gzip 压缩后放在 URL 的 `#d=z`
片段里：

```
https://你的域名/c#d=z<base64url(gzip(JSON))>
```

- 压缩是为了让二维码不至于太密；未压缩的 `#d=<base64url>` 也兼容；
- 片段不会发送到服务器，静态托管即可；
- 在 App「设置 → H5 名片域名」里填你的页面地址（例如 `https://your.site/c`）；
- 本地测试：

```bash
cd web/card
python -m http.server 8000
# 设置里填 http://<电脑局域网IP>:8000/index.html
```

> 默认占位域名 `https://infobox.app/c` 并不存在，正式使用前必须改。

---

## 平台深链

| 平台 | 深链 | 网页兜底 | 备注 |
|---|---|---|---|
| 微信 | 无 | 无 | 只能二维码 / 复制微信号 |
| 微博 | `sinaweibo://userinfo?uid=` | `m.weibo.cn/u/` | 需要数字 uid |
| 抖音 | `snssdk1128://user/profile/` | `douyin.com/user/` | 需要数字 uid 或 sec_uid，不是抖音号 |
| 快手 | `kwai://profile/` | `kuaishou.com/profile/` | 需要数字 uid |
| X | `twitter://user?screen_name=` | `x.com/` | 最稳定 |
| 小红书 | `xhsdiscover://user/` | `xiaohongshu.com/user/profile/` | 非官方 |
| B 站 | `bilibili://space/` | `space.bilibili.com/` | 数字 mid |

这些都是非契约接口，随 App 版本变化。上线前必须跑 `docs/P0-CHECKLIST.md`。

---

## BLE 近场雷达

「雷达」页不是微信那种 GPS 附近的人，而是 **BLE 相对距离**：

- 每台手机广播一个随机会话 ID + 短名字，同时扫描同样的广播；
- 扫描到的人按 RSSI 估算距离，画在同心圆上；
- 点某个头像，通过 GATT 读取对方的 gzip 签名名片，再验签入库；
- 没有方向、没有绝对坐标，距离只表示「很近 / 附近 / 稍远」。

权限：Android 12+ 用 `BLUETOOTH_SCAN/ADVERTISE/CONNECT`；Android 11 及以下
需要定位权限才能扫描。雷达只在页面前台运行，切后台/锁屏即停止广播。

细节、协议和正式发布前检查见 `docs/BLE-RADAR.md`。

## 安全与隐私

- 设备首次启动生成 Ed25519 密钥对，名片整体签名；
- 接收方验签失败会标为「未验证」，不会拒绝导入；
- NFC / BLE 载荷只包含名片字段，不包含手机号、通讯录、GPS 坐标；
- BLE 只广播随机会话 ID 和短名字，完整名片仅在对方主动连接时读取；
- 二维码/H5 使用 URL fragment，服务器看不到名片内容；
- 不做后台定位、不上传通讯录、不做自动化操作。

合规（国内上架）见 `docs/COMPLIANCE.md`。

---

## 路线图

- **P0（当前）**：真机验证 NFC、深链矩阵、Wails Android 构建。
- **P1**：名片 MVP + H5 + 二维码。
- **P2**：NFC 角色 UX、签名、离线。
- **P3**：BLE 雷达真机调优、最近碰过、拉黑举报。
- **P4**：账号、云同步、注销、监控。
- **P5**：备案、软著、商店素材、上架。

详细计划见 `docs/ROADMAP.md`。
