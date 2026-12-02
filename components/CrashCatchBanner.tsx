"use client";

import React from "react";
import { useAlertStore } from "@/lib/store/alertStore";

export default function CrashCatchBanner() {
  const crash = useAlertStore((s) => s.liveCrashCatch);
  if (!crash.armed || crash.side === "none") return null;
  return (
    <div className={`wave-arm-banner bias-${crash.side}`} role="alert" aria-live="assertive">
      <span className="wave-arm-pulse" aria-hidden />
      <strong>Crash Catch · {crash.label}</strong>
      <em>{crash.summary}</em>
    </div>
  );
}
