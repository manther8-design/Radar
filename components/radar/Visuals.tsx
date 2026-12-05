"use client";
/**
 * Small visual primitives for the "command center" look (v4.6):
 * conviction ring, sparkline, stop→target bar, progress-to-trigger bar.
 * Pure presentation — no store access, no logic.
 */
import * as React from "react";

/** Circular conviction gauge (0–100). Gold ≥ 70, amber ≥ 55, grey below. */
export function Ring({ value, size = 54, label }: { value: number; size?: number; label?: string }) {
  const v = Math.max(0, Math.min(100, value));
  const r = (size - 6) / 2;
  const c = 2 * Math.PI * r;
  const tone = v >= 70 ? "var(--gd-gold)" : v >= 55 ? "var(--gd-amber)" : "var(--gd-dim)";
  return (
    <span className="gd-ring" style={{ width: size, height: size }} title={label ?? `قوة الفرصة ${Math.round(v)}/100`}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--gd-line)" strokeWidth="4" />
        <circle
          cx={size / 2} cy={size / 2} r={r} fill="none" stroke={tone} strokeWidth="4" strokeLinecap="round"
          strokeDasharray={`${(v / 100) * c} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      <b className="num">{Math.round(v)}</b>
    </span>
  );
}

/** Minimal sparkline. Colour follows the direction of the series (last vs first). */
export function Spark({ data, width = 120, height = 32, tone }: { data: number[]; width?: number; height?: number; tone?: "up" | "down" | "gold" }) {
  const pts = data.filter((x) => Number.isFinite(x));
  if (pts.length < 2) return <svg className="gd-spark is-empty" width={width} height={height} aria-hidden><line x1="0" y1={height / 2} x2={width} y2={height / 2} /></svg>;
  const lo = Math.min(...pts), hi = Math.max(...pts), span = hi - lo || 1;
  const step = width / (pts.length - 1);
  const xy = pts.map((p, i) => [i * step, height - 3 - ((p - lo) / span) * (height - 6)] as const);
  const d = xy.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const dir = tone ?? (pts[pts.length - 1] >= pts[0] ? "up" : "down");
  const last = xy[xy.length - 1];
  return (
    <svg className={`gd-spark gd-spark-${dir}`} width={width} height={height} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden>
      <path d={`${d} L${width},${height} L0,${height} Z`} className="gd-spark-fill" />
      <path d={d} className="gd-spark-line" />
      <circle cx={last[0]} cy={last[1]} r="2.4" className="gd-spark-dot" />
    </svg>
  );
}

/** Stop (left, red) → entry (centre) → target (right, green), filled to the live position. p ∈ [−1, 1]. */
export function StopTargetBar({ p }: { p: number | null }) {
  const v = p === null ? 0 : Math.max(-1, Math.min(1, p));
  const w = Math.abs(v) * 50;
  return (
    <span className="gd-st" title="من الوقف إلى الهدف">
      <i className={v >= 0 ? "up" : "dn"} style={v >= 0 ? { insetInlineStart: "50%", width: `${w}%` } : { insetInlineEnd: "50%", width: `${w}%` }} />
      <em />
    </span>
  );
}

/** 0–1 progress bar (gold), e.g. how close the underlying is to the entry trigger. */
export function Progress({ value }: { value: number }) {
  const v = Math.max(0, Math.min(1, value));
  return <span className="gd-prog"><i style={{ width: `${Math.max(4, v * 100)}%` }} /></span>;
}

/** Confirmation dots: filled gold for each passed check. */
export function Dots({ ok, total }: { ok: number; total: number }) {
  return (
    <span className="gd-dots" title={`${ok} من ${total} تأكيدات`}>
      {Array.from({ length: total }, (_, i) => <i key={i} className={i < ok ? "on" : ""} />)}
    </span>
  );
}
