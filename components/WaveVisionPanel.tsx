"use client";

import React from "react";
import { useAlertStore } from "@/lib/store/alertStore";
import { useSessionStore } from "@/lib/session/SessionContext";
import { Icon } from "@/components/ui/Icons";
import { Panel } from "@/components/ui/Primitives";
import type { WaveSignalMark } from "@/lib/engine/waveVision";

type VisionSignal = WaveSignalMark;

/** Collapse consecutive identical signals (same tag, side and reason) into one row "×N". */
function groupSignals(signals: VisionSignal[]): Array<{ s: VisionSignal; n: number; maxAggr: number }> {
  const out: Array<{ s: VisionSignal; n: number; maxAggr: number }> = [];
  for (const s of signals) {
    const last = out[out.length - 1];
    if (last && last.s.tag === s.tag && last.s.side === s.side && last.s.reason === s.reason) {
      last.n += 1;
      last.maxAggr = Math.max(last.maxAggr, s.aggression);
    } else out.push({ s, n: 1, maxAggr: s.aggression });
  }
  return out;
}

export default function WaveVisionPanel({ large = false }: { large?: boolean }) {
  const vision = useAlertStore((s) => s.liveWaveVision);
  const symbol = useSessionStore((s) => s.symbol);
  const biasAr =
    vision.bias === "bullish" ? "صاعد" : vision.bias === "bearish" ? "هابط" : "عرضي";

  return (
    <Panel
      title="Wave Vision"
      icon={<Icon.Pulse />}
      subtitle={`${symbol} · انحياز ونبض الموجة`}
      className={`wave-vision-panel bias-${vision.bias}${large ? " is-large" : ""}`}
    >
      <div className="wave-engine-body">
        <div className="we-hero">
          <span className="we-pill warm">
            {biasAr} <bdi>{vision.biasScore}%</bdi>
          </span>
          <span className="we-meta">نبض <bdi>{vision.pulse}</bdi> · ثقة <bdi>{vision.confidence}%</bdi></span>
        </div>
        <p className="we-summary">{vision.summary}</p>
        <div className="we-meter">
          <div style={{ width: `${vision.biasScore}%` }} />
        </div>
        {vision.fresh && (
          <div className={`we-fresh side-${vision.fresh.side}`}>
            <strong>
              {vision.fresh.side === "buy" ? "شراء" : "بيع"} · <bdi dir="ltr">{vision.fresh.tag}</bdi>
            </strong>
            <em>
              {vision.fresh.reason} · توافق <bdi>{vision.fresh.confluence}%</bdi> · عنف <bdi>{vision.fresh.aggression}</bdi>
            </em>
          </div>
        )}
        <ul className="we-factors">
          {groupSignals(vision.signals).slice(0, 4).map(({ s, n, maxAggr }, i) => (
            <li key={`${s.tag}-${s.index}-${i}`}>
              <span>
                <bdi dir="ltr">{s.tag}</bdi> · {s.reason}
                {n > 1 ? <em className="we-times">×{n}</em> : null}
                <small>
                  توافق <bdi>{s.confluence}%</bdi> · عنف <bdi>{n > 1 ? `حتى ${maxAggr}` : s.aggression}</bdi>
                </small>
              </span>
              <b className={s.side === "buy" ? "tone-buy" : "tone-sell"}>
                {s.side === "buy" ? "↑" : "↓"}
              </b>
            </li>
          ))}
        </ul>
      </div>
    </Panel>
  );
}
