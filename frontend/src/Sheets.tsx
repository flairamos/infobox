import { useEffect, useMemo, useState } from "react";
import QRCode from "qrcode";
import type { Profile, TagScore } from "../bindings/infobox/internal/model/models";
import type { Info as PlatformInfo } from "../bindings/infobox/internal/platform/models";
import * as SocialService from "./api";
import { copyText } from "./clipboard";
import { Sheet, PlatformIcon } from "./ui";

const DEFAULT_TAGS = ["科技", "音乐", "旅行", "运动", "美食", "职场"];

function normalizeTags(tags: TagScore[] | null | undefined): TagScore[] {
  const out = [...(tags || [])];
  for (let i = 0; i < 6; i++) {
    if (!out[i]) out[i] = { name: DEFAULT_TAGS[i], value: 50 };
  }
  return out.slice(0, 6);
}

export function EditSheet({
  open,
  profile,
  platforms,
  onClose,
  onSaved,
  toast,
}: {
  open: boolean;
  profile: Profile;
  platforms: PlatformInfo[];
  onClose: () => void;
  onSaved: (p: Profile) => void;
  toast: (m: string) => void;
}) {
  const [draft, setDraft] = useState<Profile>(profile);
  const [pkey, setPkey] = useState("weibo");
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setDraft({ ...profile, tags: normalizeTags(profile.tags), accounts: [...(profile.accounts || [])] });
    setMsg("");
    setLink("");
  }, [open, profile]);

  const tags = normalizeTags(draft.tags);
  const accounts = draft.accounts || [];
  const info = platforms.find((p) => p.key === pkey);

  const setTag = (i: number, value: number) => {
    const next = normalizeTags(draft.tags);
    next[i] = { ...next[i], value };
    setDraft({ ...draft, tags: next });
  };

  const doImport = async () => {
    if (!link.trim()) {
      setMsg("先粘贴主页分享链接，或直接输入账号 ID");
      return;
    }
    setBusy(true);
    setMsg("");
    try {
      const acc = await SocialService.ImportAccount(pkey, link);
      const next = [...accounts.filter((a) => a.platform !== acc.platform), acc];
      setDraft({ ...draft, accounts: next });
      setLink("");
      setMsg(`已解析 ${info?.name || pkey}：${acc.label || acc.id}`);
    } catch (e) {
      setMsg(String(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = (key: string) => {
    setDraft({ ...draft, accounts: accounts.filter((a) => a.platform !== key) });
  };

  const save = async () => {
    setSaving(true);
    setMsg("");
    try {
      const saved = await SocialService.SaveProfile({
        ...draft,
        tags,
        accounts,
      });
      onSaved(saved);
      toast("名片已保存");
      onClose();
    } catch (e) {
      setMsg(String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet open={open} title="编辑名片" onClose={onClose}>
      <div className="field">
        <label>昵称</label>
        <input
          className="input"
          value={draft.name}
          maxLength={40}
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          placeholder="你的名字"
        />
      </div>
      <div className="field">
        <label>一句话介绍</label>
        <textarea
          className="textarea"
          value={draft.bio}
          maxLength={200}
          onChange={(e) => setDraft({ ...draft, bio: e.target.value })}
          placeholder="让别人一眼知道你是谁"
        />
      </div>

      <div className="field">
        <label>
          兴趣雷达 <b>拖动调整</b>
        </label>
        <div className="tag-editor">
          {tags.map((t, i) => (
            <div className="tag-row" key={t.name + i}>
              <span>{t.name}</span>
              <input
                type="range"
                min={0}
                max={100}
                value={t.value}
                onChange={(e) => setTag(i, Number(e.target.value))}
              />
              <b>{t.value}</b>
            </div>
          ))}
        </div>
      </div>

      <div className="field">
        <label>
          平台账号 <b>{accounts.length} 个</b>
        </label>
        {accounts.length === 0 ? (
          <p className="tiny faint" style={{ margin: "4px 2px 10px" }}>
            还没有绑定账号。至少绑定一个，别人碰一碰后才有内容可看。
          </p>
        ) : null}
        {accounts.map((a) => {
          const p = platforms.find((x) => x.key === a.platform);
          return (
            <div className="account-row" key={a.platform}>
              <PlatformIcon info={p} />
              <div className="p-meta">
                <strong>{p?.name || a.platform}</strong>
                <span className="wrap-anywhere">{a.label || a.id}</span>
              </div>
              <button className="mini-btn" onClick={() => remove(a.platform)}>
                移除
              </button>
            </div>
          );
        })}
      </div>

      <div className="field" style={{ marginTop: 16 }}>
        <label>
          添加 / 更新账号 <b>{info?.idLabel}</b>
        </label>
        <div className="url-box" style={{ marginBottom: 8 }}>
          <select
            className="input"
            value={pkey}
            onChange={(e) => {
              setPkey(e.target.value);
              setMsg("");
              setLink("");
            }}
          >
            {platforms.map((p) => (
              <option key={p.key} value={p.key}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
        <input
          className="input"
          value={link}
          onChange={(e) => setLink(e.target.value)}
          placeholder={
            pkey === "wechat"
              ? "微信号，或微信二维码链接"
              : "粘贴主页分享链接，或直接输入 ID"
          }
          onKeyDown={(e) => {
            if (e.key === "Enter") doImport();
          }}
        />
        <p className="tiny faint" style={{ margin: "7px 2px 10px" }}>
          {info?.hint || "在对应 App 里打开你的主页 → 分享 → 复制链接，粘贴到这里。"}
        </p>
        <button className="btn btn-soft" style={{ width: "100%" }} onClick={doImport} disabled={busy}>
          {busy ? "解析中…" : "解析并绑定"}
        </button>
        {msg ? (
          <p className="tiny wrap-anywhere" style={{ margin: "10px 2px 0", color: "var(--muted)" }}>
            {msg}
          </p>
        ) : null}
      </div>

      <button className="btn btn-primary" style={{ width: "100%", marginTop: 6 }} onClick={save} disabled={saving}>
        {saving ? "保存中…" : "保存名片"}
      </button>
    </Sheet>
  );
}

export function QRSheet({
  open,
  profile,
  onClose,
  onOpenWeChat,
  toast,
}: {
  open: boolean;
  profile: Profile;
  onClose: () => void;
  onOpenWeChat: () => void;
  toast: (m: string) => void;
}) {
  const [mode, setMode] = useState<"card" | "wechat">("card");
  const [url, setUrl] = useState("");
  const [qr, setQr] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setMode("card");
    setError("");
    SocialService.BuildShareURL()
      .then(async (u) => {
        setUrl(u);
        setQr(
          await QRCode.toDataURL(u, {
            width: 720,
            margin: 1,
            errorCorrectionLevel: "M",
            color: { dark: "#0f172a", light: "#ffffff" },
          }),
        );
      })
      .catch((e) => setError(String(e)));
  }, [open, profile.updatedAt]);

  const copy = async () => {
    const ok = await copyText(url);
    toast(ok ? "链接已复制" : "复制失败，请长按选择");
  };

  return (
    <Sheet open={open} title="二维码" onClose={onClose}>
      <div className="mode-switch" style={{ marginTop: 0 }}>
        <button className={mode === "card" ? "on" : ""} onClick={() => setMode("card")}>
          名片二维码
        </button>
        <button className={mode === "wechat" ? "on" : ""} onClick={() => setMode("wechat")}>
          微信二维码
        </button>
      </div>

      {mode === "card" ? (
        <>
          <div className="qr-box">
            {qr ? <img src={qr} alt="名片二维码" /> : <p className="muted">正在生成…</p>}
          </div>
          <p className="qr-caption">
            对方用系统相机或浏览器扫码，即可打开你的 H5 名片。
            <br />
            未安装 InfoBox 也能查看。
          </p>
          <div className="url-box">
            <input className="input" readOnly value={url} />
            <button className="mini-btn" onClick={copy}>
              复制
            </button>
          </div>
          {url.includes("infobox.app") ? (
            <p className="tiny" style={{ color: "var(--amber)", marginTop: 8 }}>
              当前是占位域名，扫码会打不开。请先到「设置 → H5 名片域名」换成你自己的地址。
            </p>
          ) : null}
          {error ? <p className="tiny" style={{ color: "var(--pink)" }}>{error}</p> : null}
        </>
      ) : (
        <>
          {profile.wechatQr ? (
            <div className="qr-box">
              <img src={profile.wechatQr} alt="微信二维码" />
            </div>
          ) : (
            <div className="hint-card" style={{ marginBottom: 12 }}>
              还没有上传微信二维码。去「设置 → 微信二维码」上传一张，碰一碰时对方就能直接扫。
            </div>
          )}
          <p className="qr-caption">
            微信不开放个人主页接口。让对方打开微信「扫一扫」，扫这张码即可添加。
          </p>
          <button className="btn btn-primary" style={{ width: "100%" }} onClick={onOpenWeChat}>
            打开微信扫一扫
          </button>
        </>
      )}
    </Sheet>
  );
}

export function WeChatSheet({
  open,
  profile,
  onClose,
  onOpenSettings,
  toast,
}: {
  open: boolean;
  profile: Profile;
  onClose: () => void;
  onOpenSettings: () => void;
  toast: (m: string) => void;
}) {
  const wxid = useMemo(() => profile.wechatId || "", [profile.wechatId]);

  const copy = async () => {
    if (!wxid) {
      toast("还没有填写微信号");
      return;
    }
    const ok = await copyText(wxid);
    toast(ok ? `已复制微信号 ${wxid}` : "复制失败");
  };

  const scan = async () => {
    try {
      await SocialService.OpenWeChatScanner();
    } catch (e) {
      toast(String(e));
    }
  };

  return (
    <Sheet open={open} title="微信 · 方案 A" onClose={onClose}>
      {profile.wechatQr ? (
        <div className="qr-box">
          <img src={profile.wechatQr} alt="我的微信二维码" />
        </div>
      ) : (
        <div className="hint-card" style={{ marginTop: 0 }}>
          还没有上传微信二维码。上传后，对方只需打开微信扫一扫，扫你屏幕上的码即可添加。
        </div>
      )}

      <p className="qr-caption">
        微信没有开放个人主页。这里只做两件事：<br />
        展示你的二维码，或把微信号复制给对方。
      </p>

      <div className="hero-actions">
        <button className="btn btn-primary" onClick={scan}>
          打开微信扫一扫
        </button>
        <button className="btn btn-soft" onClick={copy}>
          复制微信号
        </button>
      </div>

      {wxid ? (
        <p className="tiny faint center mt16">微信号：{wxid}</p>
      ) : (
        <button className="btn btn-ghost" style={{ width: "100%", marginTop: 12 }} onClick={onOpenSettings}>
          去设置微信号 / 上传二维码
        </button>
      )}
    </Sheet>
  );
}


