/**
 * SERVER-ONLY Telegram sender. Bot token and chat id live in server env vars.
 * De-duplicates alert ids, enforces a per-minute budget, never logs the token.
 */
import { RateLimiter } from "@/lib/providers/registry";
import { parseAlertTypes } from "@/lib/notify/telegramFormat";

export function telegramConfig() {
  const token = process.env.TELEGRAM_BOT_TOKEN || "";
  const chatId = process.env.TELEGRAM_CHAT_ID || "";
  return {
    tokenSet: token.length > 0,
    configured: token.length > 0 && chatId.length > 0,
    token, chatId,
    types: parseAlertTypes(process.env.TELEGRAM_ALERT_TYPES),
    sendTest: process.env.TELEGRAM_SEND_TEST_ALERTS !== "false",
    sendReport: process.env.TELEGRAM_DAILY_REPORT !== "false",
  };
}

const sentIds = new Set<string>();
const sentOrder: string[] = [];
const limiter = new RateLimiter(20, 20 / 60);

export function alreadySent(id: string): boolean {
  if (sentIds.has(id)) return true;
  sentIds.add(id);
  sentOrder.push(id);
  if (sentOrder.length > 2000) sentIds.delete(sentOrder.shift()!);
  return false;
}

export async function sendTelegram(text: string): Promise<{ ok: boolean; error?: string }> {
  const cfg = telegramConfig();
  if (!cfg.configured) return { ok: false, error: "Telegram not configured" };
  if (!limiter.tryTake()) return { ok: false, error: "Telegram local rate limit" };
  try {
    const res = await fetch(`https://api.telegram.org/bot${cfg.token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: cfg.chatId, text, parse_mode: "HTML", disable_web_page_preview: true }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { description?: string };
      return { ok: false, error: `Telegram HTTP ${res.status}${body.description ? `: ${body.description}` : ""}` };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error && e.name === "TimeoutError" ? "Telegram timeout" : "Telegram unreachable" };
  }
}

/** Lists chats that recently messaged the bot (to find TELEGRAM_CHAT_ID). */
export async function discoverChats(): Promise<Array<{ id: number; name: string; type: string }>> {
  const cfg = telegramConfig();
  if (!cfg.tokenSet) return [];
  const res = await fetch(`https://api.telegram.org/bot${cfg.token}/getUpdates?limit=50`, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) return [];
  const json = (await res.json()) as { result?: Array<{ message?: { chat?: { id: number; type: string; first_name?: string; title?: string; username?: string } } }> };
  const map = new Map<number, { id: number; name: string; type: string }>();
  for (const u of json.result ?? []) {
    const c = u.message?.chat;
    if (c) map.set(c.id, { id: c.id, type: c.type, name: c.title ?? c.first_name ?? c.username ?? "" });
  }
  return [...map.values()];
}
