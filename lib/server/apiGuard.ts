/**
 * SERVER-ONLY request guard for data API routes: optional shared access token
 * (APP_ACCESS_TOKEN) and a per-client in-memory rate limit. Never echoes secrets.
 */
import { RateLimiter } from "@/lib/providers/registry";

const buckets = new Map<string, RateLimiter>();

export interface GuardResult { ok: boolean; status?: number; error?: string }

export function guardRequest(headers: Headers, opts: { perMinute?: number } = {}): GuardResult {
  const required = process.env.APP_ACCESS_TOKEN;
  if (required) {
    const supplied = headers.get("x-app-token") ?? "";
    if (supplied.length !== required.length || !timingSafeEqual(supplied, required)) return { ok: false, status: 401, error: "Unauthorized" };
  }
  const client = (headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || headers.get("x-real-ip") || "local";
  const perMinute = opts.perMinute ?? 120;
  let b = buckets.get(client);
  if (!b) {
    if (buckets.size > 5_000) buckets.clear();
    b = new RateLimiter(perMinute, perMinute / 60);
    buckets.set(client, b);
  }
  if (!b.tryTake()) return { ok: false, status: 429, error: "Too many requests" };
  return { ok: true };
}

function timingSafeEqual(a: string, b: string): boolean {
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
