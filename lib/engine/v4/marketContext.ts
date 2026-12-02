// ============================================================
// SECTION #16 — MARKET CONTEXT ENGINE
// SPY / QQQ / IWM / VIX / Sector ETFs / Risk-On vs Risk-Off /
// Relative Strength vs Index & Sector.
// ============================================================

export interface IndexSnapshot {
  symbol: string;
  price: number | null;
  changePct: number | null;
  trend: "UP" | "DOWN" | "FLAT";
}

export type MarketRegime = "RISK_ON" | "NEUTRAL" | "RISK_OFF";
export type VixLevel = "CALM" | "ELEVATED" | "STRESS" | "UNKNOWN";

export interface MarketContextReport {
  updatedAt: number;
  regime: MarketRegime;
  regimeLabelAr: string;
  vixLevel: VixLevel;
  indices: Record<string, IndexSnapshot>;
  sectors: Record<string, IndexSnapshot>;
  summaryAr: string;
}

export interface StockContextOverlay {
  sectorEtf: string;
  sectorNameAr: string;
  rsVsSpy: number | null;    // stock changePct - SPY changePct
  rsVsSector: number | null; // stock changePct - Sector changePct
  outperformingMarket: boolean;
  marketWarningAr: string | null;
  marketWarningEn: string | null;
  regimeAdjustment: number;  // small transparent score adjustment (-6..+4)
}

const SYMBOL_SECTOR_MAP: Record<string, { etf: string; ar: string }> = {
  NVDA: { etf: "SMH", ar: "أشباه الموصلات" },
  AMD: { etf: "SMH", ar: "أشباه الموصلات" },
  AVGO: { etf: "SMH", ar: "أشباه الموصلات" },
  INTC: { etf: "SMH", ar: "أشباه الموصلات" },
  MU: { etf: "SMH", ar: "أشباه الموصلات" },
  QCOM: { etf: "SMH", ar: "أشباه الموصلات" },
  ARM: { etf: "SMH", ar: "أشباه الموصلات" },
  SMCI: { etf: "SMH", ar: "أشباه الموصلات" },
  AAPL: { etf: "XLK", ar: "التقنية" },
  MSFT: { etf: "XLK", ar: "التقنية" },
  ORCL: { etf: "XLK", ar: "التقنية" },
  CRM: { etf: "XLK", ar: "التقنية" },
  PLTR: { etf: "XLK", ar: "التقنية" },
  SNOW: { etf: "XLK", ar: "التقنية" },
  META: { etf: "QQQ", ar: "التقنية والاتصالات" },
  GOOGL: { etf: "QQQ", ar: "التقنية والاتصالات" },
  NFLX: { etf: "QQQ", ar: "التقنية والاتصالات" },
  TSLA: { etf: "XLY", ar: "الاستهلاك التقديري" },
  AMZN: { etf: "XLY", ar: "الاستهلاك التقديري" },
  NKE: { etf: "XLY", ar: "الاستهلاك التقديري" },
  JPM: { etf: "XLF", ar: "المالية" },
  GS: { etf: "XLF", ar: "المالية" },
  COIN: { etf: "XLF", ar: "المالية والكريبتو" },
  MSTR: { etf: "XLK", ar: "التقنية والكريبتو" },
  SQ: { etf: "XLF", ar: "التقنية المالية" },
  PYPL: { etf: "XLF", ar: "التقنية المالية" },
  XOM: { etf: "XLE", ar: "الطاقة" },
  CVX: { etf: "XLE", ar: "الطاقة" },
  SPY: { etf: "SPY", ar: "السوق العام" },
  QQQ: { etf: "QQQ", ar: "ناسداك" },
  IWM: { etf: "IWM", ar: "الشركات الصغيرة" },
  DIA: { etf: "DIA", ar: "داو جونز" },
};

export function sectorForSymbol(symbol: string): { etf: string; ar: string } {
  return SYMBOL_SECTOR_MAP[symbol.toUpperCase()] ?? { etf: "SPY", ar: "السوق العام" };
}

export function buildMarketContext(
  indices: Record<string, IndexSnapshot>,
  sectors: Record<string, IndexSnapshot>,
): MarketContextReport {
  const spy = indices.SPY;
  const qqq = indices.QQQ;
  const iwm = indices.IWM;
  const vix = indices["^VIX"];

  const vixPx = vix?.price ?? null;
  const vixLevel: VixLevel =
    vixPx == null ? "UNKNOWN" : vixPx >= 24 ? "STRESS" : vixPx >= 16 ? "ELEVATED" : "CALM";

  const ups = [spy, qqq, iwm].filter((x) => x && x.trend === "UP").length;
  const downs = [spy, qqq, iwm].filter((x) => x && x.trend === "DOWN").length;

  let regime: MarketRegime = "NEUTRAL";
  let regimeLabelAr = "بيئة سوق محايدة";
  if (ups >= 2 && vixLevel !== "STRESS") {
    regime = "RISK_ON";
    regimeLabelAr = "Risk-On · بيئة سوق داعمة";
  } else if (downs >= 2 || vixLevel === "STRESS") {
    regime = "RISK_OFF";
    regimeLabelAr = "Risk-Off · بيئة سوق ضعيفة/متوترة";
  }

  const spyChg = spy?.changePct != null ? `${spy.changePct >= 0 ? "+" : ""}${spy.changePct.toFixed(2)}%` : "—";
  const qqqChg = qqq?.changePct != null ? `${qqq.changePct >= 0 ? "+" : ""}${qqq.changePct.toFixed(2)}%` : "—";
  const vixStr = vixPx != null ? vixPx.toFixed(1) : "—";

  return {
    updatedAt: Date.now(),
    regime,
    regimeLabelAr,
    vixLevel,
    indices,
    sectors,
    summaryAr: `${regimeLabelAr} · SPY ${spyChg} · QQQ ${qqqChg} · VIX ${vixStr}`,
  };
}

export function evaluateStockMarketOverlay(
  symbol: string,
  stockChangePct: number | null,
  stockDirection: "CALL" | "PUT" | "WAIT",
  stockScore: number,
  context: MarketContextReport | null,
): StockContextOverlay {
  const sec = sectorForSymbol(symbol);
  if (!context) {
    return {
      sectorEtf: sec.etf,
      sectorNameAr: sec.ar,
      rsVsSpy: null,
      rsVsSector: null,
      outperformingMarket: false,
      marketWarningAr: null,
      marketWarningEn: null,
      regimeAdjustment: 0,
    };
  }

  const spyChg = context.indices.SPY?.changePct ?? null;
  const secChg = context.sectors[sec.etf]?.changePct ?? context.indices[sec.etf]?.changePct ?? spyChg;
  const rsVsSpy =
    stockChangePct != null && spyChg != null ? Number((stockChangePct - spyChg).toFixed(2)) : null;
  const rsVsSector =
    stockChangePct != null && secChg != null ? Number((stockChangePct - secChg).toFixed(2)) : null;

  let marketWarningAr: string | null = null;
  let marketWarningEn: string | null = null;
  let regimeAdjustment = 0;

  if (stockDirection === "CALL" && context.regime === "RISK_OFF") {
    marketWarningAr =
      stockScore >= 70
        ? "تدفق فردي قوي لكن السوق العام ضعيف (Risk-Off)"
        : "السوق العام ضعيف — احذر من الشراء ضد المؤشر";
    marketWarningEn =
      stockScore >= 70
        ? "Strong Individual Order Flow — Weak Market Environment"
        : "Weak Market Environment against long setup";
    regimeAdjustment = context.vixLevel === "STRESS" ? -6 : -3;
  } else if (stockDirection === "PUT" && context.regime === "RISK_ON") {
    marketWarningAr = "ضغط بيع فردي لكن السوق العام صاعد (Risk-On)";
    marketWarningEn = "Individual sell flow against Risk-On market";
    regimeAdjustment = -3;
  } else if (
    (stockDirection === "CALL" && context.regime === "RISK_ON" && (rsVsSpy ?? 0) > 0.5) ||
    (stockDirection === "PUT" && context.regime === "RISK_OFF" && (rsVsSpy ?? 0) < -0.5)
  ) {
    regimeAdjustment = 3;
  }

  return {
    sectorEtf: sec.etf,
    sectorNameAr: sec.ar,
    rsVsSpy,
    rsVsSector,
    outperformingMarket: (rsVsSpy ?? 0) > 0.4,
    marketWarningAr,
    marketWarningEn,
    regimeAdjustment,
  };
}
