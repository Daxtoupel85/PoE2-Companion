// Item editor (modal): build an item from a base (prefixes and suffixes picked from lists, tier and value set
// with a gauge), take a unique and set its values, or paste an item copied with Ctrl+C (in game, on the trade
// site, in PoB). The tooltip on the right shows live what the item would change on the build (engine numbers).
//
// Pasting anywhere in the app (Ctrl+V outside a text field) opens a compact window on the pasted item: its tooltip,
// gauges for its values, Recraft, add or equip. Ctrl+C (no text selected) copies the item of the open window, or the
// item of the slot picked on the Items page, in the game's text format.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import * as api from "../api";
import { useStore } from "../store";
import { Modal, confirmAction } from "./ui";
import { TipLines } from "./hovertip";
import { ItemArt } from "./sprites";
import { looksLikeItem, RARITY_COLOR, RARITY_LABEL, slotName, typeLabel } from "../itemTypes";
import { sendRecraft } from "../craft/handoff";

type Mode = "create" | "unique" | "paste" | "edit";

/** Slot picked on the Items page: an item pasted with Ctrl+V goes there (null elsewhere). */
let pasteSlot: string | null = null;
export function setPasteSlot(slot: string | null) {
  pasteSlot = slot;
}
/** Item Ctrl+C copies: the open window's item (its text), else the item picked on the Items page (its id). */
let editorRaw: string | null = null;
let copyItemId: number | null = null;
export function setCopyItem(id: number | null) {
  copyItemId = id;
}
export interface EditorRequest {
  mode: Mode;
  slot?: string;
  replaceId?: number;
  raw?: string;
  itemId?: number;
  /** Unique from the item database to open directly */
  uniqueKey?: string;
  /** Base from the item database to start a new item from */
  base?: string;
  /** Pasted with Ctrl+V: the compact window (the item, its gauges, Recraft), without the other ways to make one */
  quick?: boolean;
}

const OPEN_EVENT = "studio:item-editor";
/** Opens the editor (from any page). */
export function openItemEditor(r: EditorRequest) {
  window.dispatchEvent(new CustomEvent<EditorRequest>(OPEN_EVENT, { detail: r }));
}

export function ItemEditorHost() {
  const store = useStore();
  const [req, setReq] = useState<EditorRequest | null>(null);
  useEffect(() => {
    const onOpen = (e: Event) => setReq((e as CustomEvent<EditorRequest>).detail);
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_EVENT, onOpen);
  }, []);
  // Ctrl+V anywhere (outside a text field): item copied in game or on the trade site
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      const text = e.clipboardData?.getData("text") ?? "";
      if (!store.overview || !looksLikeItem(text)) return;
      e.preventDefault();
      setReq({ mode: "paste", raw: text, slot: pasteSlot ?? undefined, quick: true });
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [store.overview]);
  // Ctrl+C anywhere (outside a text field, nothing selected): the item, as the game copies it
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "c" || e.shiftKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      // Text fields keep their own copy (a gauge, a checkbox or a button does not count)
      const textInput = t instanceof HTMLInputElement && !["range", "checkbox", "radio", "button", "submit", "color"].includes(t.type);
      if (t && (textInput || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (window.getSelection()?.toString()) return;
      const done = () => store.notify("Item copied: paste it in game, on the trade site, in Path of Building or here (Ctrl+V)");
      if (editorRaw) {
        e.preventDefault();
        void navigator.clipboard.writeText(editorRaw).then(done, (err) => store.setError(String(err)));
      } else if (copyItemId != null) {
        e.preventDefault();
        void api.itemTooltip(copyItemId).then((r) => navigator.clipboard.writeText(r.raw)).then(done, (err) => store.setError(String(err)));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [store]);
  if (!req || !store.overview) return null;
  return <ItemEditor key={JSON.stringify(req)} req={req} onClose={() => setReq(null)} />;
}

/** Engine calls while a gauge moves: one at a time, only the latest pending value is sent. */
function useLatest(run: (args: Parameters<typeof api.craftSet>[0]) => Promise<void>) {
  const busy = useRef(false);
  const pending = useRef<Parameters<typeof api.craftSet>[0] | null>(null);
  return (args: Parameters<typeof api.craftSet>[0]) => {
    if (busy.current) {
      pending.current = args;
      return;
    }
    busy.current = true;
    const go = async (a: Parameters<typeof api.craftSet>[0]) => {
      try {
        await run(a);
      } finally {
        const next = pending.current;
        pending.current = null;
        if (next) void go(next);
        else busy.current = false;
      }
    };
    void go(args);
  };
}

function ItemEditor({ req, onClose }: { req: EditorRequest; onClose: () => void }) {
  const store = useStore();
  const [mode, setMode] = useState<Mode>(req.mode);
  const [state, setState] = useState<api.CraftState | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [slot, setSlot] = useState<string>(req.slot ?? "");

  const apply = async (p: Promise<api.CraftState>) => {
    try {
      const s = await p;
      setState(s);
      setErr(null);
    } catch (e) {
      setErr(String(e));
    }
  };
  const live = useLatest((a) => apply(api.craftSet(a)));
  const quick = !!req.quick;
  // Ctrl+C copies this item while the window is open
  useEffect(() => {
    editorRaw = state && !state.empty ? state.raw : null;
  }, [state]);
  useEffect(() => () => void (editorRaw = null), []);

  // Starting point
  useEffect(() => {
    if (req.mode === "edit" && req.itemId) void apply(api.craftFrom({ kind: "item", id: req.itemId, slot: req.slot }));
    else if (req.uniqueKey) void apply(api.craftFrom({ kind: "unique", key: req.uniqueKey, slot: req.slot }));
    else if (req.mode === "paste" && req.raw) void apply(api.craftFrom({ kind: "raw", raw: req.raw, slot: req.slot }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A pasted item that does not fit the slot picked on the page (a helmet while a jewel socket is picked): no target
  useEffect(() => {
    if (state && slot && state.slots.length > 0 && !state.slots.includes(slot)) setSlot("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state?.slots]);

  // The target slot changes the comparison
  useEffect(() => {
    if (state && (state.slot ?? "") !== slot) live({ slot });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slot]);

  const commit = async (equip: boolean) => {
    const target = equip ? slot || state?.slot || state?.slots[0] : undefined;
    const r = await store.mutate(equip ? "Equipping the item…" : "Adding the item…", () => api.craftCommit(target, req.replaceId));
    if (r) onClose();
  };
  const [copied, setCopied] = useState(false);
  const copyText = async () => {
    if (!state?.raw) return;
    await navigator.clipboard.writeText(state.raw);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };
  const editing = req.mode === "edit" && !!req.itemId;
  const equippedSlot = editing ? req.slot : undefined;

  const title = editing ? "Edit item" : req.replaceId ? "Replace item" : quick ? "Pasted item" : "Add item";
  // In the Craft simulator: a build item as it is; a new one goes into the build's tried items first
  const canRecraftIt = !!state && !state.empty && (state.rarity === "MAGIC" || state.rarity === "RARE");
  const recraft = async () => {
    if (editing) {
      onClose();
      sendRecraft({ itemId: req.itemId!, slot: req.slot });
      return;
    }
    const r = await store.mutate("Adding the item…", () => api.craftCommit(undefined));
    if (r) {
      onClose();
      sendRecraft({ itemId: r.id, slot: slot || undefined });
    }
  };
  return (
    <Modal title={title} onClose={onClose} wide>
      <div className="editor">
        <div className="editor-left">
          {req.mode !== "edit" && !quick && (
            <div className="seg-toggle editor-modes">
              <button className={mode === "create" ? "on" : ""} onClick={() => (setMode("create"), setState(null))}>
                Craft from a base
              </button>
              <button className={mode === "unique" ? "on" : ""} onClick={() => (setMode("unique"), setState(null))}>
                Unique
              </button>
              <button className={mode === "paste" ? "on" : ""} onClick={() => (setMode("paste"), setState(null))}>
                Paste (Ctrl+V)
              </button>
            </div>
          )}
          {mode === "create" && <CreatePicker slot={slot} initialBase={req.base} onState={(p) => apply(p)} />}
          {mode === "unique" && <UniquePicker slot={slot} initial={req.uniqueKey} onState={(p) => apply(p)} />}
          {mode === "paste" && !quick && <PastePicker initial={req.raw} slot={slot} onState={(p) => apply(p)} />}
          {quick && !state && !err && <p className="muted">Reading the item…</p>}
          {quick && state && !state.empty && !state.crafted && !state.values?.length && !state.ranges.length && !state.hasQuality && !state.variants && (
            <p className="muted small">This item has no value to set: add it, equip it or recraft it.</p>
          )}

          {state && !state.empty && (
            <div className="editor-mods">
              {state.affixesLocked && (
                <p className="muted small">
                  Some modifiers do not match the affix list (crafted, fractured, desecrated, corrupted or boosted ones): change their values below instead.
                </p>
              )}
              {state.crafted && state.rarity === "RARE" && (
                <label className="field">
                  <span>Name</span>
                  <input defaultValue={state.name} onBlur={(e) => live({ name: e.target.value })} />
                </label>
              )}
              {state.runeforged !== undefined && (
                <label
                  className="check runeforge-check"
                  title="Verisium: the Runeforged version of this base has less Armour, Evasion and Energy Shield, and Runic Ward. The affixes stay."
                >
                  <input type="checkbox" checked={state.runeforged} onChange={(e) => apply(api.craftSetRuneforged(e.target.checked))} />
                  <span>Runeforged (Runic Ward)</span>
                </label>
              )}
              {state.baseVariants && (
                <label className="field">
                  <span>Base (Verisium)</span>
                  <select value={state.baseVariant ?? 1} onChange={(e) => live({ baseVariant: Number(e.target.value) })}>
                    {state.baseVariants.map((v, i) => (
                      <option key={i} value={i + 1}>
                        {v}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {state.variants && (
                <label className="field">
                  <span>Variant</span>
                  <select value={state.variant ?? 1} onChange={(e) => live({ variant: Number(e.target.value) })}>
                    {state.variants.map((v, i) => (
                      <option key={i} value={i + 1}>
                        {v}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {state.hasQuality && (
                <label className="field inline">
                  <span>Quality</span>
                  <input type="number" min={0} max={30} value={state.quality ?? 0} onChange={(e) => live({ quality: Number(e.target.value) })} />
                </label>
              )}
              {state.crafted && (
                <>
                  <h4 className="editor-h">Prefixes</h4>
                  {state.prefixes.map((a) => (
                    <AffixRow key={`p${a.index}`} kind="prefix" affix={a} onSet={live} />
                  ))}
                  <h4 className="editor-h">Suffixes</h4>
                  {state.suffixes.map((a) => (
                    <AffixRow key={`s${a.index}`} kind="suffix" affix={a} onSet={live} />
                  ))}
                </>
              )}
              {(state.values?.length ?? 0) > 0 && (
                <>
                  <h4 className="editor-h">Modifiers</h4>
                  {state.values!.map((v) => (
                    <FixedLineRow key={`${v.section}${v.index}`} line={v} onSet={live} />
                  ))}
                </>
              )}
              {state.ranges.length > 0 && (
                <>
                  <h4 className="editor-h">Values</h4>
                  {state.ranges.map((r) => (
                    <RangeRow key={`${r.section}${r.index}`} r={r} onSet={live} />
                  ))}
                </>
              )}
            </div>
          )}
          {err && <p className="neg small">{err}</p>}
        </div>

        <div className="editor-right">
          {state && !state.empty ? (
            <>
              <div className="editor-head">
                <div className={`editor-art rarity-${state.rarity.toLowerCase()}`}>
                  <ItemArt item={{ name: state.name, title: state.name, baseName: state.baseName, rarity: state.rarity }} slot={state.primarySlot} />
                </div>
                <div>
                  <div className="editor-name" style={{ color: RARITY_COLOR[state.rarity] }}>
                    {state.name}
                  </div>
                  <div className="muted small">
                    {[state.baseName, typeLabel(state.type), RARITY_LABEL[state.rarity] ?? state.rarity, state.level > 0 ? `level ${state.level}` : ""]
                      .filter(Boolean)
                      .join(", ")}
                  </div>
                </div>
              </div>
              <label className="field">
                <span>Compare with / equip in</span>
                <select value={slot || state.slot || ""} onChange={(e) => setSlot(e.target.value)}>
                  <option value="">All possible slots</option>
                  {state.slots.map((s) => (
                    <option key={s} value={s}>
                      {slotName(s)}
                    </option>
                  ))}
                </select>
              </label>
              <TipLines lines={state.lines} className="editor-tip" />
              {(state.socketLimit ?? 0) > 0 && (
                <SocketRow
                  sockets={state.sockets ?? []}
                  limit={state.socketLimit!}
                  corrupted={!!state.corrupted}
                  onSet={(i, name) => apply(api.craftSetRune(i, name))}
                  onCount={(n) => apply(api.craftSetSockets(n))}
                  onCorrupt={(on) => apply(api.craftSetCorrupted(on))}
                />
              )}
            </>
          ) : (
            <div className="card muted">
              {mode === "paste"
                ? "Copy the item in game or on the trade site (Ctrl+C), then paste it here (Ctrl+V)."
                : "Pick an item to see its tooltip and what it brings to your build."}
            </div>
          )}
        </div>
      </div>
      <div className="row-actions editor-foot">
        <button className="btn ghost small" disabled={!state?.raw} onClick={copyText}>
          {copied ? "Copied" : "Copy item text"}
        </button>
        {canRecraftIt && (
          <button
            className="btn ghost small"
            onClick={() => void recraft()}
            title={editing ? "Open this item in the Craft simulator" : "Add it to your tried items and open it in the Craft simulator"}
          >
            Recraft
          </button>
        )}
        {equippedSlot && (
          <button
            className="btn ghost small"
            onClick={async () => {
              if ((await store.mutate("Unequipping…", () => api.equipItem(equippedSlot, 0))) !== undefined) onClose();
            }}
          >
            Unequip
          </button>
        )}
        {editing && (
          <button
            className="btn ghost small danger"
            onClick={async () => {
              if ((await confirmAction("Delete this item from the build?", { confirm: "Delete" })) && (await store.mutate("Deleting the item…", () => api.deleteItem(req.itemId!))) !== undefined) onClose();
            }}
          >
            Delete
          </button>
        )}
        <span className="grow" />
        <button className="btn ghost" onClick={onClose}>
          Cancel
        </button>
        {!req.replaceId && (
          <button className="btn" disabled={!state || state.empty} onClick={() => commit(false)}>
            Add without equipping
          </button>
        )}
        <button className="btn primary" disabled={!state || state.empty || state.slots.length === 0} onClick={() => commit(true)}>
          {editing ? "Apply changes" : req.replaceId ? "Replace" : "Add and equip"}
        </button>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Starting point
// ---------------------------------------------------------------------------

let basesCache: api.CraftBases | null = null;

const typeOfBase = (b: api.CraftBases | null, base?: string) => (base && b?.types.find((t) => t.bases.some((x) => x.name === base))?.type) || "";

function CreatePicker({ slot, initialBase, onState }: { slot: string; initialBase?: string; onState: (p: Promise<api.CraftState>) => void }) {
  const [bases, setBases] = useState(basesCache);
  const [type, setType] = useState(() => typeOfBase(basesCache, initialBase));
  const [base, setBase] = useState(initialBase ?? "");
  const [rarity, setRarity] = useState("RARE");
  useEffect(() => {
    if (!basesCache)
      api.craftBases().then((b) => {
        basesCache = b;
        setBases(b);
        if (initialBase) setType(typeOfBase(b, initialBase));
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const types = useMemo(() => [...(bases?.types ?? [])].sort((a, b) => typeLabel(a.type).localeCompare(typeLabel(b.type))), [bases]);
  const list = types.find((t) => t.type === type)?.bases ?? [];
  useEffect(() => {
    if (base) onState(api.craftNew(base, rarity, slot || undefined));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base, rarity]);
  return (
    <div className="editor-pick">
      <label className="field">
        <span>Type</span>
        <select value={type} onChange={(e) => (setType(e.target.value), setBase(""))}>
          <option value="">Choose…</option>
          {types.map((t) => (
            <option key={t.type} value={t.type}>
              {typeLabel(t.type)}
            </option>
          ))}
        </select>
      </label>
      <label className="field grow">
        <span>Base</span>
        <select value={base} disabled={!type} onChange={(e) => setBase(e.target.value)}>
          <option value="">Choose…</option>
          {list.map((b) => (
            <option key={b.name} value={b.name}>
              {b.label}
              {b.level ? ` (level ${b.level})` : ""}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>Rarity</span>
        <select value={rarity} onChange={(e) => setRarity(e.target.value)}>
          <option value="NORMAL">Normal</option>
          <option value="MAGIC">Magic</option>
          <option value="RARE">Rare</option>
        </select>
      </label>
    </div>
  );
}

function UniquePicker({ slot, initial, onState }: { slot: string; initial?: string; onState: (p: Promise<api.CraftState>) => void }) {
  const [db, setDb] = useState<api.DbEntry[] | null>(null);
  const [q, setQ] = useState(initial ?? "");
  const [type, setType] = useState("");
  const [sel, setSel] = useState<string | null>(initial ?? null);
  useEffect(() => {
    api.itemDb().then((d) => setDb(d.uniques));
  }, []);
  const types = useMemo(() => [...new Set((db ?? []).map((u) => u.type))].sort((a, b) => typeLabel(a).localeCompare(typeLabel(b))), [db]);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const list = (db ?? []).filter((u) => (!type || u.type === type) && words.every((w) => `${u.name} ${u.base} ${u.mods.join(" ")}`.toLowerCase().includes(w)));
  return (
    <div className="editor-pick column">
      <div className="row-actions">
        <select value={type} onChange={(e) => setType(e.target.value)}>
          <option value="">All types</option>
          {types.map((t) => (
            <option key={t} value={t}>
              {typeLabel(t)}
            </option>
          ))}
        </select>
        <input className="grow" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or effect" />
      </div>
      <ul className="unique-pick">
        {list.slice(0, 120).map((u) => (
          <li
            key={u.key}
            className={sel === u.key ? "selected" : ""}
            onClick={() => {
              setSel(u.key);
              onState(api.craftFrom({ kind: "unique", key: u.key, slot: slot || undefined }));
            }}
          >
            <ItemArt item={{ name: u.name, title: u.name, baseName: u.base, rarity: "UNIQUE" }} className="thumb" />
            <span className="unique-name">{u.name}</span>
            <span className="muted small">{u.base}</span>
          </li>
        ))}
        {db && list.length === 0 && <li className="muted">No unique matches.</li>}
      </ul>
    </div>
  );
}

function PastePicker({ initial, slot, onState }: { initial?: string; slot: string; onState: (p: Promise<api.CraftState>) => void }) {
  const [raw, setRaw] = useState(initial ?? "");
  const timer = useRef(0);
  return (
    <div className="editor-pick column">
      <textarea
        className="paste-area"
        rows={initial ? 6 : 10}
        autoFocus={!initial}
        value={raw}
        placeholder={"Item Class: Rings\nRarity: Rare\n…"}
        onChange={(e) => {
          const v = e.target.value;
          setRaw(v);
          window.clearTimeout(timer.current);
          if (v.trim()) timer.current = window.setTimeout(() => onState(api.craftFrom({ kind: "raw", raw: v, slot: slot || undefined })), 250);
        }}
      />
      <p className="muted small">
        Hover the item in game and press <kbd>Ctrl</kbd>+<kbd>C</kbd>, or use Copy on the trade site (game client in English).
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Affixes and values
// ---------------------------------------------------------------------------

/** Replaces "(a-b)" ranges with the value at position `range` (0..1). */
function applyRange(text: string, range: number) {
  return text.replace(/\((-?[\d.]+)-(-?[\d.]+)\)/g, (_, a, b) => {
    const lo = Number(a), hi = Number(b);
    const v = lo + (hi - lo) * range;
    return String(Number.isInteger(lo) && Number.isInteger(hi) ? Math.round(v) : Math.round(v * 100) / 100);
  });
}

function AffixRow({ kind, affix, onSet }: { kind: "prefix" | "suffix"; affix: api.CraftAffix; onSet: (a: Parameters<typeof api.craftSet>[0]) => void }) {
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const mods = affix.mods ?? [];
  const n = mods.length;
  const idx = affix.modId ? Math.max(0, mods.findIndex((m) => m.id === affix.modId)) : 0;
  // One gauge for the whole family: each tier takes an equal share, the position inside the share is the value.
  const gauge = n ? (idx + affix.range) / n : 0;
  const [val, setVal] = useState(gauge);
  useEffect(() => setVal(gauge), [gauge]);
  const cur = mods[Math.min(n - 1, Math.max(0, Math.ceil(val * n) - 1))];
  const curRange = n ? val * n - Math.max(1, Math.ceil(val * n)) + 1 : 0;

  const onGauge = (v: number) => {
    setVal(v);
    const i = Math.max(1, Math.ceil(v * n));
    onSet({ affix: { kind, index: affix.index, modId: mods[i - 1].id, range: Math.max(0, Math.min(1, v * n - i + 1)) } });
  };

  return (
    <div className={`affix-row ${affix.modId ? "" : "empty"}`}>
      <div className="affix-pick">
        <button className="affix-btn" ref={btnRef} onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          <span className={`affix-kind ${kind}`}>{kind === "prefix" ? "P" : "S"}</span>
          <span className="affix-label">{affix.label ?? "None"}</span>
          <span className="caret">▾</span>
        </button>
        {open && (
          <AffixMenu
            anchor={btnRef}
            kind={kind}
            index={affix.index}
            onClose={() => setOpen(false)}
            onPick={(modId) => {
              setOpen(false);
              onSet({ affix: { kind, index: affix.index, modId, range: 0.5 } });
            }}
          />
        )}
      </div>
      {affix.modId && n > 0 && cur && (
        <div className="affix-gauge">
          <div className="gauge-track">
            {mods.map((m, i) => (
              <span key={m.id} className="gauge-tier" style={{ left: `${(i / n) * 100}%`, width: `${100 / n}%` }} title={`Tier ${m.tier}, level ${m.level}`} />
            ))}
            <input type="range" min={0} max={1} step={0.001} value={val} onChange={(e) => onGauge(Number(e.target.value))} />
          </div>
          <div className="affix-cur">
            <span className="tier-badge">T{cur.tier}</span>
            <span className="muted small">
              {cur.affix}, level {cur.level}
            </span>
            <span className="affix-val">{applyRange(cur.text, curRange)}</span>
          </div>
        </div>
      )}
    </div>
  );
}

/** Affix list, rendered in a portal at the button's position (above it when there is no room below). */
function AffixMenu({
  anchor,
  kind,
  index,
  onPick,
  onClose,
}: {
  anchor: React.RefObject<HTMLButtonElement | null>;
  kind: "prefix" | "suffix";
  index: number;
  onPick: (modId?: string) => void;
  onClose: () => void;
}) {
  const [fams, setFams] = useState<api.CraftFamily[] | null>(null);
  const [q, setQ] = useState("");
  const [pos, setPos] = useState<{ left: number; top: number; width: number; maxHeight: number } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const place = () => {
      const r = anchor.current?.getBoundingClientRect();
      if (!r) return;
      const width = Math.max(r.width, 420);
      const left = Math.min(r.left, window.innerWidth - width - 12);
      const below = window.innerHeight - r.bottom - 16;
      const above = r.top - 16;
      if (below >= 280 || below >= above) setPos({ left, top: r.bottom + 4, width, maxHeight: Math.min(420, below) });
      else {
        const h = Math.min(420, above);
        setPos({ left, top: r.top - 4 - h, width, maxHeight: h });
      }
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [anchor]);
  useEffect(() => {
    api.craftOptions(kind, index).then(setFams);
    const close = (e: Event) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || anchor.current?.contains(t)) return;
      onClose();
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("scroll", close, true);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("scroll", close, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const list = (fams ?? []).filter((f) => words.every((w) => f.label.toLowerCase().includes(w) || f.mods.some((m) => m.affix.toLowerCase().includes(w))));
  if (!pos) return null;
  return createPortal(
    <div
      className="affix-menu"
      ref={ref}
      style={{ left: pos.left, top: pos.top, width: pos.width, height: pos.maxHeight }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search an effect" aria-label="Search an effect" />
      <ul>
        <li onClick={() => onPick(undefined)} className="muted">
          None
        </li>
        {!fams && <li className="muted">Loading…</li>}
        {list.map((f) => (
          <li key={f.mods[0].id} onClick={() => onPick(f.mods[f.mods.length - 1].id)}>
            <span>{f.label}</span>
            <span className="muted small">{f.mods.length > 1 ? `${f.mods.length} tiers` : `level ${f.mods[0].level}`}</span>
          </li>
        ))}
      </ul>
    </div>,
    document.body,
  );
}

function RangeRow({ r, onSet }: { r: api.CraftState["ranges"][number]; onSet: (a: Parameters<typeof api.craftSet>[0]) => void }) {
  const [val, setVal] = useState(r.range);
  useEffect(() => setVal(r.range), [r.range]);
  return (
    <div className="range-row">
      <div className="range-text">{applyRange(r.text, val)}</div>
      <input
        type="range"
        min={0}
        max={1}
        step={0.01}
        value={val}
        onChange={(e) => {
          const v = Number(e.target.value);
          setVal(v);
          onSet({ line: { section: r.section, index: r.index, range: v } });
        }}
      />
      <span className="muted small range-src">{r.text.match(/\([^)]*\)/g)?.join(" ")}</span>
    </div>
  );
}

/** Decimals a tier range uses (1.5-2.5 → 1), so a value set on the gauge reads like the game's. */
const decimals = (...ns: number[]) => Math.max(0, ...ns.map((n) => (String(n).split(".")[1] ?? "").length));

/**
 * A fixed-value line (item copied from the game): the line, a tier tag and one gauge over the affix family's tiers
 * (each tier an equal share, as for crafted affixes), and the exact number(s). A value outside every tier (raised by
 * another modifier, for example) shows at the end of the gauge.
 */
function FixedLineRow({ line, onSet }: { line: api.FixedLine; onSet: (a: Parameters<typeof api.craftSet>[0]) => void }) {
  const tiers = line.tiers;
  const n = tiers.length;
  const first = line.values[0];
  // Where the first number sits: tier index (weakest = 0) and position inside it
  const place = (v: number) => {
    if (!n) return { k: -1, f: 0, out: 0 };
    for (let k = n - 1; k >= 0; k--) {
      const lo = tiers[k].min[0], hi = tiers[k].max[0];
      if (v >= lo - 1e-6 && v <= hi + 1e-6) return { k, f: hi > lo ? (v - lo) / (hi - lo) : 1, out: 0 };
    }
    if (v > tiers[n - 1].max[0]) return { k: n - 1, f: 1, out: 1 };
    if (v < tiers[0].min[0]) return { k: 0, f: 0, out: -1 };
    // Between two tiers: the higher one, at its bottom
    const k = tiers.findIndex((t) => t.min[0] > v);
    return { k: Math.max(0, k), f: 0, out: 0 };
  };
  const p = place(first);
  const gauge = n ? (p.k + p.f) / n : 0;
  const [val, setVal] = useState(gauge);
  const [nums, setNums] = useState(line.values.map(String));
  useEffect(() => setVal(gauge), [gauge]);
  useEffect(() => setNums(line.values.map(String)), [line.values.join(",")]);
  const send = (values: number[]) => onSet({ lineValues: { section: line.section, index: line.index, values } });
  const onGauge = (g: number) => {
    setVal(g);
    const k = Math.min(n - 1, Math.max(0, Math.ceil(g * n) - 1));
    const f = Math.max(0, Math.min(1, g * n - k));
    const t = tiers[k];
    const values = t.min.map((lo, i) => {
      const d = decimals(lo, t.max[i]);
      const x = lo + f * (t.max[i] - lo);
      return Number(x.toFixed(d));
    });
    setNums(values.map(String));
    send(values);
  };
  const shown = n ? place(Number(nums[0]) || first) : p;
  const tier = n ? tiers[shown.k] : undefined;
  const kind = line.affixType === "Prefix" ? "prefix" : line.affixType === "Suffix" ? "suffix" : null;
  return (
    <div className={`affix-row fixed-line ${line.fractured ? "src-fractured" : line.desecrated ? "src-desecrated" : line.crafted ? "src-crafted" : ""}`}>
      <div className="fixed-line-head">
        {kind && <span className={`affix-kind ${kind}`}>{kind === "prefix" ? "P" : "S"}</span>}
        <span className="fixed-line-text">{line.text}</span>
        {tier && (
          <span className={`tag ${shown.out ? "warn" : ""}`} title={shown.out > 0 ? `Above the best tier (${tier.min.join("-")}-${tier.max.join("-")}): raised by another modifier?` : shown.out < 0 ? "Below the lowest tier" : `Tier ${tier.tier} of ${n}: ${tier.min.map((lo, i) => `${lo}-${tier.max[i]}`).join(", ")}`}>
            {shown.out > 0 ? `above T1` : `T${tier.tier}`}
          </span>
        )}
      </div>
      <div className="fixed-line-ctrl">
        {n > 0 ? (
          <input type="range" min={0} max={1} step={0.005} value={val} onChange={(e) => onGauge(Number(e.target.value))} aria-label={`Value of ${line.text}`} />
        ) : (
          <span className="muted small grow">No known affix has this line: type the value.</span>
        )}
        {nums.map((x, i) => (
          <input
            key={i}
            className="cfg-num fixed-line-num"
            inputMode="decimal"
            value={x}
            onChange={(e) => setNums(nums.map((y, k) => (k === i ? e.target.value : y)))}
            onBlur={() => {
              const values = nums.map((y, k) => {
                const v = Number(y.replace(",", "."));
                return Number.isFinite(v) ? v : line.values[k];
              });
              if (values.join(",") !== line.values.join(",")) send(values);
            }}
            onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
            aria-label={`Number ${i + 1} of ${line.text}`}
          />
        ))}
      </div>
    </div>
  );
}

/** The item's sockets under its tooltip: click one to pick a rune, soul core or talisman (searchable list). */
function SocketRow({
  sockets,
  limit,
  corrupted,
  onSet,
  onCount,
  onCorrupt,
}: {
  sockets: NonNullable<api.CraftState["sockets"]>;
  limit: number;
  corrupted: boolean;
  onSet: (index: number, name: string | null) => void;
  onCount: (n: number) => void;
  onCorrupt: (on: boolean) => void;
}) {
  const extra = corrupted && sockets.length === limit;
  const [open, setOpen] = useState<number | null>(null);
  return (
    <div className="socket-row">
      <span className="muted small">Sockets</span>
      <div className="socket-row-list">
        {sockets.map((k, i) => (
          <div key={i} className="socket-cell">
            <button
              className={`socket-btn ${k.name ? "filled" : ""} ${open === i ? "on" : ""}`}
              title={k.name ? [k.name, ...k.mods, "Click to change"].join("\n") : "Empty socket: click to add a rune"}
              aria-label={k.name ? `Socket ${i + 1}: ${k.name}` : `Socket ${i + 1}: empty`}
              onClick={() => setOpen(open === i ? null : i)}
            >
              {k.name ? <ItemArt item={{ name: k.name, baseName: k.name, rarity: "NORMAL" }} /> : <span className="socket-hole" aria-hidden />}
            </button>
            {open === i && (
              <RunePicker
                current={k.name}
                onPick={(name) => {
                  setOpen(null);
                  onSet(i + 1, name);
                }}
                onClose={() => setOpen(null)}
              />
            )}
          </div>
        ))}
        {sockets.length < limit && (
          <button
            className={`socket-btn add ${corrupted && sockets.length === limit - 1 ? "corrupt" : ""}`}
            title={corrupted && sockets.length === limit - 1 ? "Add the extra socket a Vaal Orb can give a corrupted item" : "Add a socket (Artificer's Orb in game)"}
            aria-label="Add a socket"
            onClick={() => onCount(sockets.length + 1)}
          >
            <span aria-hidden>+</span>
          </button>
        )}
      </div>
      {sockets.length > 0 && (
        <button className="btn ghost small" title="Remove the last socket" onClick={() => (setOpen(null), onCount(sockets.length - 1))}>
          Remove a socket
        </button>
      )}
      <span className={`small ${extra ? "corrupt-text" : "muted"}`} title={corrupted ? "Corrupted: one socket beyond the base's maximum" : undefined}>
        {sockets.length} / {limit}
      </span>
      <label className="check small corrupt-check" title="A Vaal Orb can add one socket beyond the base's maximum. Unchecking removes that extra socket.">
        <input type="checkbox" checked={corrupted} onChange={(e) => onCorrupt(e.target.checked)} />
        <span className={corrupted ? "corrupt-text" : ""}>Corrupted</span>
      </label>
    </div>
  );
}

function RunePicker({ current, onPick, onClose }: { current?: string; onPick: (name: string | null) => void; onClose: () => void }) {
  const [list, setList] = useState<api.RuneOption[] | null>(null);
  const [q, setQ] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    api.craftRunes().then(setList, () => setList([]));
  }, []);
  useEffect(() => {
    const down = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && onClose();
    const key = (e: KeyboardEvent) => e.key === "Escape" && (e.stopPropagation(), onClose());
    window.addEventListener("mousedown", down);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("mousedown", down);
      window.removeEventListener("keydown", key, true);
    };
  }, [onClose]);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = (list ?? []).filter((r) => {
    const hay = `${r.name} ${r.lines.join(" ")}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
  const KIND: Record<string, string> = { Rune: "Runes", SoulCore: "Soul cores", Talisman: "Talismans" };
  let lastKind: string | undefined;
  return (
    <div className="rune-picker" ref={ref} role="dialog" aria-label="Pick what to socket">
      <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a rune or an effect: fire, life, spirit…" aria-label="Search runes" />
      <ul>
        {current && (
          <li>
            <button className="rune-opt clear" onClick={() => onPick(null)}>
              Empty the socket
            </button>
          </li>
        )}
        {!list && <li className="muted small">Loading…</li>}
        {list && shown.length === 0 && <li className="muted small">Nothing matches.</li>}
        {shown.slice(0, 120).map((r) => {
          const head = r.kind !== lastKind ? (KIND[r.kind ?? ""] ?? r.kind) : null;
          lastKind = r.kind;
          return (
            <li key={r.name}>
              {head && <div className="rune-kind">{head}</div>}
              <button className={`rune-opt ${r.name === current ? "on" : ""}`} onClick={() => onPick(r.name)}>
                <span className="rune-art">
                  <ItemArt item={{ name: r.name, baseName: r.name, rarity: "NORMAL" }} />
                </span>
                <span className="rune-text">
                  <b>{r.name}</b>
                  <span className="muted small">{r.lines.join(" · ")}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
