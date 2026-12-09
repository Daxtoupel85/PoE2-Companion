// Item catalogue of the Items tab: every unique and every base PoB knows, in two blocks, each with a piece
// filter and a search on names and effects ("leech", "maximum life", "critical"…). When a slot is picked on
// the equipment doll, both blocks only show what fits that slot and an item goes straight into it.
import { useEffect, useMemo, useState } from "react";
import { useContextMenu, type MenuAction } from "./ContextMenu";
import { useStore } from "../store";
import * as api from "../api";
import { hoverTip, TipLines } from "./hovertip";
import { fitsSlot, kindOf, pieceOf, PIECES, slotName, type Piece } from "../itemTypes";
import { ItemArt } from "./sprites";
import { openItemEditor } from "./ItemEditor";
import { Modal } from "./ui";

type Db = { uniques: api.DbEntry[]; bases: api.DbEntry[] };
export type CatalogSort = "desc" | "asc" | "name";
const MAX_ROWS = 150;

/** The item database, loaded once (PoB reads the uniques in the background at start). */
export function useItemDb() {
  const [db, setDb] = useState<Db | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    let timer = 0;
    const load = () =>
      api.itemDb().then(
        (d) => {
          if (!alive) return;
          if (d.loading) timer = window.setTimeout(load, 800);
          setDb(d);
        },
        (e) => alive && setErr(String(e)),
      );
    void load();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, []);
  return { db, err };
}

/** Piece filter: a select of the pieces, locked to the picked slot when there is one. */
export function PieceFilter({ value, onChange, slot, onClearSlot }: { value: Piece | ""; onChange: (p: Piece | "") => void; slot?: string | null; onClearSlot?: () => void }) {
  if (slot)
    return (
      <button className="fchip on" onClick={onClearSlot} title="Show every piece again">
        {slotName(slot)} only <span aria-hidden>×</span>
      </button>
    );
  return (
    <select className="small-select" value={value} onChange={(e) => onChange(e.target.value as Piece | "")} aria-label="Piece">
      <option value="">All pieces</option>
      {PIECES.map((p) => (
        <option key={p} value={p}>
          {p}
        </option>
      ))}
    </select>
  );
}

/** Kinds present among the entries that fit the slot or piece (weapon types, armour defences…), for the type filter. */
export function kindsFor(list: { type: string; subType?: string }[], slot: string | null, piece: Piece | "") {
  if (!slot && !piece) return [];
  const set = new Set<string>();
  for (const e of list) if (slot ? fitsSlot(e.type, slot) : pieceOf(e.type) === piece) set.add(kindOf(e));
  return set.size > 1 ? [...set].sort() : [];
}

/** Type filter: weapon type, armour defence… (only when a slot or piece leaves several kinds). */
export function KindFilter({ kinds, value, onChange }: { kinds: string[]; value: string; onChange: (k: string) => void }) {
  if (!kinds.length) return null;
  return (
    <select className="small-select" value={kinds.includes(value) ? value : ""} onChange={(e) => onChange(e.target.value)} aria-label="Type">
      <option value="">All types</option>
      {kinds.map((k) => (
        <option key={k} value={k}>
          {k}
        </option>
      ))}
    </select>
  );
}

/** Order of a catalogue block: level (item level for bases) high first by default. */
export function SortSelect({ kind, value, onChange }: { kind: api.DbKind; value: CatalogSort; onChange: (v: CatalogSort) => void }) {
  const lv = kind === "base" ? "Item level" : "Level";
  return (
    <select className="small-select" value={value} onChange={(e) => onChange(e.target.value as CatalogSort)} aria-label="Order">
      <option value="desc">{lv}, high first</option>
      <option value="asc">{lv}, low first</option>
      <option value="name">Name</option>
    </select>
  );
}

export function matchWords(words: string[], name: string, mods: string[]) {
  const n = name.toLowerCase();
  const m = mods.map((x) => x.toLowerCase());
  const ok = words.every((w) => n.includes(w) || m.some((x) => x.includes(w)));
  return { ok, hits: ok && words.length ? mods.filter((_, i) => words.some((w) => m[i].includes(w) && !n.includes(w))) : [] };
}

/** One block of the catalogue (uniques or bases). */
export function CatalogBlock({
  kind,
  list,
  slot,
  q,
  piece,
  sort = "desc",
  itemKind = "",
  onCount,
  onPick,
  selectedKey,
}: {
  kind: api.DbKind;
  list: api.DbEntry[];
  slot: string | null;
  q: string;
  piece: Piece | "";
  sort?: CatalogSort;
  /** Type filter (kindOf): "" for all */
  itemKind?: string;
  /** Number of entries left by the filters */
  onCount?: (n: number) => void;
  /** Picking shows the entry outside the list (Database tab) instead of a window */
  onPick?: (e: api.DbEntry) => void;
  selectedKey?: string;
}) {
  const store = useStore();
  const [sel, setSel] = useState<api.DbEntry | null>(null);
  const level = store.overview?.level ?? 100;
  const words = useMemo(() => q.toLowerCase().split(/\s+/).filter(Boolean), [q]);
  const results = useMemo(() => {
    const out: { e: api.DbEntry; hits: string[] }[] = [];
    for (const e of list) {
      if (slot ? !fitsSlot(e.type, slot) : piece && pieceOf(e.type) !== piece) continue;
      if (itemKind && kindOf(e) !== itemKind) continue;
      const { ok, hits } = matchWords(words, `${e.name} ${e.base ?? ""} ${e.type}`, e.mods);
      if (ok) out.push({ e, hits });
    }
    if (sort !== "name") out.sort((a, b) => (sort === "desc" ? b.e.level - a.e.level : a.e.level - b.e.level) || a.e.name.localeCompare(b.e.name));
    return out;
  }, [list, slot, piece, words, sort, itemKind]);
  useEffect(() => onCount?.(results.length), [results.length, onCount]);

  const ctx = useContextMenu();
  const dbMenu = (e: api.DbEntry): MenuAction[] => {
    const add = async (equip: boolean) => {
      const r = await store.mutate(equip ? "Adding and equipping…" : "Adding…", () => api.dbAdd(kind, e.key, equip ? (slot ?? undefined) : undefined, equip));
      if (r) store.notify(r.slot ? `${e.name} equipped (${slotName(r.slot)})` : `${e.name} added to the build`);
    };
    return [
      { label: "Details…", onClick: () => (onPick ? onPick(e) : setSel(e)) },
      { label: slot ? `Equip in ${slotName(slot)}` : "Add and equip", onClick: () => void add(true) },
      { label: "Add without equipping", onClick: () => void add(false) },
      {
        label: kind === "unique" ? "Set values first…" : "Craft it first…",
        onClick: () => openItemEditor(kind === "unique" ? { mode: "unique", uniqueKey: e.key, slot: slot ?? undefined } : { mode: "create", base: e.key, slot: slot ?? undefined }),
      },
      {
        label: "Copy item text",
        separated: true,
        onClick: () =>
          void api
            .dbTooltip(kind, e.key)
            .then((t) => navigator.clipboard.writeText(t.raw))
            .then(() => store.notify(`${e.name} copied`), (err) => store.setError(String(err))),
      },
    ];
  };
  const art = (e: api.DbEntry) => <ItemArt item={{ name: e.name, title: e.name, baseName: e.base ?? e.name, rarity: kind === "unique" ? "UNIQUE" : "NORMAL" }} />;
  return (
    <>
      <ul className="db-list">
        {results.slice(0, MAX_ROWS).map(({ e, hits }) => (
          <li
            key={e.key}
            className={(selectedKey ?? sel?.key) === e.key ? "selected" : ""}
            onClick={() => (onPick ? onPick(e) : setSel(e))}
            onContextMenu={(ev) => ctx.open(ev, dbMenu(e))} {...hoverTip(`db:${kind}:${e.key}:${slot ?? ""}`, () => api.dbTooltip(kind, e.key), art(e))}>
            <div className="db-row-head">
              <span className="thumb-box">{art(e)}</span>
              <span className={kind === "unique" ? "unique-name" : "base-name"}>{e.name}</span>
              <span className="muted small">{e.base && e.base !== e.name ? e.base : e.type}</span>
              <span className="grow" />
              {e.level > 0 &&
                (kind === "base" ? (
                  <span className="tag ilvl" title="Item level: the base drops from this area level on, and the affixes it can roll depend on it">
                    ilvl {e.level}
                  </span>
                ) : (
                  <span className={`tag ${e.level > level ? "neg" : ""}`} title={e.level > level ? `Requires level ${e.level}: above your level ${level}` : `Requires level ${e.level}`}>
                    level {e.level}
                  </span>
                ))}
            </div>
            {hits.length > 0 && (
              <div className="db-hits">
                {hits.slice(0, 2).map((h, i) => (
                  <div key={i}>
                    <Highlight text={h} words={words} />
                  </div>
                ))}
              </div>
            )}
          </li>
        ))}
        {results.length > MAX_ROWS && <li className="muted small db-more">{results.length - MAX_ROWS} more: refine the search.</li>}
        {results.length === 0 && <li className="muted db-more">No item matches.</li>}
      </ul>
      {ctx.menu}
      {sel && (
        <Modal title={sel.name} onClose={() => setSel(null)}>
          <DbDetail kind={kind} entry={sel} slot={slot} onDone={() => setSel(null)} />
        </Modal>
      )}
    </>
  );
}

export function Highlight({ text, words }: { text: string; words: string[] }) {
  if (!words.length) return <>{text}</>;
  const lower = text.toLowerCase();
  const marks = new Array(text.length).fill(false);
  for (const w of words) {
    let i = lower.indexOf(w);
    while (i >= 0) {
      for (let k = i; k < i + w.length; k++) marks[k] = true;
      i = lower.indexOf(w, i + w.length);
    }
  }
  const parts: { t: string; m: boolean }[] = [];
  for (let i = 0; i < text.length; i++) {
    const last = parts[parts.length - 1];
    if (last && last.m === marks[i]) last.t += text[i];
    else parts.push({ t: text[i], m: marks[i] });
  }
  return (
    <>
      {parts.map((p, i) => (p.m ? <mark key={i}>{p.t}</mark> : <span key={i}>{p.t}</span>))}
    </>
  );
}

export function DbDetail({ kind, entry, slot, onDone }: { kind: api.DbKind; entry: api.DbEntry; slot: string | null; onDone: () => void }) {
  const store = useStore();
  const [tip, setTip] = useState<{ lines: api.TooltipLine[]; raw: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setTip(null);
    api.dbTooltip(kind, entry.key).then(setTip, (e) => setErr(String(e)));
  }, [kind, entry.key, store.version]);

  const add = async (equip: boolean) => {
    const r = await store.mutate(equip ? "Adding and equipping…" : "Adding…", () => api.dbAdd(kind, entry.key, equip ? (slot ?? undefined) : undefined, equip));
    if (r) {
      store.notify(r.slot ? `${entry.name} equipped (${slotName(r.slot)})` : `${entry.name} added to the build`);
      onDone();
    }
  };
  const craft = () => {
    onDone();
    openItemEditor(kind === "unique" ? { mode: "unique", uniqueKey: entry.key, slot: slot ?? undefined } : { mode: "create", base: entry.key, slot: slot ?? undefined });
  };

  return (
    <div className="item-detail">
      <div className="row-actions wrap">
        <button className="btn small primary" onClick={() => add(true)}>
          {slot ? `Equip in ${slotName(slot)}` : "Add and equip"}
        </button>
        <button className="btn small" onClick={craft} title={kind === "unique" ? "Set the values with gauges before adding it" : "Pick prefixes and suffixes before adding it"}>
          {kind === "unique" ? "Set values first" : "Craft it first"}
        </button>
        <button className="btn small ghost" onClick={() => add(false)}>
          Add without equipping
        </button>
        <button
          className="btn small ghost"
          onClick={async () => {
            if (!tip) return;
            await navigator.clipboard.writeText(tip.raw);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
        >
          {copied ? "Copied" : "Copy item text"}
        </button>
      </div>
      {entry.source && <p className="muted small">Source: {entry.source}</p>}
      {err && <p className="neg">{err}</p>}
      {tip ? <TipLines lines={tip.lines} /> : <p className="muted">Computing…</p>}
    </div>
  );
}
