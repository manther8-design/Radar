/**
 * Local file storage for the app's own records (v4.18): paper trades / learning and the
 * daily top board are saved as JSON files on this computer, not only in the browser.
 *   GET  /api/storage/<key>  → file contents (404 when none yet)
 *   PUT  /api/storage/<key>  → atomic write (tmp + rename) + one dated backup per day (14 kept)
 *   POST is accepted too (navigator.sendBeacon on page close).
 * Files live in ./data (or SOF_DATA_DIR). Only whitelisted keys are allowed.
 */
import { connection, NextRequest, NextResponse } from "next/server";
import { promises as fs } from "fs";
import path from "path";
import { guardRequest } from "@/lib/server/apiGuard";

const ALLOWED = new Set(["oft-learn-v1", "oft-top10-v1"]);
const MAX_BYTES = 25 * 1024 * 1024;
const KEEP_BACKUPS = 14;

function dataDir(): string {
  return path.resolve(process.env.SOF_DATA_DIR || path.join(process.cwd(), "data"));
}

async function keyOf(params: Promise<{ key: string }>): Promise<string | null> {
  const { key } = await params;
  return ALLOWED.has(key) ? key : null;
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ key: string }> }) {
  await connection();
  const guard = guardRequest(req.headers, { perMinute: 120 });
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  const key = await keyOf(ctx.params);
  if (!key) return NextResponse.json({ error: "Unknown key" }, { status: 400 });
  try {
    const file = path.join(dataDir(), `${key}.json`);
    const [text, st] = await Promise.all([fs.readFile(file, "utf8"), fs.stat(file)]);
    return new NextResponse(text, { headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Updated-At": String(Math.round(st.mtimeMs)) } });
  } catch {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
}

async function write(req: NextRequest, ctx: { params: Promise<{ key: string }> }) {
  await connection();
  const guard = guardRequest(req.headers, { perMinute: 240 });
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  const key = await keyOf(ctx.params);
  if (!key) return NextResponse.json({ error: "Unknown key" }, { status: 400 });
  const text = await req.text();
  if (text.length > MAX_BYTES) return NextResponse.json({ error: "Too large" }, { status: 413 });
  try { JSON.parse(text); } catch { return NextResponse.json({ error: "Invalid JSON" }, { status: 400 }); }
  const dir = dataDir();
  await fs.mkdir(path.join(dir, "backups"), { recursive: true });
  const file = path.join(dir, `${key}.json`);
  // Unique temp name: two tabs may save at the same moment.
  const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  await fs.writeFile(tmp, text, "utf8");
  try {
    await fs.rename(tmp, file);
  } catch {
    // Windows can refuse the replace while another program (antivirus, sync tool) holds the file.
    await fs.writeFile(file, text, "utf8");
    await fs.unlink(tmp).catch(() => undefined);
  }
  // One backup per day; prune old ones.
  const day = new Date().toISOString().slice(0, 10);
  const backup = path.join(dir, "backups", `${key}-${day}.json`);
  try { await fs.access(backup); } catch {
    await fs.copyFile(file, backup);
    const all = (await fs.readdir(path.join(dir, "backups"))).filter((f) => f.startsWith(`${key}-`)).sort();
    for (const old of all.slice(0, Math.max(0, all.length - KEEP_BACKUPS))) await fs.unlink(path.join(dir, "backups", old)).catch(() => undefined);
  }
  return NextResponse.json({ ok: true, bytes: text.length, file: path.relative(process.cwd(), file) });
}

export const PUT = write;
export const POST = write;
