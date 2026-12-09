import { connection, NextRequest, NextResponse } from "next/server";
import { telegramConfig, sendTelegram, alreadySent, discoverChats } from "@/lib/server/telegram";
import { formatAlert, formatReport, formatTopBoard, formatRegime, formatPremarket, type TopBoardMessage } from "@/lib/notify/telegramFormat";
import { guardRequest } from "@/lib/server/apiGuard";
import type { OptionsAlert } from "@/lib/options/alertEngine";
import type { DailyReport } from "@/lib/options/dailyReport";

/**
 * GET  → { configured, tokenSet, types } ; GET ?discover=1 → recent chat ids (setup helper)
 * POST { kind: "test" } | { kind: "alerts", alerts } | { kind: "report", report }
 */
function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function GET(req: NextRequest) {
  await connection();
  const guard = guardRequest(req.headers, { perMinute: 20 });
  if (!guard.ok) return json({ error: guard.error }, guard.status);
  const cfg = telegramConfig();
  if (req.nextUrl.searchParams.get("discover") === "1") {
    if (!cfg.tokenSet) return json({ error: "Set TELEGRAM_BOT_TOKEN first" }, 400);
    return json({ chats: await discoverChats(), hint: "Send any message to your bot first, then put the chat id in TELEGRAM_CHAT_ID." });
  }
  return json({ configured: cfg.configured, tokenSet: cfg.tokenSet, types: cfg.types, sendTest: cfg.sendTest, sendReport: cfg.sendReport });
}

const isAlert = (a: unknown): a is OptionsAlert => {
  const x = a as OptionsAlert;
  return !!x && typeof x.id === "string" && typeof x.type === "string" && typeof x.label === "string" && Array.isArray(x.triggerReasons) && Array.isArray(x.negatives);
};

export async function POST(req: NextRequest) {
  await connection();
  const guard = guardRequest(req.headers, { perMinute: 60 });
  if (!guard.ok) return json({ error: guard.error }, guard.status);
  const cfg = telegramConfig();
  if (!cfg.configured) return json({ sent: 0, error: "Telegram not configured (TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID)" }, 503);
  let body: { kind?: string; alerts?: unknown[]; report?: DailyReport; top?: TopBoardMessage[]; regime?: { kind?: string; strength?: number; reasons?: unknown[] }; picks?: unknown[]; paper?: { title?: unknown; body?: unknown }; gamma?: { title?: unknown; body?: unknown } };
  try { body = await req.json(); } catch { return json({ error: "Invalid JSON" }, 400); }

  if (body.kind === "test") {
    const r = await sendTelegram("✅ <b>stockflow</b> — Telegram متصل. ستصلك التنبيهات المهمة هنا.");
    return json({ sent: r.ok ? 1 : 0, error: r.error }, r.ok ? 200 : 502);
  }
  if (body.kind === "report" && body.report && typeof body.report.date === "string") {
    if (!cfg.sendReport) return json({ sent: 0, skipped: "reports disabled" });
    if (alreadySent(`report|${body.report.date}|${body.report.test}`)) return json({ sent: 0, skipped: "duplicate" });
    const r = await sendTelegram(formatReport(body.report));
    return json({ sent: r.ok ? 1 : 0, error: r.error }, r.ok ? 200 : 502);
  }
  if (body.kind === "alerts" && Array.isArray(body.alerts)) {
    let sent = 0;
    const errors: string[] = [];
    for (const a of body.alerts.slice(0, 10)) {
      if (!isAlert(a) || !cfg.types.includes(a.type) || (a.test && !cfg.sendTest) || alreadySent(a.id)) continue;
      const r = await sendTelegram(formatAlert(a));
      if (r.ok) sent++; else errors.push(r.error ?? "error");
    }
    return json({ sent, errors });
  }
  if (body.kind === "top10" && Array.isArray(body.top)) {
    let sent = 0;
    for (const m of body.top.slice(0, 3)) {
      if (!m || typeof m.label !== "string" || typeof m.conviction !== "number" || typeof m.thesis !== "string") continue;
      if (alreadySent(`top10|${m.type}|${m.label}|${new Date().toISOString().slice(0, 10)}`)) continue;
      const r = await sendTelegram(formatTopBoard(m));
      if (r.ok) sent++;
    }
    return json({ sent });
  }
  if (body.kind === "regime" && body.regime && (body.regime.kind === "TREND_DOWN" || body.regime.kind === "TREND_UP")) {
    const day = new Date().toISOString().slice(0, 10);
    if (alreadySent(`regime|${body.regime.kind}|${day}`)) return json({ sent: 0, skipped: "duplicate" });
    const r = await sendTelegram(formatRegime(body.regime.kind, Number(body.regime.strength) || 0, (body.regime.reasons ?? []).filter((x): x is string => typeof x === "string")));
    return json({ sent: r.ok ? 1 : 0 });
  }
  if (body.kind === "premarket" && Array.isArray(body.picks)) {
    const day = new Date().toISOString().slice(0, 10);
    if (alreadySent(`premarket|${day}`)) return json({ sent: 0, skipped: "duplicate" });
    const picks = body.picks.filter((p): p is { symbol: string; score: number; gapPct: number | null; reasons: string[] } =>
      !!p && typeof (p as { symbol?: unknown }).symbol === "string" && typeof (p as { score?: unknown }).score === "number" && Array.isArray((p as { reasons?: unknown }).reasons)).slice(0, 8);
    if (!picks.length) return json({ sent: 0 });
    const r = await sendTelegram(formatPremarket(picks.map((p) => ({ ...p, reasons: p.reasons.filter((x) => typeof x === "string"), gapPct: typeof p.gapPct === "number" ? p.gapPct : null }))));
    return json({ sent: r.ok ? 1 : 0 });
  }
  if (body.kind === "paper" && body.paper && typeof body.paper.title === "string" && typeof body.paper.body === "string") {
    const title = body.paper.title.slice(0, 200), text = body.paper.body.slice(0, 600);
    if (alreadySent(`paper|${title}`)) return json({ sent: 0, skipped: "duplicate" });
    const esc = (x: string) => x.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const r = await sendTelegram(`<b>${esc(title)}</b>\n${esc(text)}\n<i>محاكاة — ليست صفقة حقيقية</i>`);
    return json({ sent: r.ok ? 1 : 0 });
  }
  if (body.kind === "gamma" && body.gamma && typeof body.gamma.title === "string" && typeof body.gamma.body === "string") {
    const title = body.gamma.title.slice(0, 200), text = body.gamma.body.slice(0, 600);
    if (alreadySent(`gamma|${title}`)) return json({ sent: 0, skipped: "duplicate" });
    const esc = (x: string) => x.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const r = await sendTelegram(`<b>${esc(title)}</b>\n${esc(text)}`);
    return json({ sent: r.ok ? 1 : 0 });
  }
  return json({ error: "Unknown kind" }, 400);
}
