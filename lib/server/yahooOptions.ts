import {
  analyzeOptionsChain,
  type OptionDirectionFilter,
  type OptionsIntelligenceReport,
  type RawOptionContract,
} from "@/lib/engine/v4/optionsEngine";

interface YahooOptionRaw {
  contractSymbol?: string;
  strike?: number;
  bid?: number;
  ask?: number;
  lastPrice?: number;
  volume?: number;
  openInterest?: number;
  impliedVolatility?: number;
  expiration?: number;
}

export async function getYahooCrumb(): Promise<{ cookie: string; crumb: string } | null> {
  try {
    const r1 = await fetch("https://fc.yahoo.com", {
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36" },
      redirect: "manual",
      next: { revalidate: 0 },
    });
    const setCookie = r1.headers.get("set-cookie") ?? "";
    const cookie = setCookie.split(";")[0] ?? "";
    if (!cookie) return null;
    const r2 = await fetch("https://query2.finance.yahoo.com/v1/test/getcrumb", {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        Cookie: cookie,
      },
      next: { revalidate: 0 },
    });
    if (!r2.ok) return null;
    const crumb = (await r2.text()).trim();
    if (!crumb || crumb.includes("<")) return null;
    return { cookie, crumb };
  } catch {
    return null;
  }
}

export async function fetchSymbolOptionsReport(
  ticker: string,
  opts: {
    direction: OptionDirectionFilter;
    selectedExp: string;
    timing?: string;
    rvPct?: number;
    maxExpirations?: number;
    auth?: { cookie: string; crumb: string } | null;
  },
): Promise<OptionsIntelligenceReport> {
  const auth = opts.auth !== undefined ? opts.auth : await getYahooCrumb();
  const headers: Record<string, string> = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
    Accept: "application/json",
  };
  if (auth?.cookie) headers.Cookie = auth.cookie;
  const q = auth?.crumb ? `?crumb=${encodeURIComponent(auth.crumb)}` : "";

  const fetchExp = async (expEpoch?: number) => {
    const sep = q ? "&" : "?";
    const url = `https://query2.finance.yahoo.com/v7/finance/options/${encodeURIComponent(ticker)}${q}${expEpoch ? `${sep}date=${expEpoch}` : ""}`;
    const res = await fetch(url, { headers, next: { revalidate: 0 } });
    if (!res.ok) return null;
    return (await res.json()) as {
      optionChain?: {
        result?: Array<{
          expirationDates?: number[];
          quote?: { regularMarketPrice?: number; preMarketPrice?: number; postMarketPrice?: number };
          options?: Array<{ expirationDate?: number; calls?: YahooOptionRaw[]; puts?: YahooOptionRaw[] }>;
        }>;
      };
    };
  };

  const first = await fetchExp();
  const r0 = first?.optionChain?.result?.[0];
  if (!r0) {
    return analyzeOptionsChain(ticker, 0, opts.direction, [], {
      realizedVolPct: opts.rvPct ?? 35,
      timing: opts.timing ?? "EARLY",
      selectedExpiration: opts.selectedExp,
    });
  }

  const spot = Number(r0.quote?.preMarketPrice ?? r0.quote?.postMarketPrice ?? r0.quote?.regularMarketPrice ?? 0);
  const nowSec = Math.floor(Date.now() / 1000);
  const allExpEpochs = r0.expirationDates ?? [];
  const availableExpirations = allExpEpochs
    .map((e) => ({
      epoch: e,
      date: new Date(e * 1000).toISOString().slice(0, 10),
      dte: Math.max(0, Math.round((e - nowSec) / 86400)),
    }))
    .filter((x) => x.dte >= 1);

  const maxExp = opts.maxExpirations ?? 5;
  let targetEpochs: number[];
  if (opts.selectedExp !== "ALL") {
    const match = availableExpirations.find((x) => x.date === opts.selectedExp);
    targetEpochs = match ? [match.epoch] : [];
  } else {
    targetEpochs = availableExpirations.filter((x) => x.dte <= 180).slice(0, maxExp).map((x) => x.epoch);
  }

  const extra = await Promise.all(targetEpochs.map((e) => fetchExp(e)));
  const allResults = (
    opts.selectedExp === "ALL"
      ? [r0, ...extra.map((x) => x?.optionChain?.result?.[0])]
      : extra.map((x) => x?.optionChain?.result?.[0])
  ).filter(Boolean);

  const seen = new Set<string>();
  const contracts: RawOptionContract[] = [];
  for (const res of allResults) {
    for (const opt of res?.options ?? []) {
      const expEpoch = opt.expirationDate ?? 0;
      const expStr = expEpoch ? new Date(expEpoch * 1000).toISOString().slice(0, 10) : "";
      const dte = Math.max(1, Math.round((expEpoch - nowSec) / 86400));
      for (const [side, arr] of [
        ["CALL", opt.calls ?? []],
        ["PUT", opt.puts ?? []],
      ] as const) {
        for (const c of arr) {
          const sym = c.contractSymbol ?? `${ticker}-${expStr}-${side}-${c.strike}`;
          if (seen.has(sym)) continue;
          seen.add(sym);
          contracts.push({
            contractSymbol: sym,
            symbol: ticker,
            type: side,
            strike: Number(c.strike ?? 0),
            expiration: expStr,
            dte,
            bid: Number(c.bid ?? 0),
            ask: Number(c.ask ?? 0),
            lastPrice: Number(c.lastPrice ?? 0),
            volume: Number(c.volume ?? 0),
            openInterest: Number(c.openInterest ?? 0),
            impliedVolatility: Number(c.impliedVolatility ?? 0),
          });
        }
      }
    }
  }

  return analyzeOptionsChain(ticker, spot, opts.direction, contracts, {
    realizedVolPct: opts.rvPct ?? 35,
    timing: opts.timing ?? "EARLY",
    selectedExpiration: opts.selectedExp,
    availableExpirations: availableExpirations.slice(0, 14).map(({ date, dte }) => ({ date, dte })),
  });
}
