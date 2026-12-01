import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Events } from "@wailsio/runtime";
import * as SocialService from "./api";
import type { StateView } from "../bindings/infobox/internal/service/models";
import type { Account, Encounter, Profile } from "../bindings/infobox/internal/model/models";
import type { Info as PlatformInfo } from "../bindings/infobox/internal/platform/models";
import Radar from "./Radar";
import { EditSheet, QRSheet, WeChatSheet } from "./Sheets";
import { Avatar, Empty, PlatformIcon, timeAgo } from "./ui";
import { shareOrCopy } from "./clipboard";

type Tab = "card" | "tap" | "recent" | "settings";
type SheetName = "edit" | "qr" | "wechat" | null;

const TABS: { key: Tab; label: string; icon: string }[] = [
  { key: "card", label: "名片", icon: "▣" },
  { key: "tap", label: "碰一碰", icon: "◎" },
  { key: "recent", label: "最近", icon: "◷" },
  { key: "settings", label: "设置", icon: "⚙" },
];

function platformOf(platforms: PlatformInfo[] | null, key: string): PlatformInfo | undefined {
  return (platforms || []).find((p) => p.key === key);
}

function App() {
  const [state, setState] = useState<StateView | null>(null);
  const [tab, setTab] = useState<Tab>("card");
  const [sheet, setSheet] = useState<SheetName>(null);
  const [toastMsg, setToastMsg] = useState("");
  const [nfcStatus, setNfcStatus] = useState("");
  const [nfcBusy, setNfcBusy] = useState(false);
  const [blePeers, setBlePeers] = useState<BlePeer[]>([]);
  const [bleOn, setBleOn] = useState(false);
  const [bleStatus, setBleStatus] = useState("");
  const toastTimer = useRef<number | undefined>(undefined);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToastMsg(""), 2800);
  }, []);

  const refresh = useCallback(async () => {
    const next = await SocialService.GetState();
    setState(next);
  }, []);

  useEffect(() => {
    refresh().catch((e) => showToast(String(e)));
  }, [refresh, showToast]);

  // Go emits this after IngestCard so the list updates even when the user is
  // on another tab when a tap happens.
  useEffect(() => {
    const off = Events.On("card:received", (ev: any) => {
      const name = ev?.data?.name || "对方";
      showToast(`收到 ${name} 的名片`);
      refresh().catch(() => undefined);
    });
    return () => off();
  }, [refresh, showToast]);

  // Native NFC bridge (injected by MainActivity on Android).
  useEffect(() => {
    window.__infoboxNfc = (evt) => {
      if (evt.type === "card" && evt.data) {
        SocialService.IngestCard(evt.data, "nfc")
          .then((enc) => {
            setNfcStatus(`已收到 ${enc.name} 的名片`);
            setNfcBusy(false);
            window.NativeNfc?.stop();
            refresh().catch(() => undefined);
          })
          .catch((e) => {
            setNfcStatus("");
            showToast(String(e));
          });
        return;
      }
      if (evt.type === "state") {
        if (evt.message) setNfcStatus(evt.message);
        return;
      }
      if (evt.type === "error") {
        setNfcBusy(false);
        setNfcStatus("");
        showToast(evt.message || "NFC 读取出错");
      }
    };
    return () => {
      delete window.__infoboxNfc;
    };
  }, [refresh, showToast]);

  // Native BLE radar bridge.
  useEffect(() => {
    window.__infoboxBle = (evt) => {
      if (evt.type === "started") {
        setBleOn(true);
        return;
      }
      if (evt.type === "stopped") {
        setBleOn(false);
        setBlePeers([]);
        return;
      }
      if (evt.type === "peers") {
        setBlePeers(evt.data || []);
        return;
      }
      if (evt.type === "card" && evt.data) {
        SocialService.IngestCard(evt.data, "ble")
          .then((enc) => {
            setBleStatus(`已收到 ${enc.name} 的名片`);
            refresh().catch(() => undefined);
          })
          .catch((e) => showToast(String(e)));
        return;
      }
      if (evt.type === "state") {
        if (evt.message) setBleStatus(evt.message);
        return;
      }
      if (evt.type === "error") {
        showToast(evt.message || "BLE 雷达出错");
      }
    };
    return () => {
      delete window.__infoboxBle;
    };
  }, [refresh, showToast]);

  // Leaving the radar screen must release NFC, BLE advertising and scanning.
  useEffect(() => {
    if (tab !== "tap") {
      window.NativeNfc?.stop();
      window.NativeBle?.stop();
      setNfcBusy(false);
      setNfcStatus("");
      setBleOn(false);
      setBleStatus("");
      setBlePeers([]);
    }
  }, [tab]);

  useEffect(() => {
    return () => {
      window.NativeNfc?.stop();
      window.NativeBle?.stop();
    };
  }, []);

  const profile = state?.profile;
  const platforms = useMemo(() => state?.platforms || [], [state]);

  const openPlatform = useCallback(
    async (key: string, id?: string) => {
      if (key === "wechat") {
        setSheet("wechat");
        return;
      }
      try {
        const link = id
          ? await SocialService.LinkFor(key, id)
          : await SocialService.AccountLink(key);
        if (window.NativeLinks) {
          const ok = window.NativeLinks.openExternal(link.deep);
          if (!ok) {
            window.NativeLinks.openExternal(link.web);
            showToast("未安装对应 App，已打开网页");
          }
          return;
        }
        if (id) await SocialService.OpenLink(key, id);
        else await SocialService.OpenAccount(key);
      } catch (e) {
        showToast(String(e));
      }
    },
    [showToast],
  );

  const shareCard = useCallback(async () => {
    if (!profile) return;
    try {
      const url = await SocialService.BuildShareURL();
      const result = await shareOrCopy(`${profile.name} 的名片`, `加个好友：${profile.name}`, url);
      if (result === "copied") showToast("名片链接已复制");
      if (result === "failed") showToast("分享失败，请稍后重试");
    } catch (e) {
      showToast(String(e));
    }
  }, [profile, showToast]);

  const startNfc = useCallback(
    async (mode: "read" | "present") => {
      if (!window.NativeNfc) {
        showToast("当前环境没有 NFC 桥接（桌面端请用模拟）");
        return;
      }
      if (!window.NativeNfc.isAvailable()) {
        showToast("这台手机没有 NFC，或系统 NFC 未开启");
        return;
      }
      try {
        if (mode === "present") {
          const payload = await SocialService.BuildNfcPayload();
          window.NativeNfc.startPresent(payload);
          setNfcStatus("正在广播你的名片，把两台手机背对背贴住…");
        } else {
          window.NativeNfc.startRead();
          setNfcStatus("正在读取，请贴近对方手机…");
        }
        setNfcBusy(true);
      } catch (e) {
        showToast(String(e));
      }
    },
    [showToast],
  );

  const stopNfc = useCallback(() => {
    window.NativeNfc?.stop();
    setNfcBusy(false);
    setNfcStatus("");
  }, []);

  const startBle = useCallback(async () => {
    if (!window.NativeBle) {
      showToast("当前环境没有 BLE 雷达（桌面端可以用演示）");
      return;
    }
    if (!window.NativeBle.isAvailable()) {
      showToast("这台手机不支持 BLE 广播，或蓝牙未开启");
      return;
    }
    try {
      const payload = await SocialService.BuildNfcPayload();
      window.NativeBle.start(profile?.name || "我", payload);
      setBleOn(true);
      setBleStatus("正在开启雷达…");
      setBlePeers([]);
    } catch (e) {
      showToast(String(e));
    }
  }, [profile, showToast]);

  const stopBle = useCallback(() => {
    window.NativeBle?.stop();
    setBleOn(false);
    setBleStatus("");
    setBlePeers([]);
  }, []);

  const connectPeer = useCallback((id: string) => {
    if (!window.NativeBle) return;
    window.NativeBle.connect(id);
    setBleStatus("正在读取对方名片…");
  }, []);

  const simulatePeers = useCallback(() => {
    setBlePeers([
      { id: "demo-a", name: "林可", distance: 1.2, rssi: -48 },
      { id: "demo-b", name: "阿哲", distance: 3.4, rssi: -62 },
      { id: "demo-c", name: "Mia", distance: 6.8, rssi: -71 },
      { id: "demo-d", name: "老王", distance: 9.5, rssi: -78 },
    ]);
    setBleOn(true);
    setBleStatus("演示数据：附近 4 人");
  }, []);

  const simulate = useCallback(async () => {
    try {
      await SocialService.IngestDemo();
      await refresh();
      setTab("recent");
      showToast("已模拟收到一张名片");
    } catch (e) {
      showToast(String(e));
    }
  }, [refresh, showToast]);

  if (!state || !profile) {
    return (
      <div className="app">
        <div className="empty" style={{ height: "100%" }}>
          <div className="empty-icon">◎</div>
          <strong>InfoBox</strong>
          <p>正在打开你的名片…</p>
        </div>
      </div>
    );
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">碰</div>
          <div>
            InfoBox
            <small>TAP TO SHARE</small>
          </div>
        </div>
        <div className="topbar-actions">
          <button className="icon-btn" onClick={shareCard} aria-label="分享名片">
            ↗
          </button>
          <button
            className="icon-btn"
            onClick={() => setTab("settings")}
            aria-label="设置"
          >
            ⚙
          </button>
        </div>
      </header>

      {tab === "card" ? (
        <CardScreen
          state={state}
          profile={profile}
          platforms={platforms}
          onTap={() => setTab("tap")}
          onQR={() => setSheet("qr")}
          onEdit={() => setSheet("edit")}
          onShare={shareCard}
          onPlatform={openPlatform}
        />
      ) : null}

      {tab === "tap" ? (
        <TapScreen
          profile={profile}
          peers={blePeers}
          bleOn={bleOn}
          bleStatus={bleStatus}
          onStartRadar={startBle}
          onStopRadar={stopBle}
          onConnectPeer={connectPeer}
          onSimulatePeers={simulatePeers}
          nfcBusy={nfcBusy}
          nfcStatus={nfcStatus}
          isMobile={!!state.isMobile}
          onStart={startNfc}
          onStop={stopNfc}
          onSimulate={simulate}
        />
      ) : null}

      {tab === "recent" ? (
        <RecentScreen
          encounters={state.encounters || []}
          platforms={platforms}
          onOpen={openPlatform}
          onDelete={async (id) => {
            try {
              await SocialService.DeleteEncounter(id);
              await refresh();
            } catch (e) {
              showToast(String(e));
            }
          }}
          onSimulate={simulate}
        />
      ) : null}

      {tab === "settings" ? (
        <SettingsScreen
          state={state}
          onSaved={async () => {
            await refresh();
            showToast("已保存");
          }}
          onEdit={() => setSheet("edit")}
          onQR={() => setSheet("qr")}
          onWeChat={() => setSheet("wechat")}
          onClear={async () => {
            try {
              await SocialService.ClearEncounters();
              await refresh();
              showToast("已清空最近记录");
            } catch (e) {
              showToast(String(e));
            }
          }}
          toast={showToast}
        />
      ) : null}

      <nav className="bottom-nav">
        {TABS.map((t) => (
          <button
            key={t.key}
            className={`nav-item${tab === t.key ? " on" : ""}`}
            onClick={() => setTab(t.key)}
          >
            <span className="nav-icon">{t.icon}</span>
            <span>{t.label}</span>
          </button>
        ))}
      </nav>

      <EditSheet
        open={sheet === "edit"}
        profile={profile}
        platforms={platforms}
        onClose={() => setSheet(null)}
        onSaved={() => refresh()}
        toast={showToast}
      />
      <QRSheet
        open={sheet === "qr"}
        profile={profile}
        onClose={() => setSheet(null)}
        onOpenWeChat={() => {
          setSheet(null);
          SocialService.OpenWeChatScanner().catch((e) => showToast(String(e)));
        }}
        toast={showToast}
      />
      <WeChatSheet
        open={sheet === "wechat"}
        profile={profile}
        onClose={() => setSheet(null)}
        onOpenSettings={() => {
          setSheet(null);
          setTab("settings");
        }}
        toast={showToast}
      />

      <div className={`toast${toastMsg ? " show" : ""}`}>{toastMsg}</div>
    </div>
  );
}

function CardScreen({
  state,
  profile,
  platforms,
  onTap,
  onQR,
  onEdit,
  onShare,
  onPlatform,
}: {
  state: StateView;
  profile: Profile;
  platforms: PlatformInfo[];
  onTap: () => void;
  onQR: () => void;
  onEdit: () => void;
  onShare: () => void;
  onPlatform: (key: string, id?: string) => void;
}) {
  const accounts = (profile.accounts || []) as Account[];
  const bound = new Set(accounts.map((a) => a.platform));

  return (
    <main className="screen">
      <section className="hero">
        <div className="hero-top">
          <div style={{ position: "relative" }}>
            <div className="avatar-ring" />
            <Avatar src={profile.avatar} name={profile.name} />
          </div>
          <div className="hero-name">
            <h2>
              {profile.name}
              <span className="verified">本机签名</span>
            </h2>
            <p>{profile.bio || "写一句介绍，让别人知道你是谁。"}</p>
          </div>
          <button className="icon-btn" onClick={onEdit} aria-label="编辑">
            ✎
          </button>
        </div>

        <div className="hero-actions">
          <button className="btn btn-primary" onClick={onTap}>
            ◎ 碰一碰
          </button>
          <button className="btn btn-soft" onClick={onQR}>
            二维码
          </button>
        </div>
      </section>

      <section className="radar-card">
        <div className="section-title">
          <h3>兴趣画像</h3>
          <span>6 个维度 / 自填</span>
        </div>
        <div className="radar-wrap">
          <Radar tags={profile.tags} size={280} />
        </div>
      </section>

      <div className="section-title" style={{ marginTop: 20 }}>
        <h3>我的平台</h3>
        <span>{bound.size} / {platforms.length} 已绑定</span>
      </div>
      <div className="platforms">
        {platforms.map((p) => {
          const acc = accounts.find((a) => a.platform === p.key);
          return (
            <button
              key={p.key}
              className={`platform-tile${acc ? "" : " unbound"}`}
              onClick={() => (acc ? onPlatform(p.key) : onEdit())}
            >
              <PlatformIcon info={p} />
              <div className="p-meta">
                <strong>{p.name}</strong>
                <span>{acc ? acc.label || acc.id : "未绑定 · 点击添加"}</span>
              </div>
              <span className="p-arrow">{acc ? "›" : "+"}</span>
            </button>
          );
        })}
      </div>

      <div className="hint-card" style={{ marginTop: 16 }}>
        <b>名片怎么发出去？</b>
        <br />
        打开「碰一碰」，让对方贴近你的手机；或者点「二维码」让对方扫码。
        对方没装 App 也能看 H5 名片。
      </div>

      <button className="btn btn-soft" style={{ width: "100%", marginTop: 12 }} onClick={onShare}>
        分享我的名片链接
      </button>

      <p className="tiny faint center" style={{ marginTop: 18 }}>
        本机 ID：{state.deviceId}
        <br />
        名片由本机 Ed25519 密钥签名，接收方可验证未被篡改。
      </p>
    </main>
  );
}

function peerPosition(peer: BlePeer, index: number, total: number) {
  // FNV-1a for a stable jitter, plus equal angle slots so peers do not pile up.
  let hash = 2166136261;
  for (const ch of peer.id) {
    hash ^= ch.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  const slot = (360 / Math.max(1, total)) * index;
  const jitter = ((hash >>> 0) % 20) - 10;
  const angle = ((slot + jitter) * Math.PI) / 180;
  const distance = Math.max(0.3, Math.min(peer.distance, 12));
  const radius = 24 + (distance / 12) * 21;
  return { x: 50 + Math.cos(angle) * radius, y: 50 + Math.sin(angle) * radius };
}

function distanceLabel(distance: number) {
  if (distance < 1.5) return "很近";
  return `约 ${Math.round(distance)}m`;
}

function TapScreen({
  profile,
  peers,
  bleOn,
  bleStatus,
  onStartRadar,
  onStopRadar,
  onConnectPeer,
  onSimulatePeers,
  nfcBusy,
  nfcStatus,
  isMobile,
  onStart,
  onStop,
  onSimulate,
}: {
  profile: Profile;
  peers: BlePeer[];
  bleOn: boolean;
  bleStatus: string;
  onStartRadar: () => void;
  onStopRadar: () => void;
  onConnectPeer: (id: string) => void;
  onSimulatePeers: () => void;
  nfcBusy: boolean;
  nfcStatus: string;
  isMobile: boolean;
  onStart: (mode: "read" | "present") => void;
  onStop: () => void;
  onSimulate: () => void;
}) {
  const [mode, setMode] = useState<"read" | "present">("read");
  const nativeNfc = typeof window !== "undefined" && !!window.NativeNfc;
  const nativeBle = typeof window !== "undefined" && !!window.NativeBle;

  return (
    <main className="screen">
      <div className="screen-head">
        <div>
          <h1>雷达</h1>
          <p>10 米内同样打开雷达的人，会出现在这张图上。</p>
        </div>
        <span className="chip">
          <span className={`chip-dot${bleOn ? " live" : ""}`} />
          {bleOn ? `${peers.length} 人` : "未开启"}
        </span>
      </div>

      <div className={`radar-stage${bleOn ? " active" : ""}`}>
        <div className={`sonar${bleOn ? " active" : ""}`}>
          <div className="sonar-ring r1" />
          <div className="sonar-ring r2" />
          <div className="sonar-ring r3" />
          <div className="sweep" />
        </div>

        <div className="radar-self">
          <Avatar src={profile.avatar} name={profile.name} />
          <small>我</small>
        </div>

        {peers.map((peer, index) => {
          const pos = peerPosition(peer, index, peers.length);
          return (
            <button
              key={peer.id}
              className="radar-peer"
              style={{ left: `${pos.x}%`, top: `${pos.y}%` }}
              onClick={() => onConnectPeer(peer.id)}
              aria-label={`${peer.name} ${distanceLabel(peer.distance)}`}
            >
              <Avatar name={peer.name} />
              <small>
                {peer.name} · {distanceLabel(peer.distance)}
              </small>
            </button>
          );
        })}
      </div>

      <div className="tap-status">
        <h2>
          {bleOn
            ? peers.length > 0
              ? `附近 ${peers.length} 人`
              : "正在寻找附近的人"
            : "开启雷达"}
        </h2>
        <p>
          {bleOn
            ? bleStatus || "把手机拿在手上，慢慢转一圈…"
            : "只显示同样打开雷达的 InfoBox 用户；距离是蓝牙信号估算，不是 GPS。"}
        </p>
      </div>

      {bleOn ? (
        <button className="btn btn-soft" style={{ width: "100%" }} onClick={onStopRadar}>
          关闭雷达
        </button>
      ) : (
        <button className="btn btn-primary" style={{ width: "100%" }} onClick={onStartRadar}>
          开启雷达
        </button>
      )}

      {!nativeBle || !isMobile ? (
        <div className="hint-card" style={{ borderStyle: "dashed" }}>
          <b>{nativeBle ? "桌面端没有 BLE 广播。" : "当前环境没有 BLE 雷达。"}</b>
          <br />
          可以先用演示数据看效果；真机上两台安卓手机都开启雷达即可互相发现。
          <button className="btn btn-ghost" style={{ width: "100%", marginTop: 10 }} onClick={onSimulatePeers}>
            演示附近的人
          </button>
        </div>
      ) : null}

      <div className="hint-card">
        <b>怎么交换？</b>
        <br />
        点雷达上的头像，读取对方名片；也可以把两台手机贴住，用下面的 NFC 精确交换。
        <br />
        <br />
        <b>距离为什么不准？</b>
        <br />
        蓝牙 RSSI 会被身体、手机壳、墙壁影响，只适合判断「很近 / 附近 / 稍远」，不要当尺子用。
      </div>

      <details className="nfc-panel">
        <summary>精确交换 · 碰一碰</summary>
        <div className="mode-switch" style={{ marginTop: 12 }}>
          <button
            className={mode === "read" ? "on" : ""}
            onClick={() => {
              onStop();
              setMode("read");
            }}
          >
            我去碰对方
          </button>
          <button
            className={mode === "present" ? "on" : ""}
            onClick={() => {
              onStop();
              setMode("present");
            }}
          >
            让对方碰我
          </button>
        </div>

        {nfcBusy ? (
          <button className="btn btn-soft" style={{ width: "100%" }} onClick={onStop}>
            停止
          </button>
        ) : (
          <button className="btn btn-primary" style={{ width: "100%" }} onClick={() => onStart(mode)}>
            {mode === "present" ? "开始广播" : "开始读取"}
          </button>
        )}

        <p className="tiny faint" style={{ margin: "10px 2px 0" }}>
          {nfcStatus || "安卓读卡时会关闭本机卡模拟，所以一台发、一台收。"}
        </p>
      </details>

      {!nativeNfc || !isMobile ? (
        <div className="hint-card" style={{ borderStyle: "dashed" }}>
          <b>桌面端没有 NFC。</b>
          <br />
          可以用模拟数据体验完整流程。
          <button className="btn btn-ghost" style={{ width: "100%", marginTop: 10 }} onClick={onSimulate}>
            模拟收到一张名片
          </button>
        </div>
      ) : null}
    </main>
  );
}

function RecentScreen({
  encounters,
  platforms,
  onOpen,
  onDelete,
  onSimulate,
}: {
  encounters: Encounter[];
  platforms: PlatformInfo[];
  onOpen: (key: string, id?: string) => void;
  onDelete: (id: string) => void;
  onSimulate: () => void;
}) {
  return (
    <main className="screen">
      <div className="screen-head">
        <div>
          <h1>最近碰过</h1>
          <p>{encounters.length} 张名片 · 只保存在本机</p>
        </div>
        <button className="mini-btn" onClick={onSimulate}>
          模拟
        </button>
      </div>

      {encounters.length === 0 ? (
        <Empty icon="◎" title="还没有收到名片">
          去「碰一碰」试试，或用模拟数据先看看效果。
        </Empty>
      ) : (
        encounters.map((e) => (
          <article className="encounter" key={e.id}>
            <Avatar src={e.avatar} name={e.name} />
            <div className="encounter-body">
              <div className="encounter-head">
                <strong>
                  {e.name}
                  {e.verified ? <span className="verified">已验证</span> : null}
                </strong>
                <time>{timeAgo(e.at)}</time>
              </div>
              <p className="encounter-bio">{e.bio || "没有填写介绍"}</p>
              <div className="chips">
                {(e.accounts || []).map((a) => {
                  const p = platformOf(platforms, a.platform);
                  return (
                    <button
                      key={a.platform}
                      className="chip"
                      onClick={() => onOpen(a.platform, a.id)}
                    >
                      <span className="chip-dot" style={{ background: p?.color || "#666" }} />
                      {p?.name || a.platform}
                    </button>
                  );
                })}
                <button className="chip" onClick={() => onDelete(e.id)} style={{ color: "var(--faint)" }}>
                  删除
                </button>
              </div>
            </div>
          </article>
        ))
      )}

      <p className="tiny faint center" style={{ marginTop: 18 }}>
        收到的名片仅存于本机 state.json。
      </p>
    </main>
  );
}

function SettingsScreen({
  state,
  onSaved,
  onEdit,
  onQR,
  onWeChat,
  onClear,
  toast,
}: {
  state: StateView;
  onSaved: () => void;
  onEdit: () => void;
  onQR: () => void;
  onWeChat: () => void;
  onClear: () => void;
  toast: (m: string) => void;
}) {
  const [baseURL, setBaseURL] = useState(state.baseUrl);
  const [wxid, setWxid] = useState(state.profile.wechatId);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const saveBaseURL = async () => {
    setBusy(true);
    try {
      await SocialService.SetBaseURL(baseURL);
      toast("域名已保存");
      onSaved();
    } catch (e) {
      toast(String(e));
    } finally {
      setBusy(false);
    }
  };

  const saveWxid = async () => {
    setBusy(true);
    try {
      await SocialService.SaveProfile({ ...state.profile, wechatId: wxid });
      toast("微信号已保存");
      onSaved();
    } catch (e) {
      toast(String(e));
    } finally {
      setBusy(false);
    }
  };

  const uploadQR = (file: File | undefined) => {
    if (!file) return;
    if (file.size > 1_500_000) {
      toast("图片太大，请换一张小于 1.5MB 的图片");
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        await SocialService.SetWeChatQR(String(reader.result));
        toast("微信二维码已保存");
        onSaved();
      } catch (e) {
        toast(String(e));
      }
    };
    reader.readAsDataURL(file);
  };

  return (
    <main className="screen">
      <div className="screen-head">
        <div>
          <h1>设置</h1>
          <p>本机数据、名片与微信兜底</p>
        </div>
      </div>

      <section className="radar-card" style={{ marginTop: 0 }}>
        <div className="section-title">
          <h3>名片</h3>
          <span>本机</span>
        </div>
        <div className="row" onClick={onEdit} style={{ cursor: "pointer" }}>
          <div>
            <div className="row-label">编辑昵称、简介、兴趣与平台</div>
            <div className="row-sub">当前 {state.profile.accounts?.length || 0} 个平台账号</div>
          </div>
          <span className="p-arrow">›</span>
        </div>
        <div className="row" onClick={onQR} style={{ cursor: "pointer" }}>
          <div>
            <div className="row-label">二维码与分享链接</div>
            <div className="row-sub">对方没装 App 也能打开 H5 名片</div>
          </div>
          <span className="p-arrow">›</span>
        </div>
        <div className="row" onClick={onWeChat} style={{ cursor: "pointer" }}>
          <div>
            <div className="row-label">微信 · 方案 A</div>
            <div className="row-sub">展示二维码 / 打开微信扫一扫</div>
          </div>
          <span className="p-arrow">›</span>
        </div>
      </section>

      <section className="radar-card">
        <div className="section-title">
          <h3>微信兜底</h3>
          <span>无法深链</span>
        </div>
        <div className="field">
          <label>微信号</label>
          <div className="url-box">
            <input
              className="input"
              value={wxid}
              onChange={(e) => setWxid(e.target.value)}
              placeholder="你的微信号"
            />
            <button className="mini-btn" onClick={saveWxid} disabled={busy}>
              保存
            </button>
          </div>
        </div>
        <div className="field" style={{ marginBottom: 0 }}>
          <label>微信个人二维码</label>
          <div className="url-box">
            <button className="btn btn-soft" style={{ flex: 1 }} onClick={() => fileRef.current?.click()}>
              {state.profile.wechatQr ? "更换二维码图片" : "上传二维码图片"}
            </button>
            {state.profile.wechatQr ? (
              <button className="mini-btn" onClick={onWeChat}>
                预览
              </button>
            ) : null}
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => uploadQR(e.target.files?.[0])}
          />
          <p className="tiny faint" style={{ margin: "7px 2px 0" }}>
            在微信「我 → 二维码名片」截图，上传到这里。图片只存本机。
          </p>
        </div>
      </section>

      <section className="radar-card">
        <div className="section-title">
          <h3>H5 名片域名</h3>
          <span>可选</span>
        </div>
        <div className="field" style={{ marginBottom: 0 }}>
          <label>扫码后打开的地址</label>
          <div className="url-box">
            <input
              className="input"
              value={baseURL}
              onChange={(e) => setBaseURL(e.target.value)}
              placeholder="https://your-domain.com/c"
            />
            <button className="mini-btn" onClick={saveBaseURL} disabled={busy}>
              保存
            </button>
          </div>
          <p className="tiny faint" style={{ margin: "7px 2px 0" }}>
            名片数据放在 URL 的 # 片段里，不会发送到服务器。换成你自己的静态站点即可。
          </p>
        </div>
      </section>

      <section className="radar-card">
        <div className="section-title">
          <h3>数据</h3>
          <span>仅本机</span>
        </div>
        <div className="row">
          <div>
            <div className="row-label">最近名片</div>
            <div className="row-sub">{state.encounters?.length || 0} 条记录</div>
          </div>
          <button className="mini-btn" onClick={onClear}>
            清空
          </button>
        </div>
        <div className="row">
          <div>
            <div className="row-label">设备公钥</div>
            <div className="row-sub wrap-anywhere">{state.publicKey.slice(0, 44)}…</div>
          </div>
        </div>
      </section>

      <p className="tiny faint center" style={{ marginTop: 16, lineHeight: 1.8 }}>
        InfoBox 0.1.0 · 名片签名与数据均在本机完成
        <br />
        不采集通讯录、不上传位置、不做后台定位
      </p>
    </main>
  );
}

export default App;
