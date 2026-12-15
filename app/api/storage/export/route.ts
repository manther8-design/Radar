/**
 * v4.24 weekly automatic export: POST a full performance export → data/exports/sof-performance-<date>.json.
 * Keeps the newest 12 files. A copy outside the live trades file, in the same format as the
 * manual "export" button, so "⬆️ استيراد / استرجاع" can restore from it.
 */
import { connection, NextRequest, NextResponse } from "next/server";
import { promises as fs } from "fs";
import path from "path";
import { guardRequest } from "@/lib/server/apiGuard";

const MAX_BYTES = 25 * 1024 * 1024;
const KEEP = 12;

function exportsDir(): string {
  return path.join(path.resolve(process.env.SOF_DATA_DIR || path.join(process.cwd(), "data")), "exports");
}

export async function POST(req: NextRequest) {
  await connection();
  const guard = guardRequest(req.headers, { perMinute: 10 });
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  const text = await req.text();
  if (!text || text.length > MAX_BYTES) return NextResponse.json({ error: "empty or too large" }, { status: 413 });
  try {
    const d = JSON.parse(text) as { trades?: unknown };
    if (!Array.isArray(d.trades)) return NextResponse.json({ error: "no trades" }, { status: 400 });
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }
  const dir = exportsDir();
  await fs.mkdir(dir, { recursive: true });
  const day = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const file = path.join(dir, `sof-performance-${day}.json`);
  await fs.writeFile(file, text, "utf8");
  const files = (await fs.readdir(dir)).filter((f) => f.startsWith("sof-performance-") && f.endsWith(".json")).sort();
  for (const f of files.slice(0, Math.max(0, files.length - KEEP))) await fs.unlink(path.join(dir, f)).catch(() => undefined);
  return NextResponse.json({ ok: true, file: path.basename(file) });
}
