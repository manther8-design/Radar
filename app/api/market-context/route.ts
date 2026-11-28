import { connection, NextResponse } from "next/server";
import { buildMarketContext, type IndexSnapshot } from "@/lib/engine/v4/marketContext";

const INDEX_SYMBOLS = ["SPY", "QQQ", "IWM", "^VIX"] as const;
const SECTOR_SYMBOLS = ["XLK", "SMH", "XLF", "XLE", "XLY"] as const;

async function fetchIndexSnap(symbol: string): Promise<IndexSnapshot> {
  const url = `https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=5m&range=1d&includePrePost=true`;
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; stock-order-flow/4.0)",
        Accept: "application/json",
      },
      next: { revalidate: 0 },
    });
    if (!res.ok) return { symbol, price: null, changePct: null, trend: "FLAT" };
    const json = (await res.json()) as {
      chart?: {
        result?: Array<{
          meta?: {
            regularMarketPrice?: number;
            previousClose?: number;
            regularMarketPreviousClose?: number;
            chartPreviousClose?: number;
            regularMarketChangePercent?: number;
          };
          indicators?: { quote?: Array<{ close?: (number | null)[] }> };
        }>;
      };
    };
    const r = json.chart?.result?.[0];
    const meta = r?.meta ?? {};
    const closes = (r?.indicators?.quote?.[0]?.close ?? []).filter((v): v is number => v != null && Number.isFinite(v));
    const price = closes.at(-1) ?? meta.regularMarketPrice ?? null;
    const prev = meta.previousClose ?? meta.regularMarketPreviousClose ?? meta.chartPreviousClose ?? null;
    let changePct =
      meta.regularMarketChangePercent != null && Number.isFinite(meta.regularMarketChangePercent)
        ? meta.regularMarketChangePercent
        : null;
    if (price != null && prev != null && prev > 0) {
      changePct = ((price - prev) / prev) * 100;
    }
    const trend: IndexSnapshot["trend"] =
      changePct == null ? "FLAT" : changePct >= 0.25 ? "UP" : changePct <= -0.25 ? "DOWN" : "FLAT";
    return {
      symbol,
      price: price != null ? Number(price.toFixed(2)) : null,
      changePct: changePct != null ? Number(changePct.toFixed(2)) : null,
      trend,
    };
  } catch {
    return { symbol, price: null, changePct: null, trend: "FLAT" };
  }
}

export async function GET() {
  await connection();
  const [idxList, secList] = await Promise.all([
    Promise.all(INDEX_SYMBOLS.map((s) => fetchIndexSnap(s))),
    Promise.all(SECTOR_SYMBOLS.map((s) => fetchIndexSnap(s))),
  ]);
  const indices: Record<string, IndexSnapshot> = {};
  for (const x of idxList) indices[x.symbol] = x;
  const sectors: Record<string, IndexSnapshot> = {};
  for (const x of secList) sectors[x.symbol] = x;

  return NextResponse.json(buildMarketContext(indices, sectors), {
    headers: { "Cache-Control": "no-store" },
  });
}
