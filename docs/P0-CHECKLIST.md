# P0 真机验证清单

目标：在投入完整开发前，用 2 周验证三个高风险假设。

## Gate 1：Wails Android 能跑

- [ ] WSL2 里 `wails3 task android:run:device` 能安装并启动
- [ ] 页面正常渲染，无白屏、无横向溢出
- [ ] `adb logcat` 无崩溃
- [ ] release 包的 `libwails.so` tag 是 `production,android`

**不过就停**：换 Kotlin 壳 + gomobile AAR，前端复用。

## Gate 2：深链矩阵

在 3 台真机（小米/华为/三星或 Pixel）上，对每个平台各测 5 次：

| 平台 | 直达主页 | 只有平台号时搜索 | 未安装时网页 |
|---|---|---|---|
| 微博 | `sinaweibo://userinfo?uid=` | `sinaweibo://searchall?q=` | `m.weibo.cn/u/` |
| 抖音 | `snssdk1128://user/profile/<uid>` | `snssdk1128://search?keyword=` | `douyin.com/user/` |
| 快手 | `kwai://profile/<uid>` | `kwai://search?keyword=` | `kuaishou.com/profile/` |
| X | `twitter://user?screen_name=` | — | `x.com/` |
| 小红书 | `xhsdiscover://user/` | — | 网页 |
| B 站 | `bilibili://space/` | `bilibili://search/?keyword=` | 网页 |
| 微信 | **不可能** | **不可能** | 无 |

记录：

- 成功率（打开正确主页 / 打开 App 首页 / 打开空白页 / 无反应）
- 失败时的 App 版本、ROM 版本
- 抖音数字 uid 与 sec_uid 哪种更稳

**判定**：任一平台直达成功率 < 70%，首版就只承诺「打开 App + 搜索页」，
不写「直达主页」。

## Gate 3：NFC 碰一碰

设备：至少 2 台带 NFC 的安卓机，最好不同品牌。

- [ ] A present + B read：20 次，成功 ≥ 14 次
- [ ] B present + A read：20 次，成功 ≥ 14 次
- [ ] 加载手机壳、去掉手机壳各测
- [ ] 飞行模式（离线）也能交换
- [ ] 锁屏时 HCE 不响应（`requireDeviceUnlock`）
- [ ] 读到的名片签名验证通过
- [ ] 重复贴合不会产生大量重复记录
- [ ] 退出页面后 NFC 释放，支付/公交卡恢复正常

**判定**：整体成功率 < 70%，NFC 降级为 beta，主入口改二维码。

## Gate 3.5：BLE 雷达

设备：2 台安卓机（一台 Android 12+，一台 Android 10/11）。

- [ ] 两台都点「开启雷达」，10 米内能互相出现
- [ ] 1m / 3m / 8m 三档，雷达半径变化符合直觉
- [ ] 点对方头像，10 次读取成功 ≥ 8 次
- [ ] 读到的名片签名验证通过
- [ ] 手机装壳、放口袋、身体遮挡各测一次
- [ ] 切后台/锁屏后，nRF Connect 看不到广播
- [ ] Android 12+ 不弹定位权限；Android 11 只弹一次定位权限
- [ ] 两台手机同时广播+扫描都能工作（不是只有一台能发）
- [ ] 连续开 10 分钟，电量下降可接受
- [ ] 雷达页明确写「距离为蓝牙估算，不是 GPS」

**判定**：发现率 < 70% 或读取成功率 < 70%，雷达降级为 beta，
主入口回到 NFC + 二维码，雷达只作为「同一活动现场」的增强。

## Gate 4：可用性

找 10~20 人做一次线下聚会测试：

- [ ] 无指导下完成一次交换 ≥ 60%
- [ ] 平均耗时 < 20 秒
- [ ] 能说清楚「为什么微信要扫码」
- [ ] 愿意第二次使用 ≥ 50%

## 记录模板

```
设备：
ROM / Android 版本：
平台：
链接类型（uid / sec_uid / handle）：
结果：直达 / 首页 / 空白 / 无反应
耗时：
备注：
```
