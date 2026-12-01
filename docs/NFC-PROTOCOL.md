# NFC 协议与角色

## 为什么必须分「发」和「收」

Android 的 `NfcAdapter.enableReaderMode()` 开启期间，NFC 控制器只做读卡，
本机的卡模拟（HCE）和点对点会被关闭。因此两台手机不能同时互读：

- A 进入 present：`HostApduService` 响应 APDU；
- B 进入 read：`enableReaderMode` 主动读 A。

这就是 UI 上「让对方碰我 / 我去碰对方」两个按钮的原因。

## AID

```
F0 49 4E 46 4F 42 4F 58   // "INFOBOX" 的 ASCII + 0xF0 前缀
```

注册在 `res/xml/apduservice.xml`，category = `other`。

## APDU

| 命令 | APDU | 响应 |
|---|---|---|
| SELECT AID | `00 A4 04 00 08 F0 49 4E 46 4F 42 4F 58 00` | `90 00` / `6A 82` |
| 取长度 | `00 CA 01 00 00` | 4 字节大端长度 + `90 00` |
| 读分片 | `00 B0 <offsetHi> <offsetLo> <Le>` | 数据 + `90 00` |
| 未激活 | 任意 | `6A 82` |
| 不支持 | 任意 | `6D 00` |
| 参数错 | 任意 | `6B 00` |

读卡端每片 200 字节，循环到长度读完。载荷是 UTF-8 JSON（签名后的名片），
一般 500~900 字节，3~5 次读取完成。

## 载荷

```json
{
  "v": 1,
  "n": "张三",
  "b": "做产品，也做咖啡。",
  "a": "https://.../avatar.jpg",
  "w": "zhangsan_wx",
  "t": [{"name":"科技","value":72}],
  "ac": [
    {"platform":"weibo","id":"1234567890","label":"uid:1234567890","verified":false},
    {"platform":"x","id":"zhangsan","label":"@zhangsan","verified":false}
  ],
  "ts": 1760000000,
  "pk": "<base64url Ed25519 public key>",
  "sig": "<base64url signature>"
}
```

签名覆盖除 `sig` 外的全部字段。接收方用 `pk` 验签；失败标为「未验证」。

## NDEF 兜底

如果对方不是 InfoBox（例如一张 NFC 贴纸），读卡端会尝试 `Ndef.get(tag)`：

- URI 记录：取 `https://...`，交给 `IngestCard`，由 H5 链接的 `#d=` 解析；
- Text 记录：取 UTF-8 文本。

这使「实体 NFC 贴纸」成为最稳的兜底，也能覆盖 iPhone 读标签的场景。

## 真机注意事项

- 天线通常在手机背部上半部分，两台手机背对背、摄像头附近对齐；
- 金属手机壳、MagSafe 磁吸环、卡包会屏蔽 NFC；
- 部分国产 ROM 对后台 HCE 有限制，务必让 App 在前台；
- 读卡模式会占用 NFC，期间不能同时用手机支付/刷公交；
- `requireDeviceUnlock="true"`：锁屏时不响应，减少误触。

## 调试

```bash
adb logcat -s InfoBoxNfc
```

失败时优先看：

1. `enableReaderMode failed`：NFC 被系统关闭或被其他 App 占用；
2. `custom APDU read failed`：SELECT 没返回 9000，检查 AID 和 manifest；
3. 读到的 JSON 为空：present 端的 payload 没设置成功；
4. 签名验证失败：检查 `card.Sign` 的 JSON 字段顺序是否一致（结构体字段固定）。
