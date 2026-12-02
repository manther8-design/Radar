// ============================================================
// SECTION #22 — NEWS & CATALYST INTELLIGENCE
// Classifies real headlines into catalyst categories + tone
// (POSITIVE / NEGATIVE / UNCLEAR) and correlates timing without
// assuming causation without evidence.
// ============================================================

export type CatalystCategory =
  | "EARNINGS"
  | "GUIDANCE"
  | "FDA"
  | "CONTRACT"
  | "M_AND_A"
  | "OFFERING_DILUTION"
  | "ANALYST"
  | "MACRO"
  | "GENERAL";

export type CatalystTone = "POSITIVE" | "NEGATIVE" | "UNCLEAR";

export interface RawNewsItem {
  title: string;
  publisher: string;
  publishedAtMs: number;
  link?: string;
}

export interface ClassifiedNewsItem extends RawNewsItem {
  category: CatalystCategory;
  categoryAr: string;
  tone: CatalystTone;
  ageHours: number;
  nearRecentActivity: boolean; // published within 24h
}

export interface NewsCatalystReport {
  symbol: string;
  totalHeadlines: number;
  recentCatalystFound: boolean;
  dominantTone: CatalystTone;
  summaryAr: string;
  disclaimerAr: string;
  items: ClassifiedNewsItem[];
}

const CATEGORY_RULES: Array<{ cat: CatalystCategory; ar: string; re: RegExp }> = [
  { cat: "EARNINGS", ar: "نتائج وأرباح", re: /\b(earnings|eps|quarter|q[1-4]|revenue|beat|miss|profit|results)\b/i },
  { cat: "GUIDANCE", ar: "توجيهات مستقبلية", re: /\b(guidance|outlook|forecast|raises|cuts|expects)\b/i },
  { cat: "FDA", ar: "موافقات FDA", re: /\b(fda|trial|phase\s*[1-3]|approval|drug|clinical)\b/i },
  { cat: "CONTRACT", ar: "عقود وشراكات", re: /\b(contract|deal|partnership|awarded|government|pentagon|defense)\b/i },
  { cat: "M_AND_A", ar: "استحواذ / اندماج", re: /\b(acquir|acquisition|merger|buyout|takeover)\b/i },
  { cat: "OFFERING_DILUTION", ar: "طرح أسهم / تخفيف", re: /\b(offering|dilution|secondary|convertible|shelf)\b/i },
  { cat: "ANALYST", ar: "تقييمات محللين", re: /\b(upgrade|downgrade|price target|initiates|overweight|underweight|buy rating|sell rating)\b/i },
  { cat: "MACRO", ar: "أخبار اقتصادية", re: /\b(fed|cpi|ppi|inflation|jobs report|rate cut|tariff|treasury)\b/i },
];

const POS_RE = /\b(beat|beats|surge|raises|upgrade|approval|approved|record|strong|growth|partnership|awarded|outperform|buy rating|rally|jump)\b/i;
const NEG_RE = /\b(miss|misses|cuts|downgrade|offering|dilution|lawsuit|probe|investigation|recall|plunge|slump|weak|underperform|sell rating|warning|layoff)\b/i;

export function classifyHeadline(item: RawNewsItem, nowMs = Date.now()): ClassifiedNewsItem {
  let category: CatalystCategory = "GENERAL";
  let categoryAr = "خبر عام";
  for (const r of CATEGORY_RULES) {
    if (r.re.test(item.title)) {
      category = r.cat;
      categoryAr = r.ar;
      break;
    }
  }

  const pos = POS_RE.test(item.title);
  const neg = NEG_RE.test(item.title);
  const tone: CatalystTone = pos && !neg ? "POSITIVE" : neg && !pos ? "NEGATIVE" : "UNCLEAR";
  const ageHours = Number(Math.max(0, (nowMs - item.publishedAtMs) / 3_600_000).toFixed(1));

  return {
    ...item,
    category,
    categoryAr,
    tone,
    ageHours,
    nearRecentActivity: ageHours <= 24,
  };
}

export function analyzeNewsCatalysts(
  symbol: string,
  rawItems: RawNewsItem[],
  nowMs = Date.now(),
): NewsCatalystReport {
  const items = rawItems.map((x) => classifyHeadline(x, nowMs)).sort((a, b) => b.publishedAtMs - a.publishedAtMs);
  const recent = items.filter((i) => i.nearRecentActivity);
  const pos = recent.filter((i) => i.tone === "POSITIVE").length;
  const neg = recent.filter((i) => i.tone === "NEGATIVE").length;
  const dominantTone: CatalystTone = pos > neg ? "POSITIVE" : neg > pos ? "NEGATIVE" : "UNCLEAR";

  const summaryAr =
    recent.length === 0
      ? "لا توجد أخبار حديثة خلال آخر 24 ساعة — الحركة قد تكون فنية/سيولة بحتة."
      : `تم رصد ${recent.length} خبر خلال 24 ساعة (إيجابي ${pos} · سلبي ${neg} · غير واضح ${recent.length - pos - neg}).`;

  return {
    symbol,
    totalHeadlines: items.length,
    recentCatalystFound: recent.length > 0,
    dominantTone,
    summaryAr,
    disclaimerAr: "ربط زمني للمراجعة فقط — لا نفترض أن الخبر هو سبب حركة السعر دون دليل.",
    items: items.slice(0, 8),
  };
}
