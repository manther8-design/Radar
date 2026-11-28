"use client";

import React from "react";
import { useAlertStore } from "@/lib/store/alertStore";

export default function PreWaveBanner() {
  const pre = useAlertStore((s) => s.livePreWave);
  if (!pre.armed || pre.side === "none") return null;
  return (
    <div className={`wave-arm-banner bias-${pre.side}`} role="alert" aria-live="assertive">
      <span className="wave-arm-pulse" aria-hidden />
      <strong>Pre-Wave · {pre.label}</strong>
      <em>{pre.summary}</em>
    </div>
  );
}
