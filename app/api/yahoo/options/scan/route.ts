import { connection, NextRequest, NextResponse } from "next/server";
import {
  detectBatchedOptionClusters,
  type BatchedOptionsCluster,
  type OptionDirectionFilter,
  type RankedOptionContract,
} from "@/lib/engine/v4/optionsEngine";
import {
  fetchSymbolOptionsReport,
  getYahooCrumb,
} from "@/lib/server/yahooOptions";

export interface MultiOptionsScanResponse {
  scanned: number;
  availableSymbols: number;
  totalContracts: number;
  totalCallVolume: number;
  totalPutVolume: number;
  totalCallNotionalUsd: number;
  totalPutNotionalUsd: number;
  bestOpportunities: RankedOptionContract[];
  largestByVolume: RankedOptionContract[];
  batchedClusters: BatchedOptionsCluster[];
  allContracts: RankedOptionContract[];
  perSymbolSummary: Array<{
    symbol: string;
    spot: number;
    callVolume: number;
    putVolume: number;
    putCallRatio: number | null;
    avgAtmIvPct: number | null;
    batchCount: number;
  }>;
}

export async function POST(req: NextRequest) {
  await connection();
  try {
    const body = (await req.json()) as {
      symbols?: string[];
      direction?: OptionDirectionFilter;
    };
    const rawSyms = Array.isArray(body.symbols) ? body.symbols : [];
    const symbols = Array.from(
      new Set(
        rawSyms
          .map((s) => String(s).trim().toUpperCase().replace(/[^A-Z0-9.-]/g, ""))
          .filter((s) => s.length > 0 && !s.includes(".")),
      ),
    ).slice(0, 20);
    const direction: OptionDirectionFilter =
      body.direction === "CALL" || body.direction === "PUT" ? body.direction : "ALL";

    if (!symbols.length) {
      return NextResponse.json({ error: "No valid US equity symbols provided" }, { status: 400 });
    }

    const auth = await getYahooCrumb();

    // Parallel chunks of 5 to avoid throttling Yahoo
    const reports = [];
    for (let i = 0; i < symbols.length; i += 5) {
      const chunk = symbols.slice(i, i + 5);
      const batch = await Promise.all(
        chunk.map((sym) =>
          fetchSymbolOptionsReport(sym, {
            direction,
            selectedExp: "ALL",
            maxExpirations: 3,
            auth,
          }).catch(() => null),
        ),
      );
      for (const r of batch) if (r && r.available) reports.push(r);
    }

    const allContracts: RankedOptionContract[] = [];
    const bestPool: RankedOptionContract[] = [];
    const perSymbolSummary: MultiOptionsScanResponse["perSymbolSummary"] = [];
    let totalCallVolume = 0;
    let totalPutVolume = 0;
    let totalCallNotionalUsd = 0;
    let totalPutNotionalUsd = 0;

    for (const r of reports) {
      totalCallVolume += r.callVolume;
      totalPutVolume += r.putVolume;
      totalCallNotionalUsd += r.callNotionalUsd;
      totalPutNotionalUsd += r.putNotionalUsd;
      allContracts.push(...r.allContracts);
      bestPool.push(...r.contracts);
      perSymbolSummary.push({
        symbol: r.symbol,
        spot: r.spot,
        callVolume: r.callVolume,
        putVolume: r.putVolume,
        putCallRatio: r.putCallRatio,
        avgAtmIvPct: r.avgAtmIvPct,
        batchCount: r.batchedClusters.length,
      });
    }

    bestPool.sort((a, b) => b.score - a.score || b.notionalUsd - a.notionalUsd);
    const largestByVolume = [...allContracts]
      .filter((c) => c.volume > 0)
      .sort((a, b) => b.notionalUsd - a.notionalUsd || b.volume - a.volume)
      .slice(0, 60);
    const batchedClusters = detectBatchedOptionClusters(allContracts).slice(0, 30);

    const payload: MultiOptionsScanResponse = {
      scanned: symbols.length,
      availableSymbols: reports.length,
      totalContracts: allContracts.length,
      totalCallVolume,
      totalPutVolume,
      totalCallNotionalUsd,
      totalPutNotionalUsd,
      bestOpportunities: bestPool.slice(0, 50),
      largestByVolume,
      batchedClusters,
      allContracts: allContracts
        .sort((a, b) => b.volume - a.volume || b.score - a.score)
        .slice(0, 200),
      perSymbolSummary,
    };

    return NextResponse.json(payload, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    );
  }
}
