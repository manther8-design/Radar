"use client";
/**
 * Watchlist editor for the options hunter: symbol chips with ✕, an add box
 * (Enter / comma / space, accepts pasted lists), and ready-made lists that can
 * replace or be added to the current list.
 */
import * as React from "react";
import { useOptionsHunterStore, MAX_HUNTER_SYMBOLS } from "@/lib/store/optionsHunterStore";
import { WATCHLIST_PRESETS } from "@/lib/options/heat";

const SYM = /^[A-Z][A-Z0-9.]{0,9}$/;
const parse = (text: string) => text.toUpperCase().split(/[\s,;،]+/).map((x) => x.trim()).filter(Boolean);

export function HunterWatchlistEditor() {
  const watchlist = useOptionsHunterStore((s) => s.watchlist);
  const setWatchlist = useOptionsHunterStore((s) => s.setWatchlist);
  const [text, setText] = React.useState("");
  const [preset, setPreset] = React.useState("");
  const [msg, setMsg] = React.useState<{ t: string; bad?: boolean } | null>(null);
  React.useEffect(() => {
    if (!msg) return;
    const id = setTimeout(() => setMsg(null), 3500);
    return () => clearTimeout(id);
  }, [msg]);

  const apply = (next: string[], note: string) => {
    const uniq = [...new Set(next)];
    if (!uniq.length) { setMsg({ t: "القائمة لا يمكن أن تكون فارغة", bad: true }); return; }
    const cut = uniq.length > MAX_HUNTER_SYMBOLS;
    setWatchlist(uniq.slice(0, MAX_HUNTER_SYMBOLS));
    setMsg({ t: cut ? `${note} — الحد ${MAX_HUNTER_SYMBOLS} سهماً، تم أخذ أول ${MAX_HUNTER_SYMBOLS}` : note, bad: cut });
  };

  const add = () => {
    const items = parse(text);
    if (!items.length) return;
    const bad = items.filter((x) => !SYM.test(x));
    const good = items.filter((x) => SYM.test(x) && !watchlist.includes(x));
    setText("");
    if (!good.length) { setMsg({ t: bad.length ? `رمز غير صالح: ${bad.join(", ")}` : "موجود في القائمة", bad: true }); return; }
    apply([...watchlist, ...good], `أُضيف ${good.join(", ")}${bad.length ? ` · تجاهل: ${bad.join(", ")}` : ""}`);
  };

  const remove = (sym: string) => {
    if (watchlist.length <= 1) { setMsg({ t: "يجب أن يبقى سهم واحد على الأقل", bad: true }); return; }
    apply(watchlist.filter((x) => x !== sym), `حُذف ${sym}`);
  };

  const usePreset = (mode: "replace" | "add") => {
    const p = WATCHLIST_PRESETS[preset];
    if (!p) { setMsg({ t: "اختر قائمة أولاً", bad: true }); return; }
    apply(mode === "replace" ? p.symbols : [...watchlist, ...p.symbols], mode === "replace" ? `تم تحميل «${p.label}»` : `أُضيفت «${p.label}»`);
  };

  return (
    <div className="hwl">
      <div className="hwl-row">
        <span className="hwl-title">قائمة المراقبة <small>{watchlist.length}/{MAX_HUNTER_SYMBOLS}</small></span>
        <div className="hwl-chips">
          {watchlist.map((s) => (
            <span key={s} className="hwl-chip">
              {s}
              <button type="button" aria-label={`حذف ${s}`} title="حذف" onClick={() => remove(s)}>✕</button>
            </span>
          ))}
        </div>
      </div>
      <div className="hwl-row">
        <input
          className="hwl-input"
          value={text}
          placeholder="أضف سهم أو أكثر: MSFT, PLTR"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }}
        />
        <button type="button" className="cor-btn" onClick={add}>+ إضافة</button>
        <span className="hwl-sep" />
        <select value={preset} onChange={(e) => setPreset(e.target.value)}>
          <option value="">— قوائم جاهزة —</option>
          {Object.entries(WATCHLIST_PRESETS).map(([k, p]) => <option key={k} value={k}>{p.label} ({p.symbols.length})</option>)}
        </select>
        <button type="button" className="cor-btn" disabled={!preset} onClick={() => usePreset("replace")} title="استبدال القائمة الحالية">استبدال</button>
        <button type="button" className="cor-btn" disabled={!preset} onClick={() => usePreset("add")} title="إضافة للقائمة الحالية">إضافة للقائمة</button>
        {msg ? <span className={`hwl-msg${msg.bad ? " is-bad" : ""}`}>{msg.t}</span> : null}
      </div>
      {preset && WATCHLIST_PRESETS[preset] ? <div className="hwl-preview">{WATCHLIST_PRESETS[preset].symbols.join(" · ")}</div> : null}
    </div>
  );
}
