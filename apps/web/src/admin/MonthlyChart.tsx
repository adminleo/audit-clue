import { useState } from "react";
import type { AdminMonthly } from "@audit-clue/contracts";
import { count, niceStep } from "./format.ts";

const W = 960;
const H = 300;
const PAD = { top: 16, right: 12, bottom: 28, left: 52 };
const PALETTE = [
  "#4e79a7",
  "#f28e2b",
  "#e15759",
  "#76b7b2",
  "#59a14f",
  "#edc948",
  "#b07aa1",
  "#ff9da7",
  "#9c755f",
  "#bab0ac",
  "#2f4b7c",
  "#a05195",
];

/** Entries per month stacked by ledger source. Click a legend item to isolate that source. */
export function MonthlyChart({ rows }: { rows: AdminMonthly[] }) {
  const [only, setOnly] = useState<string | null>(null);
  const months = [...new Set(rows.map((r) => r.month))].sort();
  const sources = [...new Set(rows.map((r) => r.source))].sort();
  const color = new Map(sources.map((s, i) => [s, PALETTE[i % PALETTE.length]!]));
  const value = new Map(rows.map((r) => [`${r.month}|${r.source}`, r.entries]));
  const shown = only ? [only] : sources;
  const totals = months.map((m) => shown.reduce((sum, s) => sum + (value.get(`${m}|${s}`) ?? 0), 0));
  const step = niceStep(Math.max(0, ...totals));
  const top = Math.ceil(Math.max(1, ...totals) / step) * step;

  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const slot = plotW / Math.max(months.length, 1);
  const barW = slot * 0.72;
  const y = (n: number) => PAD.top + plotH - (n / top) * plotH;
  const firstYear = months[0]?.slice(0, 4);
  const afterYearEnd = months.findIndex((m) => m.slice(0, 4) !== firstYear);

  return (
    <figure className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Ledger entries per month by source">
        {afterYearEnd > 0 && (
          <g>
            <rect
              x={PAD.left + afterYearEnd * slot}
              y={PAD.top}
              width={(months.length - afterYearEnd) * slot}
              height={plotH}
              className="band"
            />
            <text x={PAD.left + afterYearEnd * slot + 6} y={PAD.top + 14} className="band-label">
              after year end
            </text>
          </g>
        )}
        {Array.from({ length: top / step + 1 }, (_, i) => i * step).map((t) => (
          <g key={t}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} className="grid" />
            <text x={PAD.left - 8} y={y(t) + 4} textAnchor="end" className="tick">
              {count(t)}
            </text>
          </g>
        ))}
        {months.map((m, i) => {
          const x = PAD.left + i * slot + (slot - barW) / 2;
          let base = 0;
          return (
            <g key={m}>
              {shown.map((s) => {
                const n = value.get(`${m}|${s}`) ?? 0;
                if (!n) return null;
                const rect = (
                  <rect key={s} x={x} y={y(base + n)} width={barW} height={y(base) - y(base + n)} fill={color.get(s)}>
                    <title>
                      {m} · {s}: {count(n)} entries
                    </title>
                  </rect>
                );
                base += n;
                return rect;
              })}
              <text x={x + barW / 2} y={H - 8} textAnchor="middle" className="tick">
                {m}
              </text>
            </g>
          );
        })}
      </svg>
      <figcaption className="legend">
        {sources.map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={only === s}
            className={only && only !== s ? "dim" : undefined}
            onClick={() => setOnly(only === s ? null : s)}
          >
            <span className="swatch" style={{ background: color.get(s) }} />
            {s}
          </button>
        ))}
      </figcaption>
    </figure>
  );
}
