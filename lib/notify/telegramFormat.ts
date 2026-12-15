/**
 * Telegram message formatting (pure). Messages use Telegram HTML parse mode;
 * every dynamic value is escaped.
 */
import type { OptionsAlert, OptionsAlertType } from "@/lib/options/alertEngine";
import { groupBets, type DailyReport } from "@/lib/options/dailyReport";

export const DEFAULT_TELEGRAM_TYPES: OptionsAlertType[] = ["EARLY WHALE", "STRONG WHALE", "EXIT WARNING"];

export function esc(v: unknown): string {
  return String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

const ICON: Partial<Record<OptionsAlertType, string>> = {
  "EARLY WHALE": "🐋", "STRONG WHALE": "🐳", "EXIT WARNING": "⚠️", "WHALE TRAP": "🪤", EXPLOSION: "🚀",
  "DORMANT AWAKENING": "👀", "PREMIUM ACCELERATION": "⚡", "CONTRACT ACCELERATION": "⚡", COOLING: "🧊", INVALIDATED: "❌",
};

export function parseAlertTypes(raw: string | undefined): OptionsAlertType[] {
  if (!raw) return DEFAULT_TELEGRAM_TYPES;
  const all = new Set<string>(["DORMANT AWAKENING", "UNUSUAL ACTIVITY", "WHALE ACTIVITY", "EARLY WHALE", "STRONG WHALE", "PREMIUM ACCELERATION", "CONTRACT ACCELERATION", "EXPLOSION", "WHALE TRAP", "EXIT WARNING", "COOLING", "INVALIDATED"]);
  const list = raw.split(",").map((s) => s.trim().toUpperCase()).filter((s) => all.has(s)) as OptionsAlertType[];
  return list.length ? list : DEFAULT_TELEGRAM_TYPES;
}

export function formatAlert(a: OptionsAlert): string {
  const lines = [
    `${a.test ? "🧪 <b>[TEST]</b> " : ""}${ICON[a.type] ?? "🔔"} <b>${esc(a.type)}</b>${a.escalation ? " ↑" : ""}`,
    `<b>${esc(a.label)}</b>`,
    `Premium: <b>${a.premium === null ? "—" : esc(a.premium.toFixed(2))}</b> · DTE ${esc(a.dte)} · State ${esc(a.state)}`,
    `Whale ${esc(a.whale)} · Early ${esc(a.early)} · Accel ${esc(a.acceleration)}`,
    `Quality ${esc(a.quality)} · Trap ${esc(a.trap)} · ${esc(a.confirmation)}`,
    esc(a.activitySummary),
  ];
  if (a.triggerReasons.length) lines.push("", "<b>لماذا؟</b>", ...a.triggerReasons.slice(0, 4).map((r) => `• ${esc(r)}`));
  if (a.negatives.length) lines.push("", "<b>سلبيات</b>", ...a.negatives.slice(0, 3).map((r) => `• ${esc(r)}`));
  lines.push("", `<i>${esc(a.dataSource)} · Data ${esc(a.dataConfidence)}/100 · ${esc(new Date(a.timestamp).toISOString().slice(11, 19))} UTC</i>`);
  lines.push("<i>تحليل فقط — ليس توصية</i>");
  return lines.join("\n").slice(0, 3900);
}

export function formatReport(r: DailyReport): string {
  const pct = (v: number | null) => (v === null ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(0)}%`);
  const lines = [
    `${r.test ? "🧪 <b>[TEST]</b> " : ""}📊 <b>تقرير ${esc(r.date)}</b>`,
    `إشارات مسجلة: <b>${r.totalSignals}</b> · وصلت +100%: <b>${r.reached100}</b> · +50%: ${r.reached50} · انهارت ≤-50%: ${r.collapsed}`,
    `متوسط MFE ${pct(r.avgMfePct)} · متوسط MAE ${pct(r.avgMaePct)} · وسيط الوقت للقمة ${r.medianTimeToPeakMin === null ? "—" : esc(Math.round(r.medianTimeToPeakMin))} د`,
  ];
  const bets = groupBets(r.rows ?? []);
  if (bets.length) {
    lines.push("", `<b>الرهانات المستقلة: ${bets.length}</b> (السهم + الاتجاه — العقود المتشابهة رهان واحد)`);
    for (const g of bets.slice(0, 6)) lines.push(`• ${esc(g.underlying)} ${g.right === "C" ? "كول ▲" : g.right === "P" ? "بوت ▼" : ""} · ${g.rows.length} عقد · أول عقد ${pct(g.first.mfePct)} · الوسيط ${pct(g.medianMfePct)}`);
  }
  if (r.paper) {
    const p = r.paper;
    lines.push("", `<b>صفقات «ادخل» اليوم (محاكاة)</b>: ${p.trades} صفقة = ${p.bets} رهاناً · رابحة ${p.betWins}/${p.bets} · ${p.dollars >= 0 ? "+" : ""}${esc(p.dollars)}$`);
  }
  if (r.byEarly.length) {
    lines.push("", "<b>حسب Early Score</b>");
    for (const b of r.byEarly) lines.push(`• ${esc(b.bucket)}: ${b.count} إشارة · MFE ${pct(b.avgMfePct)} · +100%: ${b.reached100}`);
  }
  if (r.top.length) {
    lines.push("", "<b>الأفضل</b>");
    for (const t of r.top.slice(0, 5)) lines.push(`• ${esc(t.label)} · دخول ${esc(t.entry.toFixed(2))} → قمة ${esc(t.peak.toFixed(2))} (${pct(t.mfePct)}) · E${t.early} W${t.whale}`);
  }
  if (r.worst.length) {
    lines.push("", "<b>الأسوأ</b>");
    for (const t of r.worst.slice(0, 3)) lines.push(`• ${esc(t.label)} · MAE ${pct(t.maePct)} · E${t.early} W${t.whale}`);
  }
  lines.push("", `<i>${esc(r.note)}</i>`);
  return lines.join("\n").slice(0, 3900);
}

/** Top-10 board change (added / replaced / upgraded). Input is validated by the route. */
export interface TopBoardMessage {
  type: "added" | "replaced" | "upgraded" | "go";
  label: string; conviction: number; verdict: string; thesis: string;
  mid: number | null; entryLo: number | null; entryHi: number | null; stop: number | null; t1: number | null;
  out?: string | null; rank?: number | null;
}
export function formatTopBoard(m: TopBoardMessage): string {
  if (m.type === "go") {
    const lines = ["🚀 <b>إشارة دخول</b>", `<b>${esc(m.label)}</b> · قوة ${esc(m.conviction)}/100`, esc(m.thesis)];
    lines.push(`أقصى سعر دخول ${esc(m.entryHi ?? "—")} · وقف ${esc(m.stop ?? "—")} · هدف ${esc(m.t1 ?? "—")}`);
    if (m.out) lines.push(esc(m.out));
    lines.push("<i>تحليل فقط — ليس توصية</i>");
    return lines.join("\n").slice(0, 3900);
  }
  const head = m.type === "added" ? "🏆 <b>دخلت قائمة أقوى 10</b>" : m.type === "upgraded" ? "⬆️ <b>ترقية في قائمة أقوى 10</b>" : "🔁 <b>استبدال في قائمة أقوى 10</b>";
  const v = m.verdict === "READY" ? "✅ جاهزة" : m.verdict === "WATCH" ? "👀 مراقبة" : "⛔ تجنّب";
  const lines = [head, `<b>${esc(m.label)}</b>${m.rank ? ` · #${esc(m.rank)}` : ""} · قوة ${esc(m.conviction)}/100 · ${v}`, esc(m.thesis)];
  if (m.entryLo !== null && m.entryHi !== null) lines.push(`الدخول ${esc(m.entryLo)}–${esc(m.entryHi)} · وقف ${esc(m.stop ?? "—")} · هدف ${esc(m.t1 ?? "—")}`);
  if (m.out) lines.push(`${m.type === "upgraded" ? "بدلاً من" : "خرجت"}: ${esc(m.out)}`);
  lines.push("<i>تحليل فقط — ليس توصية</i>");
  return lines.join("\n").slice(0, 3900);
}

/** Whole-market day type change (trend down / up). */
export function formatRegime(kind: "TREND_DOWN" | "TREND_UP", strength: number, reasons: string[]): string {
  const head = kind === "TREND_DOWN" ? "📉 <b>يوم هبوط عام</b>" : "📈 <b>يوم صعود عام</b>";
  const lines = [head + ` · قوة ${esc(Math.round(strength))}/100`, ...reasons.slice(0, 6).map((r) => "• " + esc(r))];
  lines.push(kind === "TREND_DOWN" ? "الرادار يمنع الكول اليوم ويعطي البوت أولوية." : "الرادار يمنع البوت اليوم ويعطي الكول أولوية.");
  lines.push("<i>تحليل فقط — ليس توصية</i>");
  return lines.join("\n").slice(0, 3900);
}

/** Pre-market scanner summary (once per day). */
export function formatPremarket(picks: Array<{ symbol: string; score: number; gapPct: number | null; reasons: string[] }>): string {
  const lines = ["🌅 <b>ماسح ما قبل الافتتاح</b>"];
  for (const p of picks.slice(0, 8)) {
    const g = p.gapPct === null ? "" : ` ${p.gapPct >= 0 ? "▲" : "▼"}${Math.abs(p.gapPct).toFixed(2)}%`;
    lines.push(`<b>${esc(p.symbol)}</b>${esc(g)} · ${esc(p.score)} — ${esc(p.reasons.slice(0, 3).join("، "))}`);
  }
  lines.push("<i>تحليل فقط — ليس توصية</i>");
  return lines.join("\n").slice(0, 3900);
}
