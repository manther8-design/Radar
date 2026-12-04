/**
 * Correlation clusters for diversification: names in the same cluster tend to
 * reverse together, so the portfolio caps positions per cluster.
 */
const CLUSTERS: Record<string, string[]> = {
  index: ["SPY", "QQQ", "IWM", "DIA", "SPX", "XSP", "SMH", "SOXL", "TQQQ", "SQQQ"],
  semis: ["NVDA", "AMD", "AVGO", "MU", "SMCI", "ARM", "INTC", "QCOM", "TSM", "MRVL", "AMAT", "LRCX", "ASML", "CRWV"],
  megatech: ["AAPL", "MSFT", "GOOGL", "GOOG", "AMZN", "META", "NFLX", "ORCL"],
  software: ["NOW", "CRM", "SNOW", "CRWD", "PLTR", "SHOP", "ADBE", "PANW", "DDOG", "NET", "CRWD"],
  crypto: ["COIN", "MSTR", "MARA", "RIOT", "HOOD", "IBIT"],
  ev: ["TSLA", "RIVN", "LCID", "NIO"],
  fintech: ["SOFI", "PYPL", "SQ", "AFRM", "UPST"],
  consumer: ["UBER", "DIS", "BABA", "NKE", "SBUX", "WMT", "COST"],
  industrial: ["BA", "CAT", "GE", "LMT", "RTX"],
};
const MAP = new Map<string, string>();
for (const [c, syms] of Object.entries(CLUSTERS)) for (const s of syms) if (!MAP.has(s)) MAP.set(s, c);

export const clusterOf = (sym: string) => MAP.get(sym.toUpperCase()) ?? `other:${sym.toUpperCase()}`;
export const CLUSTER_AR: Record<string, string> = {
  index: "المؤشرات", semis: "أشباه الموصلات", megatech: "التقنية الكبرى", software: "البرمجيات", crypto: "الكريبتو", ev: "السيارات الكهربائية",
  fintech: "التقنية المالية", consumer: "الاستهلاك", industrial: "الصناعة",
};
export const clusterLabel = (c: string) => CLUSTER_AR[c] ?? c.replace("other:", "");
