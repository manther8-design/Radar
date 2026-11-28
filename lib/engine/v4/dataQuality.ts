// ============================================================
// DATA HUB QUALITY, MARKET SESSION (9 US WINDOWS) & SYSTEM WATCHDOG
// Separates Data Confidence (0-100) from Signal Strength,
// tracks latency/disconnections/staleness, and reports Healthy/Degraded/Failure.
// ============================================================

export type MarketSessionWindow =
  | "PRE_MARKET"
  | "OPEN_AUCTION"
  | "OPEN_5M"
  | "OPEN_15M"
  | "MORNING"
  | "MIDDAY"
  | "POWER_HOUR"
  | "CLOSING"
  | "AFTER_HOURS"
  | "CLOSED";

export interface MarketSessionInfo {
  window: MarketSessionWindow;
  labelAr: string;
  labelEn: string;
  etClock: string;
  liquidityProfile: "LOW" | "MODERATE" | "HIGH" | "PEAK";
  cautionAr: string;
}

export function detectUsMarketSession(date = new Date()): MarketSessionInfo {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(date);

  const weekday = parts.find((p) => p.type === "weekday")?.value ?? "Mon";
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  const second = Number(parts.find((p) => p.type === "second")?.value ?? 0);
  const etClock = `${weekday} ${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:${String(second).padStart(2, "0")} ET`;

  if (weekday === "Sat" || weekday === "Sun") {
    return {
      window: "CLOSED",
      labelAr: "السوق مغلق (عطلة)",
      labelEn: "Market Closed (Weekend)",
      etClock,
      liquidityProfile: "LOW",
      cautionAr: "السوق مغلق — القراءات من آخر جلسة تاريخية.",
    };
  }

  const mins = hour * 60 + minute;
  if (mins >= 4 * 60 && mins < 9 * 60 + 25) {
    return {
      window: "PRE_MARKET",
      labelAr: "بريماركت (Pre-Market)",
      labelEn: "Pre-Market",
      etClock,
      liquidityProfile: "LOW",
      cautionAr: "سيولة ممتدة أضعف وسبريد أوسع — قارن الحجم بمعدل البريماركت وليس الافتتاح.",
    };
  }
  if (mins >= 9 * 60 + 25 && mins < 9 * 60 + 30) {
    return {
      window: "OPEN_AUCTION",
      labelAr: "مزاد الافتتاح",
      labelEn: "Opening Auction",
      etClock,
      liquidityProfile: "MODERATE",
      cautionAr: "مزاد الافتتاح — تجنب المطاردة قبل استقرار أول 5 دقائق.",
    };
  }
  if (mins >= 9 * 60 + 30 && mins < 9 * 60 + 35) {
    return {
      window: "OPEN_5M",
      labelAr: "أول 5 دقائق",
      labelEn: "Opening 5 Minutes",
      etClock,
      liquidityProfile: "PEAK",
      cautionAr: "تذبذب وحجم افتتاحي عالٍ جداً — اختراقات كاذبة شائعة.",
    };
  }
  if (mins >= 9 * 60 + 35 && mins < 9 * 60 + 45) {
    return {
      window: "OPEN_15M",
      labelAr: "أول 15 دقيقة",
      labelEn: "Opening 15 Minutes",
      etClock,
      liquidityProfile: "PEAK",
      cautionAr: "تكوّن نطاق الافتتاح (Opening Range) وتأكيد السيولة الأولى.",
    };
  }
  if (mins >= 9 * 60 + 45 && mins < 11 * 60 + 30) {
    return {
      window: "MORNING",
      labelAr: "الجلسة الصباحية",
      labelEn: "Morning Session",
      etClock,
      liquidityProfile: "HIGH",
      cautionAr: "أفضل فترة لاكتشاف الاتجاه المؤسسي والاختراقات الحقيقية.",
    };
  }
  if (mins >= 11 * 60 + 30 && mins < 14 * 60 + 45) {
    return {
      window: "MIDDAY",
      labelAr: "منتصف الجلسة (Midday)",
      labelEn: "Midday Session",
      etClock,
      liquidityProfile: "MODERATE",
      cautionAr: "هدوء نسبي — مثالي لرصد التجميع الهادئ وتجنب الاختراقات الضعيفة.",
    };
  }
  if (mins >= 14 * 60 + 45 && mins < 15 * 60 + 50) {
    return {
      window: "POWER_HOUR",
      labelAr: "ساعة القوة (Power Hour)",
      labelEn: "Power Hour",
      etClock,
      liquidityProfile: "HIGH",
      cautionAr: "عودة السيولة المؤسسية وإعادة التمركز قبل الإغلاق.",
    };
  }
  if (mins >= 15 * 60 + 50 && mins < 16 * 60) {
    return {
      window: "CLOSING",
      labelAr: "الإغلاق (Closing)",
      labelEn: "Closing Auction",
      etClock,
      liquidityProfile: "PEAK",
      cautionAr: "تدفقات إغلاق الصناديق — تذبذب سريع قبل الجرس.",
    };
  }
  if (mins >= 16 * 60 && mins < 20 * 60) {
    return {
      window: "AFTER_HOURS",
      labelAr: "بعد الإغلاق (After-Hours)",
      labelEn: "After-Hours",
      etClock,
      liquidityProfile: "LOW",
      cautionAr: "تداول ممتد — السيولة منخفضة والسبريد واسع.",
    };
  }
  return {
    window: "CLOSED",
    labelAr: "خارج ساعات التداول",
    labelEn: "Market Closed",
    etClock,
    liquidityProfile: "LOW",
    cautionAr: "السوق مغلق حالياً — التحليل تاريخي حتى فتح البريماركت.",
  };
}

export type DataFeedMode = "LIVE" | "DELAYED" | "HISTORICAL";

export interface DataConfidenceInput {
  provider: string;
  feedMode: DataFeedMode;
  hasRealTrades: boolean;
  hasRealQuotes: boolean;
  hasL2: boolean;
  quoteClassifiedPct: number; // 0..100
  unknownTradePct: number;    // 0..100
  latencyMs: number | null;
  barCount: number;
  expectedBars: number;
  staleAgeMs: number;
  recentErrorCount: number;
  duplicateCount?: number;
}

export interface DataConfidenceReport {
  score: number; // 0..100 — completely separate from Signal Strength
  tier: "HIGH" | "MEDIUM" | "LIMITED" | "LOW";
  feedMode: DataFeedMode;
  provider: string;
  quoteClassifiedPct: number;
  latencyMs: number | null;
  summaryAr: string;
  summaryEn: string;
  warningsAr: string[];
}

function clamp(v: number, lo = 0, hi = 100): number {
  return Math.max(lo, Math.min(hi, v));
}

export function evaluateDataConfidence(input: DataConfidenceInput): DataConfidenceReport {
  const warningsAr: string[] = [];

  // Base score strictly reflects data layer richness (no fake boosts)
  let score = 25;
  if (input.hasRealTrades && input.hasRealQuotes) {
    score = 78 + (input.hasL2 ? 12 : 0) + (input.quoteClassifiedPct / 100) * 10;
  } else if (input.hasRealTrades) {
    score = 62 + ((100 - input.unknownTradePct) / 100) * 14;
    warningsAr.push("صفقات حقيقية بدون Quotes لحظية كاملة (الاعتماد جزئياً على Tick Rule)");
  } else {
    score = input.barCount >= 60 ? 52 : input.barCount >= 25 ? 44 : 30;
    warningsAr.push("شموع OHLCV فقط — لا يتوفر Time & Sales ولا دفتر أوامر L2");
  }

  if (input.feedMode === "DELAYED") {
    score -= 8;
    warningsAr.push("تغذية بيانات متأخرة (Delayed)");
  } else if (input.feedMode === "HISTORICAL") {
    score -= 10;
    warningsAr.push("بيانات تاريخية / السوق مغلق");
  }

  if (input.latencyMs !== null) {
    if (input.latencyMs > 3000) {
      score -= 14;
      warningsAr.push(`تأخير مرتفع في الاستجابة (${Math.round(input.latencyMs)}ms)`);
    } else if (input.latencyMs > 1200) {
      score -= 6;
    }
  }

  if (input.staleAgeMs > 180_000) {
    score -= 16;
    warningsAr.push("البيانات قديمة (>3 دقائق بدون تحديث)");
  }
  if (input.recentErrorCount > 0) {
    score -= Math.min(20, input.recentErrorCount * 6);
    warningsAr.push(`سُجّل ${input.recentErrorCount} خطأ/انقطاع مؤخراً`);
  }
  if (input.barCount < Math.min(30, input.expectedBars)) {
    score -= 10;
    warningsAr.push(`سجل شموع ناقص (${input.barCount}/${input.expectedBars})`);
  }
  if ((input.duplicateCount ?? 0) > 5) {
    score -= 5;
    warningsAr.push("تكرار أحداث تم استبعاده تلقائياً");
  }

  const finalScore = Math.round(clamp(score, 0, 100));
  const tier: DataConfidenceReport["tier"] =
    finalScore >= 80 ? "HIGH" : finalScore >= 60 ? "MEDIUM" : finalScore >= 42 ? "LIMITED" : "LOW";

  const summaryAr =
    tier === "HIGH"
      ? "جودة بيانات عالية (Trades + Quotes موثوقة)"
      : tier === "MEDIUM"
        ? "جودة بيانات متوسطة"
        : tier === "LIMITED"
          ? "جودة بيانات محدودة (OHLCV فقط — ليست بديلاً عن T&S/L2)"
          : "جودة بيانات منخفضة — لا تعتمد عليها للدخول";
  const summaryEn =
    tier === "HIGH"
      ? "High data confidence (live trades + quotes)"
      : tier === "MEDIUM"
        ? "Medium data confidence"
        : tier === "LIMITED"
          ? "Limited data confidence (OHLCV only — no T&S/L2)"
          : "Low data confidence — do not rely on entry";

  return {
    score: finalScore,
    tier,
    feedMode: input.feedMode,
    provider: input.provider,
    quoteClassifiedPct: Math.round(input.quoteClassifiedPct),
    latencyMs: input.latencyMs !== null ? Math.round(input.latencyMs) : null,
    summaryAr,
    summaryEn,
    warningsAr,
  };
}

export type WatchdogStatus = "HEALTHY" | "DEGRADED" | "DATA_FAILURE";

export interface WatchdogReport {
  status: WatchdogStatus;
  badge: string;
  labelAr: string;
  labelEn: string;
  avgLatencyMs: number | null;
  errorRatePct: number;
  staleSeconds: number | null;
  reasonsAr: string[];
}

export function evaluateWatchdog(input: {
  lastSuccessAt: number | null;
  avgLatencyMs: number | null;
  recentTotalFetches: number;
  recentErrorFetches: number;
  now?: number;
}): WatchdogReport {
  const now = input.now ?? Date.now();
  const staleSec = input.lastSuccessAt ? Math.max(0, Math.round((now - input.lastSuccessAt) / 1000)) : null;
  const errRate =
    input.recentTotalFetches > 0
      ? Number(((input.recentErrorFetches / input.recentTotalFetches) * 100).toFixed(1))
      : 0;
  const reasonsAr: string[] = [];

  let status: WatchdogStatus = "HEALTHY";

  if (input.recentTotalFetches > 0 && errRate >= 50) {
    status = "DATA_FAILURE";
    reasonsAr.push(`فشل ${errRate}% من طلبات مزود البيانات`);
  } else if (staleSec !== null && staleSec > 300) {
    status = "DATA_FAILURE";
    reasonsAr.push(`توقف التحديث منذ ${staleSec} ثانية`);
  } else {
    if (errRate >= 15) {
      status = "DEGRADED";
      reasonsAr.push(`أخطاء جزئية في الجلب (${errRate}%)`);
    }
    if (input.avgLatencyMs !== null && input.avgLatencyMs > 2500) {
      status = "DEGRADED";
      reasonsAr.push(`بطء استجابة المزود (${Math.round(input.avgLatencyMs)}ms)`);
    }
    if (staleSec !== null && staleSec > 120) {
      status = "DEGRADED";
      reasonsAr.push(`تأخر تحديث الرادار (${staleSec}ث)`);
    }
  }

  if (!reasonsAr.length) reasonsAr.push("جميع قنوات الجلب والتحليل تعمل بصورة مستقرة");

  return {
    status,
    badge: status === "HEALTHY" ? "🟢 Healthy" : status === "DEGRADED" ? "🟡 Degraded" : "🔴 Data Failure",
    labelAr: status === "HEALTHY" ? "النظام سليم" : status === "DEGRADED" ? "أداء متراجع" : "عطل بيانات",
    labelEn: status === "HEALTHY" ? "Healthy" : status === "DEGRADED" ? "Degraded" : "Data Failure",
    avgLatencyMs: input.avgLatencyMs !== null ? Math.round(input.avgLatencyMs) : null,
    errorRatePct: errRate,
    staleSeconds: staleSec,
    reasonsAr,
  };
}
