import type { ReactNode } from "react";

export type UiPlatform = {
  key: string;
  name: string;
  short: string;
  color: string;
  kind: string;
  idLabel: string;
  hint: string;
};

export function Avatar({
  src,
  name,
  size = "normal",
}: {
  src?: string;
  name?: string;
  size?: "normal" | "large";
}) {
  const initial = (name || "?").trim().slice(0, 1).toUpperCase();
  return (
    <div className={`avatar${size === "large" ? " avatar-large" : ""}`}>
      {src ? <img src={src} alt="" /> : <span>{initial}</span>}
    </div>
  );
}

export function PlatformIcon({ info }: { info?: UiPlatform }) {
  if (!info) return <div className="p-icon" style={{ background: "#333" }}>?</div>;
  return (
    <div className="p-icon" style={{ background: info.color }}>
      {info.short}
    </div>
  );
}

export function Sheet({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  if (!open) return null;
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-handle" />
        <div className="sheet-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="关闭">
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Empty({
  icon,
  title,
  children,
}: {
  icon: string;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="empty">
      <div className="empty-icon">{icon}</div>
      <strong>{title}</strong>
      {children ? <p>{children}</p> : null}
    </div>
  );
}

export function timeAgo(ts: number): string {
  const diff = Math.max(0, Date.now() / 1000 - ts);
  if (diff < 60) return "刚刚";
  if (diff < 3600) return `${Math.floor(diff / 60)} 分钟前`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} 小时前`;
  if (diff < 86400 * 7) return `${Math.floor(diff / 86400)} 天前`;
  return new Date(ts * 1000).toLocaleDateString();
}
