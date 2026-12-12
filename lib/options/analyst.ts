/**
 * Options analyst — reasons about a contract the way a trader would, instead
 * of only showing scores. Seven questions are asked of every contract:
 *
 *   1. Is this NEW money?            (volume vs open interest, vs its own baseline, premium anomaly)
 *   2. Which way was it executed?    (buy/sell share — real when trade-level, estimated from snapshots otherwise)
 *   3. Does the stock agree?         (underlying confirmation, multi-timeframe, equity flow)
 *   4. Can it be traded?             (spread, bid, quality)
 *   5. Is the needed move realistic? (breakeven distance vs the move implied by IV before expiry)
 *   6. Is the timing right?          (early phase vs already chased / exhausted)
 *   7. What can go wrong?            (trap, earnings before expiry, theta burn, market regime)
 *
 * Then it compares the contract with its siblings (same stock, same direction)
 * and explains why this strike/expiry and not another. Output is analysis only.
 */
import type { HunterRow } from "./hunterEngine";
import type { MarketContext } from "./integrated";
import type { StrikeFootprint } from "./footprint";
import { earningsBeforeExpiry } from "./scoring";
import { expectedMovePct } from "./greeks";

export type CheckStatus = "pass" | "warn" | "fail" | "na";
export interface AnalystCheck { key: string; title: string; status: CheckStatus; note: string; points: number; max: number }
export type Verdict = "READY" | "WATCH" | "AVOID";

export interface AnalystPlan {
  entryLo: number; entryHi: number; stop: number; t1: number; t2: number;
  breakeven: number; requiredMovePct: number; expectedMovePct: number | null; moveRatio: number | null;
}

export interface ConvictionAdjust { base: number; oi: number; learned: number; gamma: number; regime: number }

export interface AnalystView {
  contractId: string;
  underlying: string;
  right: "call" | "put";
  strike: number;
  expiration: string;
  dte: number;
  label: string;
  conviction: number;
  verdict: Verdict;
  thesis: string;
  checks: AnalystCheck[];
  whyThis: string[];
  risks: string[];
  plan: AnalystPlan | null;
  mid: number | null;
  bid: number | null;
  ask: number | null;
  premium: number | null;
  underlyingPrice: number | null;
  earningsInDays: number | null;
  openInterest: number | null;
  dayVolume: number | null;
  /** Learned adjustment applied (from paper-trade history). */
  learned?: { adjust: number; reasons: string[] } | null;
  /** Next-day OI verdict for this contract (from yesterday's flow), if known. */
  oiVerdict?: string | null;
  /** Conviction before adjustments and each adjustment applied (for bias audits). */
  adjust?: ConvictionAdjust | null;
  delta: number | null;
  iv: number | null;
  /** Buy share of the last 15 min volume, 0..1 (null = unknown). */
  buyShare: number | null;
  buyShareEstimated: boolean;
  clusterStrikes: number;
  premium15m: number;
  at: number;
}

const pct = (x: number, d = 0) => `${(x * 100).toFixed(d)}%`;
const n2 = (x: number) => (Math.abs(x) >= 100 ? x.toFixed(0) : Math.abs(x) >= 10 ? x.toFixed(1) : x.toFixed(2));
const money = (x: number) => (x >= 1e6 ? `$${(x / 1e6).toFixed(1)}M` : x >= 1e3 ? `$${(x / 1e3).toFixed(1)}K` : `$${Math.round(x)}`);
const clamp = (x: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, x));

export function contractLabelAr(v: { underlying: string; strike: number; right: "call" | "put"; expiration: string }): string {
  return `${v.underlying} ${v.strike}${v.right === "call" ? "C" : "P"} ${v.expiration.slice(5)}`;
}

/** Breakeven & required underlying move at expiry (positive = move needed in the trade's direction). */
export function breakevenMove(right: "call" | "put", strike: number, premium: number, S: number): { breakeven: number; requiredMovePct: number } {
  const breakeven = right === "call" ? strike + premium : strike - premium;
  const requiredMovePct = right === "call" ? (breakeven - S) / S : (S - breakeven) / S;
  return { breakeven, requiredMovePct };
}

function buyShareOf(row: HunterRow): { share: number | null; estimated: boolean } {
  const m = row.metrics;
  if (m.tradeLevel && m.askSideShare15m !== null) return { share: m.askSideShare15m, estimated: false };
  const w = m.windows[900];
  const tot = (w?.buyVolume ?? 0) + (w?.sellVolume ?? 0);
  if (!w || tot <= 0) return { share: null, estimated: !m.tradeLevel };
  return { share: w.buyVolume / tot, estimated: !m.tradeLevel };
}

export interface AnalyzeContext {
  market?: MarketContext | null;
  /** Unusual strikes in the same underlying/right/expiration. */
  clusterStrikes?: number;
}

export function analyzeContract(row: HunterRow, ctx: AnalyzeContext = {}): AnalystView {
  const m = row.metrics, c = row.contract;
  const right = c.right;
  const dirAr = right === "call" ? "صعود" : "هبوط";
  const S = m.underlyingPrice;
  const mid = m.mid;
  const checks: AnalystCheck[] = [];
  const risks: string[] = [];
  const add = (key: string, title: string, status: CheckStatus, note: string, points: number, max: number) =>
    checks.push({ key, title, status, note, points: clamp(points, 0, max), max });

  // 1) New money
  {
    const volOi = m.volOi ?? 0;
    const vr = m.volumeRatio15m;
    const anomaly = m.premiumFlow.anomaly;
    let p = 0;
    p += volOi >= 3 ? 12 : volOi >= 1 ? 9 : volOi >= 0.5 ? 5 : 0;
    p += vr >= 5 ? 8 : vr >= 3 ? 6 : vr >= 1.5 ? 3 : 0;
    p += anomaly >= 4 ? 5 : anomaly >= 2 ? 3 : 0;
    const parts: string[] = [];
    if (m.openInterest !== null && m.dayVolume !== null) parts.push(`حجم اليوم ${m.dayVolume} مقابل ${m.openInterest} مفتوح (×${n2(volOi)})`);
    if (vr > 0) parts.push(`آخر 15 دقيقة ×${n2(vr)} من معدله`);
    if (m.premiumFlow.total15m > 0) parts.push(`دخل ${money(m.premiumFlow.total15m)}`);
    const status: CheckStatus = p >= 15 ? "pass" : p >= 8 ? "warn" : "fail";
    add("money", "هل هو مال جديد؟", status, parts.join(" · ") || "لا يوجد حجم كافٍ بعد", p, 25);
  }

  // 2) Execution side
  const bs = buyShareOf(row);
  {
    const est = bs.estimated ? " (تقديري)" : "";
    if (bs.share === null) add("side", "شراء أم بيع؟", "na", `غير معروف بعد${est}`, 6, 15);
    else {
      const p = bs.share >= 0.7 ? 15 : bs.share >= 0.55 ? 11 : bs.share >= 0.45 ? 6 : bs.share >= 0.3 ? 2 : 0;
      const status: CheckStatus = bs.share >= 0.55 ? "pass" : bs.share >= 0.45 ? "warn" : "fail";
      const note = bs.share >= 0.55 ? `${pct(bs.share)} من الحجم نُفّذ قرب سعر الطلب — مشترون مستعجلون${est}`
        : bs.share < 0.45 ? `${pct(1 - bs.share)} نُفّذ قرب سعر العرض — غالباً بيع/كتابة عقود، عكس الفكرة${est}`
        : `التنفيذ متوازن بين الشراء والبيع${est}`;
      add("side", "شراء أم بيع؟", status, note, bs.estimated ? Math.round(p * 0.8) + 2 : p, 15);
    }
  }

  // 3) Underlying agreement
  {
    const uc = row.confirmation;
    const mtf = m.underlying?.mtf;
    const want = right === "call" ? "BULLISH" : "BEARISH";
    let p = uc.available ? uc.score * 0.12 : 4;
    if (mtf && mtf.bias === want) p += 3;
    if (mtf && mtf.bias !== "NEUTRAL" && mtf.bias !== want) p -= 4;
    const parts: string[] = [];
    if (m.underlying?.changePct !== null && m.underlying?.changePct !== undefined) parts.push(`السهم ${m.underlying.changePct >= 0 ? "+" : ""}${m.underlying.changePct.toFixed(2)}% اليوم`);
    if (mtf) parts.push(`الفريمات ${mtf.bias === "BULLISH" ? "صاعدة" : mtf.bias === "BEARISH" ? "هابطة" : "محايدة"} ${mtf.alignmentScore}%`);
    if (m.underlying?.flow) parts.push(`تدفق السهم ${m.underlying.flow.imbalance300 >= 0 ? "شراء" : "بيع"}`);
    const status: CheckStatus = p >= 9 ? "pass" : p >= 5 ? "warn" : "fail";
    add("stock", `هل السهم يؤكد ال${dirAr}؟`, uc.available ? status : "na", parts.join(" · ") || "لا توجد بيانات كافية عن السهم", p, 15);
  }

  // 4) Tradability
  {
    const sp = m.spreadPct;
    let p = 0;
    if (!m.hasBid) p = 0;
    else {
      p += sp === null ? 3 : sp <= 6 ? 9 : sp <= 10 ? 7 : sp <= 18 ? 4 : sp <= 25 ? 1 : 0;
      p += row.quality.score * 0.06;
    }
    const status: CheckStatus = !m.hasBid || (sp !== null && sp > 25) ? "fail" : sp !== null && sp > 12 ? "warn" : "pass";
    const note = !m.hasBid ? "لا يوجد سعر عرض — صعب الخروج"
      : `السبريد ${sp !== null ? sp.toFixed(0) + "%" : "؟"}${sp !== null && sp > 12 ? " — تخسر جزءاً كبيراً عند الدخول والخروج" : ""} · جودة العقد ${row.quality.score}`;
    add("liquidity", "هل يمكن تداوله بسهولة؟", status, note, p, 15);
  }

  // 5) Is the needed move realistic?
  let plan: AnalystPlan | null = null;
  {
    if (S && mid && mid > 0) {
      const { breakeven, requiredMovePct } = breakevenMove(right, c.strike, mid, S);
      const em = m.iv ? expectedMovePct(m.iv, Math.max(m.dte, 0.25)) : null;
      const ratio = em && em > 0 ? Math.max(0, requiredMovePct) / em : null;
      let p = 0, status: CheckStatus = "na";
      let note = `يحتاج السهم ${requiredMovePct >= 0 ? (right === "call" ? "+" : "−") : ""}${pct(Math.abs(requiredMovePct), 1)} حتى ${n2(breakeven)} (نقطة التعادل عند الانتهاء)`;
      if (ratio !== null) {
        p = ratio <= 0.5 ? 15 : ratio <= 0.8 ? 12 : ratio <= 1.2 ? 8 : ratio <= 1.8 ? 4 : 0;
        status = ratio <= 0.8 ? "pass" : ratio <= 1.5 ? "warn" : "fail";
        note += ` — الحركة المتوقعة من التذبذب ±${pct(em!, 1)}، أي ${ratio <= 0.8 ? "في المتناول" : ratio <= 1.5 ? "ممكنة لكن تحتاج حركة قوية" : "بعيدة جداً (يانصيب)"}`;
      } else {
        p = requiredMovePct <= 0.02 ? 10 : requiredMovePct <= 0.05 ? 6 : 2;
        status = requiredMovePct <= 0.03 ? "warn" : "fail";
      }
      add("math", "هل الحركة المطلوبة واقعية؟", status, note, p, 15);
      const stopPct = m.dte < 7 ? 0.4 : 0.5;
      const bid = m.bid ?? mid, ask = m.ask ?? mid;
      plan = {
        entryLo: +Math.max(bid, mid - (mid - bid) * 0.5).toFixed(2),
        entryHi: +Math.min(ask, mid + (ask - mid) * 0.5).toFixed(2),
        stop: +(mid * (1 - stopPct)).toFixed(2), t1: +(mid * 2).toFixed(2), t2: +(mid * 3).toFixed(2),
        breakeven: +breakeven.toFixed(2), requiredMovePct, expectedMovePct: em, moveRatio: ratio,
      };
    } else add("math", "هل الحركة المطلوبة واقعية؟", "na", "سعر السهم أو العقد غير متوفر", 4, 15);
  }

  // 6) Timing
  {
    const ph = row.phase, life = row.lifecycle;
    const chased = m.priceChangeSinceUnusualPct;
    let p = 5, status: CheckStatus = "warn", note = "";
    if (ph === "AWAKENING" || life === "EARLY WHALE" || life === "AWAKENING") { p = 10; status = "pass"; note = "النشاط في بدايته — دخول مبكر"; }
    else if (ph === "ACTIVE" || ph === "ACCELERATING") { p = 8; status = "pass"; note = ph === "ACCELERATING" ? "النشاط يتسارع الآن" : "النشاط مستمر"; }
    else if (ph === "EXPLOSION" || life === "EXTENDED") { p = 3; status = "warn"; note = "الحركة انفجرت — الدخول الآن مطاردة"; }
    else if (ph === "COOLING" || ph === "EXHAUSTION" || life === "INVALIDATED") { p = 0; status = "fail"; note = "النشاط يبرد أو انتهى"; }
    else note = "لا يوجد نشاط مميز بعد";
    if (chased !== null && chased > 80) { p = Math.min(p, 2); status = "fail"; note += ` · العقد ارتفع ${chased.toFixed(0)}% منذ بداية النشاط`; }
    else if (chased !== null && chased > 40) { p = Math.min(p, 5); if (status === "pass") status = "warn"; note += ` · ارتفع ${chased.toFixed(0)}% منذ بداية النشاط`; }
    add("timing", "هل التوقيت مناسب؟", status, note, p, 10);
  }

  // 7) Risks (penalties)
  let penalty = 0;
  if (row.trap.score >= 45) { penalty += 20; risks.push(`خطر فخ مرتفع: ${row.trap.triggers.slice(0, 2).join("، ") || row.trap.level}`); }
  else if (row.trap.score >= 25) { penalty += 7; risks.push(`إشارات فخ متوسطة${row.trap.triggers[0] ? `: ${row.trap.triggers[0]}` : ""}`); }
  const eb = earningsBeforeExpiry(m);
  if (eb.before) { penalty += 6; risks.push(`أرباح الشركة بعد ${eb.daysUntil ?? "?"} يوم قبل انتهاء العقد — التذبذب ينهار بعد الإعلان`); }
  if (m.theta !== null && mid && mid > 0) {
    const burn = Math.abs(m.theta) / mid;
    if (burn >= 0.15) { penalty += 6; risks.push(`تآكل الوقت ${pct(burn)} من سعر العقد يومياً`); }
    else if (burn >= 0.08) risks.push(`تآكل الوقت ${pct(burn)} يومياً`);
  }
  if (m.delta !== null && Math.abs(m.delta) < 0.08) { penalty += 5; risks.push(`دلتا ${Math.abs(m.delta).toFixed(2)} — العقد بعيد جداً، يتحرك قليلاً مع السهم`); }
  if (m.dte < 2) { penalty += 4; risks.push("ينتهي خلال أقل من يومين — مخاطرة عالية جداً"); }
  if (ctx.market) {
    const mod = right === "call" ? ctx.market.callModifier : ctx.market.putModifier;
    if (mod < 1) { penalty += Math.round((1 - mod) * 20); risks.push(`السوق العام ضد الاتجاه (${ctx.market.regime})`); }
  }
  if (row.dataConfidence.score < 50) risks.push(`ثقة البيانات منخفضة (${row.dataConfidence.score})`);

  // Multi-strike cluster bonus
  const clusterStrikes = ctx.clusterStrikes ?? 0;
  const clusterBonus = clusterStrikes >= 3 ? 5 : clusterStrikes === 2 ? 3 : 0;

  const raw = checks.reduce((s, k) => s + k.points, 0) + clusterBonus - penalty;
  let conviction = Math.round(clamp(raw));
  if (row.dataConfidence.score < 50) conviction = Math.round(conviction * 0.85);

  const failed = checks.filter((k) => k.status === "fail").map((k) => k.key);
  const hardAvoid = row.trap.score >= 45 || failed.includes("liquidity") || (failed.includes("side") && !bs.estimated) || (plan?.moveRatio ?? 0) > 2.5 || failed.includes("timing") && row.phase === "EXHAUSTION";
  const verdict: Verdict = hardAvoid || conviction < 35 ? "AVOID" : conviction >= 70 && failed.length === 0 ? "READY" : "WATCH";

  // Thesis
  const money1 = checks.find((k) => k.key === "money")!;
  const side1 = checks.find((k) => k.key === "side")!;
  const stock1 = checks.find((k) => k.key === "stock")!;
  const math1 = checks.find((k) => k.key === "math")!;
  const t: string[] = [];
  t.push(money1.status === "pass" ? `مال جديد يدخل ${right === "call" ? "كول" : "بوت"} ${c.underlying} ${c.strike}` : `نشاط على ${right === "call" ? "كول" : "بوت"} ${c.underlying} ${c.strike}`);
  if (side1.status === "pass") t.push(`أغلبه شراء${bs.estimated ? " (تقديري)" : ""}`);
  else if (side1.status === "fail") t.push("لكن أغلبه بيع");
  if (clusterStrikes >= 2) t.push(`ومعه نشاط على ${clusterStrikes} سترايكات قريبة بنفس الاتجاه`);
  let thesis = t.join("، ") + ". ";
  thesis += stock1.status === "pass" ? `السهم يدعم ال${dirAr}. ` : stock1.status === "fail" ? `السهم لا يؤكد ال${dirAr} بعد. ` : "";
  if (plan) thesis += plan.moveRatio !== null
    ? `يحتاج ${pct(Math.abs(plan.requiredMovePct), 1)} للتعادل خلال ${Math.max(0, Math.round(m.dte))} يوم، والتذبذب يسمح بحوالي ±${pct(plan.expectedMovePct ?? 0, 1)}${math1.status === "fail" ? " — رهان بعيد." : "."}`
    : `يحتاج ${pct(Math.abs(plan.requiredMovePct), 1)} للتعادل.`;

  return {
    contractId: c.id, underlying: c.underlying, right, strike: c.strike, expiration: c.expiration, dte: m.dte,
    label: contractLabelAr(c), conviction, verdict, thesis, checks, whyThis: [], risks, plan,
    mid, bid: m.bid, ask: m.ask, premium: m.premium, underlyingPrice: S, earningsInDays: eb.daysUntil ?? null, openInterest: m.openInterest, dayVolume: m.dayVolume, delta: m.delta, iv: m.iv,
    buyShare: bs.share, buyShareEstimated: bs.estimated, clusterStrikes, premium15m: m.premiumFlow.total15m, at: m.now,
  };
}

/** Unusual strikes per underlying|right|expiration from the footprint engine. */
export function clusterIndex(footprints: StrikeFootprint[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const f of footprints) out.set(`${f.underlying}|${f.right}|${f.expiration}`, f.rows.filter((r) => r.unusual).length);
  return out;
}

/**
 * Analyze every row with activity, then for the best contract of each
 * stock+direction explain why it beat its siblings.
 */
export function analyzeAll(rows: HunterRow[], opts: { market?: MarketContext | null; footprints?: StrikeFootprint[] } = {}): AnalystView[] {
  const clusters = clusterIndex(opts.footprints ?? []);
  const active = rows.filter((r) => (r.metrics.dayVolume ?? 0) > 0 || r.metrics.premiumFlow.total15m > 0);
  const views = active.map((r) => ({ row: r, v: analyzeContract(r, { market: opts.market, clusterStrikes: clusters.get(`${r.contract.underlying}|${r.contract.right}|${r.contract.expiration}`) ?? 0 }) }));
  const groups = new Map<string, Array<{ row: HunterRow; v: AnalystView }>>();
  for (const x of views) {
    const k = `${x.v.underlying}|${x.v.right}`;
    const g = groups.get(k) ?? [];
    g.push(x);
    groups.set(k, g);
  }
  for (const g of groups.values()) {
    g.sort((a, b) => b.v.conviction - a.v.conviction);
    const best = g[0];
    best.v.whyThis = explainChoice(best, g.slice(1, 4));
  }
  return views.map((x) => x.v).sort((a, b) => b.conviction - a.conviction);
}

function explainChoice(best: { row: HunterRow; v: AnalystView }, others: Array<{ row: HunterRow; v: AnalystView }>): string[] {
  const out: string[] = [];
  const bm = best.row.metrics;
  const d = bm.delta !== null ? Math.abs(bm.delta) : null;
  if (d !== null) {
    if (d >= 0.15 && d <= 0.45) out.push(`دلتا ${d.toFixed(2)}: قريب بما يكفي ليتحرك مع السهم، ورخيص بما يكفي ليتضاعف`);
    else if (d < 0.15) out.push(`دلتا ${d.toFixed(2)}: عقد بعيد — ربح كبير إذا تحرك السهم بقوة، وإلا يخسر قيمته`);
    else out.push(`دلتا ${d.toFixed(2)}: قريب من السعر — أكثر أماناً لكن المضاعف أقل`);
  }
  if (bm.dte >= 5 && bm.dte <= 21) out.push(`${Math.round(bm.dte)} يوم للانتهاء: وقت كافٍ للحركة بدون دفع ثمن وقت زائد`);
  else if (bm.dte < 5) out.push(`${Math.round(bm.dte)} أيام فقط: يحتاج الحركة سريعاً`);
  for (const o of others) {
    const om = o.row.metrics;
    const why: string[] = [];
    if (om.spreadPct !== null && bm.spreadPct !== null && om.spreadPct > bm.spreadPct + 4) why.push(`سبريده أوسع (${om.spreadPct.toFixed(0)}% مقابل ${bm.spreadPct.toFixed(0)}%)`);
    if (o.v.plan?.moveRatio && best.v.plan?.moveRatio && o.v.plan.moveRatio > best.v.plan.moveRatio * 1.3) why.push("يحتاج حركة أكبر للتعادل");
    if ((om.volOi ?? 0) < (bm.volOi ?? 0) * 0.6) why.push("المال الجديد فيه أقل");
    if (o.v.buyShare !== null && best.v.buyShare !== null && o.v.buyShare < best.v.buyShare - 0.15) why.push("نسبة الشراء فيه أقل");
    if (o.row.trap.score > best.row.trap.score + 15) why.push("إشارات الفخ فيه أعلى");
    if (why.length) out.push(`فضّلته على ${o.v.label}: ${why.slice(0, 2).join("، ")}`);
    if (out.length >= 5) break;
  }
  if (others.length === 0) out.push("العقد الوحيد النشط لهذا السهم بهذا الاتجاه");
  return out;
}
