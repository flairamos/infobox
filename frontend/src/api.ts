// A thin facade over the generated Wails bindings.
//
// When the app runs inside Wails, every call is forwarded to Go. In a plain
// browser (`npm run dev` / static preview) there is no `window.wails`, so this
// module serves an in-memory demo. That makes UI work possible without the
// Android toolchain and keeps the screens usable on desktop.
import * as Real from "../bindings/infobox/internal/service/socialservice";
import type { LinkView, StateView } from "../bindings/infobox/internal/service/models";
import type { Account, Encounter, Profile } from "../bindings/infobox/internal/model/models";
import type { Info as PlatformInfo } from "../bindings/infobox/internal/platform/models";

const HAS_WAILS = typeof window !== "undefined" && !!(window as unknown as { wails?: unknown }).wails;

const PLATFORMS: PlatformInfo[] = [
  { key: "wechat", name: "微信", short: "微", color: "#07C160", kind: "wechat", idLabel: "微信号", hint: "微信不开放个人主页，只能展示二维码或复制微信号" },
  { key: "weibo", name: "微博", short: "博", color: "#E6162D", kind: "deep", idLabel: "数字 UID", hint: "粘贴主页链接，例如 weibo.com/u/1234567890" },
  { key: "douyin", name: "抖音", short: "抖", color: "#FE2C55", kind: "deep", idLabel: "uid / sec_uid", hint: "粘贴主页分享链接；抖音号本身不能直接打开主页" },
  { key: "kuaishou", name: "快手", short: "快", color: "#FF4906", kind: "deep", idLabel: "数字 uid", hint: "粘贴主页分享链接，例如 kuaishou.com/profile/3x..." },
  { key: "x", name: "X", short: "X", color: "#0F1419", kind: "deep", idLabel: "@handle", hint: "粘贴 x.com/yourname 或直接输入 @yourname" },
  { key: "xiaohongshu", name: "小红书", short: "红", color: "#FF2442", kind: "deep", idLabel: "user_id", hint: "粘贴主页分享链接" },
  { key: "bilibili", name: "哔哩哔哩", short: "B", color: "#00A1D6", kind: "deep", idLabel: "数字 mid", hint: "粘贴 space.bilibili.com/123456 链接" },
];

let demo: StateView = demoState();

function demoState(): StateView {
  const profile: Profile = {
    id: "u_demo",
    name: "我的名片",
    bio: "写一句介绍，让别人知道你是谁。",
    avatar: "",
    wechatId: "my_wx_id",
    wechatQr: "",
    tags: [
      { name: "科技", value: 72 },
      { name: "音乐", value: 45 },
      { name: "旅行", value: 64 },
      { name: "运动", value: 38 },
      { name: "美食", value: 56 },
      { name: "职场", value: 68 },
    ],
    accounts: [
      { platform: "wechat", id: "my_wx_id", label: "my_wx_id", verified: false },
      { platform: "weibo", id: "1234567890", label: "uid:1234567890", verified: false },
      { platform: "douyin", id: "MS4wLjABAAAA_demo", label: "抖音", verified: false },
      { platform: "x", id: "yourname", label: "@yourname", verified: false },
    ],
    updatedAt: Math.floor(Date.now() / 1000),
  };
  return {
    profile,
    encounters: [demoEncounter()],
    platforms: PLATFORMS,
    deviceId: "d_demo",
    publicKey: "demo-public-key",
    baseUrl: "https://infobox.app/c",
    isMobile: false,
  };
}

function demoEncounter(): Encounter {
  return {
    id: "e_demo_1",
    name: "林可",
    bio: "做产品，也做咖啡。周末在山上。",
    avatar: "",
    tags: [
      { name: "科技", value: 82 },
      { name: "音乐", value: 63 },
      { name: "旅行", value: 90 },
      { name: "运动", value: 48 },
      { name: "美食", value: 76 },
      { name: "职场", value: 55 },
    ],
    accounts: [
      { platform: "wechat", id: "linke_wx", label: "linke_wx", verified: false },
      { platform: "weibo", id: "1234567890", label: "uid:1234567890", verified: false },
      { platform: "douyin", id: "MS4wLjABAAAA_demo", label: "抖音", verified: true },
      { platform: "kuaishou", id: "3xdemo", label: "3xdemo", verified: false },
      { platform: "x", id: "linke", label: "@linke", verified: false },
    ],
    at: Math.floor(Date.now() / 1000) - 240,
    method: "demo",
    verified: true,
  };
}

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

function build(key: string, id: string): { deep: string; web: string } {
  const enc = encodeURIComponent;
  switch (key) {
    case "weibo":
      return { deep: `sinaweibo://userinfo?uid=${enc(id)}`, web: `https://m.weibo.cn/u/${enc(id)}` };
    case "douyin":
      return { deep: `snssdk1128://user/profile/${enc(id)}`, web: `https://www.douyin.com/user/${enc(id)}` };
    case "kuaishou":
      return { deep: `kwai://profile/${enc(id)}`, web: `https://www.kuaishou.com/profile/${enc(id)}` };
    case "x":
      return { deep: `twitter://user?screen_name=${enc(id.replace(/^@/, ""))}`, web: `https://x.com/${enc(id.replace(/^@/, ""))}` };
    case "xiaohongshu":
      return { deep: `xhsdiscover://user/${enc(id)}`, web: `https://www.xiaohongshu.com/user/profile/${enc(id)}` };
    case "bilibili":
      return { deep: `bilibili://space/${enc(id)}`, web: `https://space.bilibili.com/${enc(id)}` };
    default:
      return { deep: "", web: "" };
  }
}

function linkFor(key: string, id: string): LinkView {
  const info = PLATFORMS.find((p) => p.key === key);
  const { deep, web } = build(key, id);
  return { platform: key, name: info?.name || key, deep, web, id };
}

function parse(key: string, input: string): Account {
  const raw = input.trim();
  const id = (() => {
    switch (key) {
      case "x":
        return raw.replace(/^.*x\.com\//, "").split(/[/?]/)[0].replace(/^@/, "") || raw.replace(/^@/, "");
      case "weibo": {
        const m = raw.match(/\/u\/(\d+)/) || raw.match(/\/(\d{6,})/);
        return m ? m[1] : raw;
      }
      case "douyin": {
        const m = raw.match(/\/user\/([A-Za-z0-9_-]+)/);
        return m ? m[1] : raw;
      }
      case "kuaishou": {
        const m = raw.match(/\/profile\/([A-Za-z0-9_-]+)/);
        return m ? m[1] : raw;
      }
      case "xiaohongshu": {
        const m = raw.match(/\/user\/profile\/([A-Za-z0-9]+)/);
        return m ? m[1] : raw;
      }
      case "bilibili": {
        const m = raw.match(/(\d+)/);
        return m ? m[1] : raw;
      }
      default:
        return raw;
    }
  })();
  return { platform: key, id, label: key === "x" ? `@${id}` : id, verified: false };
}

function toPayload(p: Profile) {
  return {
    v: 1,
    n: p.name,
    b: p.bio,
    t: p.tags || [],
    ac: p.accounts || [],
    ts: Math.floor(Date.now() / 1000),
    pk: "demo",
    sig: "",
  };
}

function b64url(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function unb64url(s: string): string {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  const bin = atob(s);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function b64bytes(s: string): Uint8Array {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  const bin = atob(s);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function gzipB64(s: string): Promise<string> {
  const CS = (window as unknown as { CompressionStream?: new (format: string) => unknown }).CompressionStream;
  if (!CS) return b64url(s);
  const stream = new Blob([s]).stream().pipeThrough(new CS("gzip") as TransformStream);
  const buf = await new Response(stream).arrayBuffer();
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function decodeCard(raw: string): Promise<{ n?: string; b?: string; t?: unknown[]; ac?: Account[] } | null> {
  let s = raw.trim();
  const frag = s.match(/[#&?]d=([^&]+)/);
  if (frag) s = frag[1];
  if (s.startsWith("{")) {
    try {
      return JSON.parse(s);
    } catch {
      return null;
    }
  }
  try {
    if (s.startsWith("z")) {
      const DS = (window as unknown as { DecompressionStream?: new (format: string) => unknown }).DecompressionStream;
      if (!DS) return null;
      const bytes = b64bytes(s.slice(1));
      const stream = new Blob([bytes.buffer as ArrayBuffer]).stream().pipeThrough(new DS("gzip") as TransformStream);
      return JSON.parse(await new Response(stream).text());
    }
    return JSON.parse(unb64url(s));
  } catch {
    return null;
  }
}

// --------------------------------------------------------------------------

export function GetState(): Promise<StateView> {
  return HAS_WAILS ? Real.GetState() : Promise.resolve(clone(demo));
}

export function SaveProfile(p: Profile): Promise<Profile> {
  if (HAS_WAILS) return Real.SaveProfile(p);
  demo.profile = { ...p, updatedAt: Math.floor(Date.now() / 1000) };
  return Promise.resolve(clone(demo.profile));
}

export function ImportAccount(platformKey: string, link: string): Promise<Account> {
  return HAS_WAILS ? Real.ImportAccount(platformKey, link) : Promise.resolve(parse(platformKey, link));
}

export function RemoveAccount(platformKey: string): Promise<Profile> {
  if (HAS_WAILS) return Real.RemoveAccount(platformKey);
  demo.profile.accounts = (demo.profile.accounts || []).filter((a) => a.platform !== platformKey);
  return Promise.resolve(clone(demo.profile));
}

export function AccountLink(platformKey: string): Promise<LinkView> {
  if (HAS_WAILS) return Real.AccountLink(platformKey);
  const acc = (demo.profile.accounts || []).find((a) => a.platform === platformKey);
  if (!acc) return Promise.reject(`还没有绑定 ${platformKey}`);
  return Promise.resolve(linkFor(platformKey, acc.id));
}

export function LinkFor(platformKey: string, id: string): Promise<LinkView> {
  return HAS_WAILS ? Real.LinkFor(platformKey, id) : Promise.resolve(linkFor(platformKey, id));
}

export function OpenAccount(platformKey: string): Promise<string> {
  if (HAS_WAILS) return Real.OpenAccount(platformKey);
  const acc = (demo.profile.accounts || []).find((a) => a.platform === platformKey);
  if (!acc) return Promise.reject(`还没有绑定 ${platformKey}`);
  const { deep, web } = build(platformKey, acc.id);
  if (!deep) return Promise.reject("微信不支持直接打开个人主页");
  window.open(web || deep, "_blank", "noopener");
  return Promise.resolve(web || deep);
}

export function OpenLink(platformKey: string, id: string): Promise<string> {
  if (HAS_WAILS) return Real.OpenLink(platformKey, id);
  const { deep, web } = build(platformKey, id);
  if (!deep) return Promise.reject("微信不支持直接打开个人主页");
  window.open(web || deep, "_blank", "noopener");
  return Promise.resolve(web || deep);
}

export function OpenURL(u: string): Promise<void> {
  if (HAS_WAILS) return Real.OpenURL(u);
  window.open(u, "_blank", "noopener");
  return Promise.resolve();
}

export function BuildNfcPayload(): Promise<string> {
  return HAS_WAILS ? Real.BuildNfcPayload() : Promise.resolve(JSON.stringify(toPayload(demo.profile)));
}

export function BuildQRPayload(): Promise<string> {
  return HAS_WAILS ? Real.BuildQRPayload() : BuildNfcPayload();
}

export function BuildShareURL(): Promise<string> {
  if (HAS_WAILS) return Real.BuildShareURL();
  return gzipB64(JSON.stringify(toPayload(demo.profile))).then((z) => `${demo.baseUrl}#d=z${z}`);
}

export async function IngestCard(raw: string, method: string): Promise<Encounter> {
  if (HAS_WAILS) return Real.IngestCard(raw, method);
  const p = await decodeCard(raw);
  if (!p || !p.n) return Promise.reject("名片解析失败");
  const enc: Encounter = {
    id: `e_${Date.now()}`,
    name: p.n,
    bio: p.b || "",
    avatar: "",
    tags: (p.t || []) as Encounter["tags"],
    accounts: (p.ac || []) as Account[],
    at: Math.floor(Date.now() / 1000),
    method: method || "nfc",
    verified: false,
  };
  demo.encounters = [enc, ...(demo.encounters || [])];
  return Promise.resolve(clone(enc));
}

export function IngestDemo(): Promise<Encounter> {
  if (HAS_WAILS) return Real.IngestDemo();
  demo.encounters = [demoEncounter(), ...(demo.encounters || [])];
  return Promise.resolve(clone(demo.encounters[0]));
}

export function DeleteEncounter(id: string): Promise<void> {
  if (HAS_WAILS) return Real.DeleteEncounter(id);
  demo.encounters = (demo.encounters || []).filter((e) => e.id !== id);
  return Promise.resolve();
}

export function ClearEncounters(): Promise<void> {
  if (HAS_WAILS) return Real.ClearEncounters();
  demo.encounters = [];
  return Promise.resolve();
}

export function SetBaseURL(u: string): Promise<void> {
  if (HAS_WAILS) return Real.SetBaseURL(u);
  demo.baseUrl = u;
  return Promise.resolve();
}

export function SetWeChatQR(dataURL: string): Promise<Profile> {
  if (HAS_WAILS) return Real.SetWeChatQR(dataURL);
  demo.profile.wechatQr = dataURL;
  return Promise.resolve(clone(demo.profile));
}

export function OpenWeChatScanner(): Promise<void> {
  if (HAS_WAILS) return Real.OpenWeChatScanner();
  window.open("https://weixin.qq.com/", "_blank", "noopener");
  return Promise.resolve();
}
