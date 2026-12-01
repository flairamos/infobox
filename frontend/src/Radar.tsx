import { useId } from "react";
import type { TagScore } from "../bindings/infobox/internal/model/models";

type Props = {
  tags: TagScore[] | null | undefined;
  compare?: TagScore[] | null;
  size?: number;
};

const AXES = 6;

function pad(tags: TagScore[] | null | undefined): TagScore[] {
  const base = (tags || []).slice(0, AXES);
  while (base.length < AXES) base.push({ name: "", value: 0 });
  return base;
}

function point(cx: number, cy: number, r: number, i: number, value: number) {
  const angle = -Math.PI / 2 + (i * Math.PI * 2) / AXES;
  const d = (r * Math.max(0, Math.min(100, value))) / 100;
  return [cx + Math.cos(angle) * d, cy + Math.sin(angle) * d] as const;
}

function polygon(cx: number, cy: number, r: number, values: number[]) {
  return values
    .map((v, i) => {
      const [x, y] = point(cx, cy, r, i, v);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
}

export default function Radar({ tags, compare, size = 280 }: Props) {
  const id = useId().replace(/:/g, "");
  const cx = size / 2;
  const cy = size / 2;
  const r = size * 0.34;
  const rows = pad(tags);
  const values = rows.map((t) => t.value);
  const compareValues = compare ? pad(compare).map((t) => t.value) : null;

  return (
    <svg className="radar-svg" viewBox={`0 0 ${size} ${size}`} role="img" aria-label="兴趣雷达图">
      <defs>
        <linearGradient id={`fill-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#a78bfa" stopOpacity="0.55" />
          <stop offset="100%" stopColor="#22d3ee" stopOpacity="0.18" />
        </linearGradient>
      </defs>

      {[0.25, 0.5, 0.75, 1].map((level) => (
        <polygon
          key={level}
          points={polygon(cx, cy, r, Array(AXES).fill(level * 100))}
          fill="none"
          stroke="rgba(255,255,255,0.09)"
          strokeWidth="1"
        />
      ))}

      {rows.map((_, i) => {
        const [x, y] = point(cx, cy, r, i, 100);
        return (
          <line
            key={i}
            x1={cx}
            y1={cy}
            x2={x}
            y2={y}
            stroke="rgba(255,255,255,0.08)"
            strokeWidth="1"
          />
        );
      })}

      {compareValues ? (
        <polygon
          points={polygon(cx, cy, r, compareValues)}
          fill="rgba(34,211,238,0.10)"
          stroke="rgba(34,211,238,0.75)"
          strokeWidth="1.5"
          strokeDasharray="4 4"
        />
      ) : null}

      <polygon
        points={polygon(cx, cy, r, values)}
        fill={`url(#fill-${id})`}
        stroke="#a78bfa"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />

      {rows.map((t, i) => {
        const [x, y] = point(cx, cy, r, i, t.value);
        if (!t.name) return null;
        return <circle key={`d-${i}`} cx={x} cy={y} r="2.4" fill="#e9d5ff" />;
      })}

      {rows.map((t, i) => {
        const angle = -Math.PI / 2 + (i * Math.PI * 2) / AXES;
        const lx = cx + Math.cos(angle) * (r + 20);
        const ly = cy + Math.sin(angle) * (r + 20);
        const anchor = Math.abs(Math.cos(angle)) < 0.2 ? "middle" : Math.cos(angle) > 0 ? "start" : "end";
        return (
          <text
            key={`l-${i}`}
            className="radar-label"
            x={lx}
            y={ly + 3.5}
            textAnchor={anchor}
          >
            {t.name || "—"}
          </text>
        );
      })}
    </svg>
  );
}
