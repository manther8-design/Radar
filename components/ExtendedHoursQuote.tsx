"use client";
/**
 * Outside regular hours the free Alpaca IEX feed prints only a handful of trades, so the
 * live price can look frozen. This chip shows Yahoo's consolidated pre/post-market price
 * next to the hero price (display only — it never enters candles or engines).
 */
import * as React from "react";
import { parseYahooChart } from "@/lib/engine/watchSnapshot";

const POLL_MS = 30_000;

function nyMinuteNow(): { min: number; weekday: boolean } {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", weekday: "short", hour12: false }).formatToParts(new Date());
  const h = Number(parts.find((p) => p.type === "hour")?.value ?? 0) % 24;
  const m = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  const wd = parts.find((p) => p.type === "weekday")?.value ?? "";
  return { min: h * 60 + m, weekday: wd !== "Sat" && wd !== "Sun" };
}

export function ExtendedHoursQuote({ symbol, enabled, stale = false }: { symbol: string; enabled: boolean; stale?: boolean }) {
  const [q, setQ] = React.useState<{ price: number; changePct: number | null; session: string; at: number | null } | null>(null);
  const [active, setActive] = React.useState(false);

  React.useEffect(() => {
    const check = () => {
      const { min, weekday } = nyMinuteNow();
      setActive(enabled && weekday && min >= 240 && min < 20 * 60 && (stale || min < 570 || min >= 960));
    };
    check();
    const id = setInterval(check, 60_000);
    return () => clearInterval(id);
  }, [enabled, stale]);

  React.useEffect(() => {
    if (!active || !symbol) { setQ(null); return; }
    let alive = true;
    const ctl = new AbortController();
    const load = async () => {
      try {
        const r = await fetch(`/api/yahoo/chart/${encodeURIComponent(symbol)}?interval=1m&range=1d`, { cache: "no-store", signal: ctl.signal });
        if (!r.ok) return;
        const p = parseYahooChart(await r.json());
        if (alive && p.price) setQ({ price: p.price, changePct: p.changePct, session: p.session ?? "regular", at: p.priceAt ?? null });
      } catch { /* network / abort */ }
    };
    void load();
    const id = setInterval(load, POLL_MS);
    return () => { alive = false; ctl.abort(); clearInterval(id); };
  }, [active, symbol]);

  if (!active || !q || (q.session === "regular" && !stale)) return null;
  const label = stale && q.session === "regular" ? "السعر الحالي" : q.session === "pre" ? "قبل الافتتاح" : "بعد الإغلاق";
  const t = q.at ? new Date(q.at).toLocaleTimeString("en-GB", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit" }) : "";
  return (
    <span
      className="ext-quote"
      dir="rtl"
      title="Alpaca IEX (المجاني) لا يطبع إلا صفقات قليلة خارج الجلسة، فيبدو السعر ثابتاً. هذا سعر Yahoo المجمّع من كل البورصات — للعرض فقط ولا يدخل في الشموع أو المحركات."
    >
      <em>{label} · Yahoo</em>
      <b><bdi dir="ltr">{q.price.toFixed(2)}</bdi></b>
      {q.changePct !== null ? <small className={q.changePct >= 0 ? "up" : "down"}><bdi dir="ltr">{`${q.changePct >= 0 ? "+" : ""}${q.changePct.toFixed(2)}%`}</bdi></small> : null}
      {t ? <small><bdi dir="ltr">{t}</bdi> NY</small> : null}
    </span>
  );
}
