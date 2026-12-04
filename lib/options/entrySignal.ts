/**
 * Entry signal for a Top-10 idea: WHEN to enter and at WHAT price, not only
 * what to watch. The contract waits until the STOCK confirms:
 *
 *   trigger      a level on the underlying (VWAP reclaim / 15-min breakout /
 *                day-high break for calls; mirrored for puts)
 *   confirm 4/5  new money · buy-side execution · stock tape flow ·
 *                right side of VWAP · market not against
 *   price guard  max entry price (no chasing) and reward:risk ≥ 1.6 at the ask
 *   time guard   no entries in the first 10 min, none late in the day on
 *                ≤2-DTE contracts, none the day before earnings
 *   sizing       contracts from the dollar risk per trade and the stop
 *
 * Pure function; analysis only — never places orders.
 */
import type { AnalystCheck, AnalystPlan } from "./analyst";
import { fibLeg, readFib, type FibLeg } from "./fibonacci";

export type EntryState = "WAIT" | "ARMED" | "GO" | "MISSED" | "BLOCKED";

/** Underlying intraday tape (regular session). */
export interface UnderlyingTape {
  price: number | null;
  vwap: number | null;
  hi15: number | null;
  lo15: number | null;
  dayHigh: number | null;
  dayLow: number | null;
  /** Last 15-min volume vs the session's average 15-min volume. */
  relVol15: number | null;
  /** Live equity flow imbalance (−1..1) over 5 min; null when no live prints. */
  flowImb300: number | null;
  /** Opening range (first 15 min) and session open. */
  orHigh?: number | null;
  orLow?: number | null;
  open?: number | null;
  /** Today's latest impulse leg with Fibonacci levels. */
  fib?: FibLeg | null;
  at: number;
}

export interface EntryInput {
  right: "call" | "put";
  ask: number | null;
  bid: number | null;
  mid: number | null;
  /** Contract mid when the idea entered the Top-10 (anchor for "don't chase"). */
  entryMid: number | null;
  plan: AnalystPlan | null;
  checks: AnalystCheck[];
  buyShare: number | null;
  dte: number;
  earningsInDays: number | null;
  /** Market regime multiplier for this direction (≥ 1 = not against). */
  marketModifier: number | null;
  /** Whole-market day type from the index radar. */
  dayType?: "TREND_DOWN" | "TREND_UP" | "CHOP" | "UNKNOWN";
  /** Options session (pre-market rules are stricter). */
  session?: "CLOSED" | "PRE" | "GAP" | "RTH" | "POST";
  /** Scheduled macro event that blocks new entries now (e.g. FOMC decision). */
  eventBlock?: string | null;
  /** Learned adjustment note (from paper-trade history), shown only. */
  learnedNote?: string | null;
  /** Extra context notes (GEX levels, catalysts). */
  extraNotes?: string[];
  /** Learned exit rule (stop as loss fraction, target multiple). */
  exit?: { stopFrac: number; targetMult: number } | null;
  /** Learned losing condition → block entries. */
  learnedBlock?: string | null;
}

export interface EntryConfirmation { key: string; label: string; ok: boolean | null }

export interface EntrySignal {
  state: EntryState;
  headline: string;
  trigger: { level: number; text: string } | null;
  invalidation: { level: number; text: string } | null;
  distancePct: number | null;
  confirmations: EntryConfirmation[];
  okCount: number;
  maxEntry: number | null;
  rr: number | null;
  stop: number | null;
  target: number | null;
  contracts: number;
  cost: number;
  riskDollars: number;
  notes: string[];
  /** Underlying targets from Fibonacci (leg end, 1.272 extension). */
  fibTargets?: number[];
  fib?: FibLeg | null;
  at: number;
}

export const ARM_DISTANCE_PCT = 0.35;
export const MIN_CONFIRMATIONS = 4;
export const MIN_RR = 1.6;
export const MAX_CHASE = 1.25;

const pct = (x: number, d = 2) => `${x >= 0 ? "+" : ""}${x.toFixed(d)}%`;
const r2 = (x: number) => Math.round(x * 100) / 100;

export function evaluateEntry(inp: EntryInput, tape: UnderlyingTape | null, nyMinute: number, riskDollars: number, now: number): EntrySignal {
  const call = inp.right === "call";
  const notes: string[] = [];
  const base: EntrySignal = {
    state: "WAIT", headline: "", trigger: null, invalidation: null, distancePct: null, confirmations: [], okCount: 0,
    maxEntry: null, rr: null, stop: null, target: null, contracts: 0, cost: 0, riskDollars, notes, at: now,
  };

  // Contract price guard
  const ask = inp.ask ?? inp.mid;
  const anchor = inp.entryMid ?? inp.mid;
  const maxEntry = anchor ? r2(Math.max(anchor * MAX_CHASE, inp.plan?.entryHi ?? 0)) : null;
  const stopFrac = inp.exit?.stopFrac ?? (inp.dte < 7 ? 0.4 : 0.5);
  const targetMult = inp.exit?.targetMult ?? 2;
  const stop = anchor ? r2(anchor * (1 - stopFrac)) : null;
  const target = anchor ? r2(anchor * targetMult) : null;
  const rr = ask && stop !== null && target !== null && ask > stop ? (target - ask) / (ask - stop) : null;
  Object.assign(base, { maxEntry, stop, target, rr: rr !== null ? r2(rr) : null });
  if (ask && stop !== null && ask > stop) {
    base.contracts = Math.max(0, Math.floor(riskDollars / ((ask - stop) * 100)));
    base.cost = Math.round(base.contracts * ask * 100);
  }

  // Confirmations
  const money = inp.checks.find((c) => c.key === "money");
  const price = tape?.price ?? null;
  const vwapOk = price !== null && tape?.vwap ? (call ? price > tape.vwap : price < tape.vwap) : null;
  const flowOk = tape?.flowImb300 !== null && tape?.flowImb300 !== undefined ? (call ? tape.flowImb300 > 0.1 : tape.flowImb300 < -0.1) : null;
  const conf: EntryConfirmation[] = [
    { key: "money", label: "مال جديد على العقد", ok: money ? money.status === "pass" : null },
    { key: "side", label: "التنفيذ شراء", ok: inp.buyShare !== null ? inp.buyShare >= 0.55 : null },
    { key: "flow", label: call ? "تدفق السهم شراء" : "تدفق السهم بيع", ok: flowOk },
    { key: "vwap", label: call ? "السهم فوق VWAP" : "السهم تحت VWAP", ok: vwapOk },
    { key: "market", label: "السوق العام غير معاكس", ok: inp.marketModifier !== null ? inp.marketModifier >= 1 : null },
  ];
  const fr = readFib(tape?.fib ?? null, inp.right, price);
  if (tape?.fib) {
    conf.push({ key: "fib", label: fr.label, ok: fr.ok });
    base.fib = tape.fib;
    base.fibTargets = fr.targets;
    if (fr.note) notes.push(`📐 ${fr.note}`);
  }
  base.confirmations = conf;
  base.okCount = conf.filter((c) => c.ok === true).length;
  const known = conf.filter((c) => c.ok !== null).length;
  // Unknown items can't confirm; require 4/5, or all-but-one of what is known when data is missing.
  let needed = Math.min(MIN_CONFIRMATIONS, Math.max(3, known - 1));
  // With the whole market moving the same way, one confirmation less is enough.
  if (((inp.dayType === "TREND_DOWN" && !call) || (inp.dayType === "TREND_UP" && call)) && inp.session !== "PRE") needed = Math.max(3, needed - 1);

  // Trigger & invalidation on the underlying
  if (tape && price !== null) {
    let level: number | null = null, text = "";
    if (tape.vwap && (call ? price < tape.vwap : price > tape.vwap)) {
      level = tape.vwap; text = call ? "استعادة VWAP" : "كسر VWAP لأسفل";
    } else if (call && tape.hi15 !== null) {
      level = tape.hi15; text = "اختراق قمة آخر 15 دقيقة";
      if (tape.dayHigh !== null && price >= tape.hi15 && tape.dayHigh > price && (tape.dayHigh - price) / price < 0.004) { level = tape.dayHigh; text = "اختراق قمة اليوم"; }
    } else if (!call && tape.lo15 !== null) {
      level = tape.lo15; text = "كسر قاع آخر 15 دقيقة";
      if (tape.dayLow !== null && price <= tape.lo15 && tape.dayLow < price && (price - tape.dayLow) / price < 0.004) { level = tape.dayLow; text = "كسر قاع اليوم"; }
    }
    if (level !== null) {
      base.trigger = { level: r2(level), text };
      base.distancePct = ((call ? level - price : price - level) / price) * 100;
    }
    const inv = call ? Math.min(tape.vwap ?? Infinity, tape.lo15 ?? Infinity) : Math.max(tape.vwap ?? -Infinity, tape.hi15 ?? -Infinity);
    if (Number.isFinite(inv)) base.invalidation = { level: r2(inv), text: call ? "إغلاق تحت VWAP / قاع 15 دقيقة" : "إغلاق فوق VWAP / قمة 15 دقيقة" };
  }

  // Time & event blocks
  const block = (why: string) => { base.state = "BLOCKED"; base.headline = why; return base; };
  const sess = inp.session ?? "RTH";
  if (sess === "CLOSED" || sess === "POST") return block("السوق مغلق");
  if (sess === "GAP") return block("توقف 9:25–9:30 — الخيارات لا تتداول، انتظر الافتتاح");
  if (inp.eventBlock) return block(inp.eventBlock);
  if (inp.learnedBlock) return block(`التعلّم من النتائج: ${inp.learnedBlock}`);
  if (sess === "PRE") {
    if (nyMinute < 7 * 60 + 40) return block("أول 10 دقائق من جلسة ما قبل الافتتاح");
    const spr = inp.ask && inp.bid && inp.ask > 0 ? ((inp.ask - inp.bid) / ((inp.ask + inp.bid) / 2)) * 100 : null;
    if (spr === null || spr > 15) return block(`ما قبل الافتتاح: السبريد ${spr === null ? "غير معروف" : spr.toFixed(0) + "%"} واسع — انتظر`);
    notes.push("جلسة ما قبل الافتتاح: سيولة أقل — استخدم أمر محدد السعر (Limit) فقط");
  }
  const withTrend = (inp.dayType === "TREND_DOWN" && !call) || (inp.dayType === "TREND_UP" && call);
  const againstTrend = (inp.dayType === "TREND_DOWN" && call) || (inp.dayType === "TREND_UP" && !call);
  if (againstTrend) return block(inp.dayType === "TREND_DOWN" ? "السوق في هبوط عام — لا كول اليوم" : "السوق في صعود عام — لا بوت اليوم");
  // Trend days move from the open: allow entries 5 min after the bell instead of 10.
  if (sess === "RTH" && nyMinute < 9 * 60 + (withTrend ? 35 : 40)) return block(withTrend ? "أول 5 دقائق — انتظر أول شمعة" : "أول 10 دقائق من الافتتاح — انتظر استقرار السبريد");
  if (nyMinute >= 15 * 60 + 30 && inp.dte < 2) return block("آخر 30 دقيقة لعقد ينتهي خلال يومين — مخاطرة عالية");
  if (inp.earningsInDays !== null && inp.earningsInDays >= 0 && inp.earningsInDays <= 1) return block("أرباح الشركة خلال يوم — التذبذب قد ينهار بعدها");
  if (!tape || price === null) { base.headline = "بانتظار بيانات السهم اللحظية"; return base; }

  // Chasing?
  if (ask && maxEntry !== null && ask > maxEntry) {
    base.state = "MISSED";
    base.headline = `فاتك الدخول — العقد ${r2(ask)} فوق أقصى سعر ${maxEntry}، لا تطارد`;
    return base;
  }

  const crossed = base.distancePct !== null && base.distancePct <= 0;
  const near = base.distancePct !== null && base.distancePct <= ARM_DISTANCE_PCT;
  const rrOk = rr !== null && rr >= MIN_RR;
  if (crossed && base.okCount >= needed && rrOk) {
    base.state = "GO";
    base.headline = `ادخل الآن — ${base.trigger?.text ?? "تأكيد"} مع ${base.okCount}/${conf.length} تأكيدات · حتى ${maxEntry}`;
  } else if (crossed || near) {
    base.state = "ARMED";
    const missing: string[] = [];
    if (!crossed) missing.push(`السهم على بعد ${pct(base.distancePct ?? 0)} من ${base.trigger?.level}`);
    if (base.okCount < needed) missing.push(`تأكيدات ${base.okCount}/${conf.length}`);
    if (!rrOk) missing.push(`العائد/المخاطرة ${rr !== null ? r2(rr) : "?"} أقل من ${MIN_RR}`);
    base.headline = `جاهزة للانطلاق — ينقص: ${missing.join("، ")}`;
  } else {
    base.headline = base.trigger ? `انتظر ${base.trigger.text} عند ${base.trigger.level} (${pct(base.distancePct ?? 0)})` : "انتظر مستوى دخول واضح";
  }
  if (inp.learnedNote) notes.push(inp.learnedNote);
  for (const n of inp.extraNotes ?? []) notes.push(n);
  if (tape.relVol15 !== null && tape.relVol15 < 0.7) notes.push("حجم السهم ضعيف الآن — الاختراقات أقل موثوقية");
  if (base.contracts === 0 && ask && stop !== null) notes.push(`مبلغ المخاطرة ${riskDollars}$ أقل من مخاطرة عقد واحد (${Math.round((ask - stop) * 100)}$)`);
  return base;
}

/** Intraday tape from Yahoo 5-minute bars (regular session only) + live flow. */
export function tapeFromBars(
  bars: Array<{ t: number; h: number; l: number; c: number; v: number }>,
  livePrice: number | null,
  flowImb300: number | null,
  now: number,
  nyMinuteOf: (t: number) => number,
  sameNyDay: (a: number, b: number) => boolean,
  /** Session start in NY minutes: 09:30 regular, 07:30 for the pre-market options session. */
  startMinute = 9 * 60 + 30,
): UnderlyingTape | null {
  const sess = bars.filter((b) => sameNyDay(b.t, now) && nyMinuteOf(b.t) >= startMinute && nyMinuteOf(b.t) < 16 * 60 && b.c > 0);
  if (!sess.length) return null;
  let pv = 0, vv = 0;
  for (const b of sess) { const tp = (b.h + b.l + b.c) / 3; pv += tp * b.v; vv += b.v; }
  // Completed bars only for the 15-min range (the last bar is still forming).
  const done = sess.length > 1 ? sess.slice(0, -1) : sess;
  const last3 = done.slice(-3);
  const avg15 = done.length >= 6 ? (done.reduce((s, b) => s + b.v, 0) / done.length) * 3 : null;
  const vol15 = last3.reduce((s, b) => s + b.v, 0);
  return {
    price: livePrice ?? sess[sess.length - 1].c,
    vwap: vv > 0 ? pv / vv : null,
    hi15: last3.length ? Math.max(...last3.map((b) => b.h)) : null,
    lo15: last3.length ? Math.min(...last3.map((b) => b.l)) : null,
    dayHigh: Math.max(...done.map((b) => b.h)),
    dayLow: Math.min(...done.map((b) => b.l)),
    relVol15: avg15 && avg15 > 0 ? vol15 / avg15 : null,
    flowImb300,
    orHigh: sess.length >= 3 ? Math.max(...sess.slice(0, 3).map((b) => b.h)) : null,
    orLow: sess.length >= 3 ? Math.min(...sess.slice(0, 3).map((b) => b.l)) : null,
    open: sess[0].c > 0 ? (sess[0].h + sess[0].l + sess[0].c) / 3 : null,
    fib: fibLeg(done.map((b) => ({ t: b.t, h: b.h, l: b.l }))),
    at: now,
  };
}
