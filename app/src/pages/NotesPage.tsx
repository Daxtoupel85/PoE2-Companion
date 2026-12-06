// Build notes, saved in the build file like PoB's Notes tab. The tab opens on the notes as they read; "Modify" opens
// the editor (toolbar, colours, live preview). The text stays readable in PoB:
//   - PoB colour codes (^7, ^xRRGGBB), so notes written in PoB keep their colours;
//   - light markup: "# " / "## " / "### " headings, "- " lists, "1. " numbered lists, "> " quotes, "---" divider,
//     **bold**, *italic*, __underline__, ~~strike~~;
//   - mentions typed with "#": #[unique:Name], #[base:Name], #[gem:Name], #[node:Name]. Hovering one shows its tooltip.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import * as api from "../api";
import { useStore } from "../store";
import { setShared, usePageData } from "../hooks";
import { hoverTip } from "../components/hovertip";
import { loadTreeData } from "./TreePage";

// Palette of the colour menu: PoB's own colour codes (Data/Global.lua) first, so notes keep their meaning in PoB
const PALETTE: { group: string; colours: [string, string][] }[] = [
  {
    group: "Items",
    colours: [
      ["Normal", "^xC8C8C8"],
      ["Magic", "^x8888FF"],
      ["Rare", "^xFFFF77"],
      ["Unique", "^xAF6025"],
      ["Gem", "^x74CABF"],
      ["Currency", "^xAA9E82"],
    ],
  },
  {
    group: "Damage",
    colours: [
      ["Physical", "^xC8C2B4"],
      ["Fire", "^xB97123"],
      ["Cold", "^x3F6DB3"],
      ["Lightning", "^xADAA47"],
      ["Chaos", "^xD02090"],
    ],
  },
  {
    group: "Resources and notes",
    colours: [
      ["Life", "^xE05030"],
      ["Mana", "^x7070FF"],
      ["Energy shield", "^x88FFFF"],
      ["Gold", "^xE8C77A"],
      ["Positive", "^x33FF77"],
      ["Negative", "^xDD0022"],
    ],
  },
];
// ^0 to ^9, as SimpleGraphic draws them
const DIGIT = ["#000000", "#ff0000", "#00ff00", "#0000ff", "#ffff00", "#ff00ff", "#00ffff", "#ffffff", "#b3b3b3", "#666666"];

// ---------------------------------------------------------------------------
// Mentions: what can be named with "#", found in the engine's data

export type MentionKind = "unique" | "base" | "gem" | "node";
const KIND_LABEL: Record<MentionKind, string> = { unique: "Unique", base: "Base", gem: "Gem", node: "Passive" };
interface MentionEntry {
  kind: MentionKind;
  name: string;
  /** Item database key, gem id or node id */
  key: string;
  sub?: string;
}

let sourcesP: Promise<MentionEntry[]> | null = null;
/** Every name a note can mention (uniques, bases, gems, notable and keystone passives), loaded once. */
function mentionSources(): Promise<MentionEntry[]> {
  if (sourcesP) return sourcesP;
  const p = Promise.all([api.itemDb().catch(() => null), api.gemList().catch(() => []), loadTreeData().catch(() => null)]).then(([db, gems, tree]) => {
    const out: MentionEntry[] = [];
    for (const u of db?.uniques ?? []) out.push({ kind: "unique", name: u.name, key: u.key, sub: u.base });
    for (const b of db?.bases ?? []) out.push({ kind: "base", name: b.name, key: b.key, sub: b.type });
    for (const g of gems) out.push({ kind: "gem", name: g.name, key: g.id, sub: g.support ? "Support" : g.gemType });
    const seen = new Set<string>();
    for (const n of tree?.nodes ?? []) {
      if ((n.type !== "Notable" && n.type !== "Keystone") || !n.name || seen.has(n.name)) continue;
      seen.add(n.name);
      out.push({ kind: "node", name: n.name, key: String(n.id), sub: n.type });
    }
    // The item database may still be loading: ask again next time
    if (!db || db.loading) sourcesP = null;
    return out;
  });
  sourcesP = p;
  return p;
}

function findMention(list: MentionEntry[], kind: MentionKind, name: string) {
  const low = name.toLowerCase();
  return list.find((e) => e.kind === kind && e.name.toLowerCase() === low);
}

/** Tooltip of a mention, as elsewhere in the app (engine tooltips for items and gems, the node's stats for passives). */
async function mentionTip(kind: MentionKind, name: string): Promise<{ lines: api.TooltipLine[] }> {
  const e = findMention(await mentionSources(), kind, name);
  if (!e) return { lines: [{ segs: [{ t: `${name}: not found in the game data` }] }] };
  if (kind === "unique" || kind === "base") return api.dbTooltip(kind, e.key);
  if (kind === "gem") return api.gemTooltip({ gemId: e.key });
  const tree = await loadTreeData();
  const n = tree.nodes.find((x) => String(x.id) === e.key);
  return {
    lines: [
      { segs: [{ t: e.name, c: "#e8d6a8" }], size: 20, center: true },
      { segs: [{ t: n?.type ?? "Passive", c: "#a1a1a8" }], center: true },
      { sep: true },
      ...(n?.stats ?? []).map((s) => ({ segs: [{ t: s, c: "#8888ff" }], center: true })),
    ],
  };
}

// ---------------------------------------------------------------------------
// Reading view

function Mention({ kind, name }: { kind: MentionKind; name: string }) {
  return (
    <span className={`mention mention-${kind}`} {...hoverTip(`mention:${kind}:${name}`, () => mentionTip(kind, name))}>
      {name}
    </span>
  );
}

/** One line of notes: colour codes, bold / italic / underline / strike markers and mentions. The colour carries over
 * to the next lines, as in PoB. */
function inline(raw: string, colour: { c?: string }): ReactNode[] {
  const out: ReactNode[] = [];
  const st = { b: false, i: false, u: false, s: false };
  const re = /\^x([0-9a-fA-F]{6})|\^(\d)|\*\*|__|~~|\*|#\[(unique|base|gem|node):([^\]\n]+)\]/g;
  let pos = 0;
  let m: RegExpExecArray | null;
  const push = (t: string) => {
    if (!t) return;
    const style: React.CSSProperties = {};
    if (colour.c) style.color = colour.c;
    if (st.b) style.fontWeight = 700;
    if (st.i) style.fontStyle = "italic";
    const deco = [st.u && "underline", st.s && "line-through"].filter(Boolean).join(" ");
    if (deco) style.textDecoration = deco;
    out.push(
      <span key={out.length} style={style}>
        {t}
      </span>,
    );
  };
  while ((m = re.exec(raw))) {
    push(raw.slice(pos, m.index));
    pos = m.index + m[0].length;
    if (m[1]) colour.c = `#${m[1]}`;
    else if (m[2]) colour.c = m[2] === "7" ? undefined : DIGIT[Number(m[2])];
    else if (m[0] === "**") st.b = !st.b;
    else if (m[0] === "__") st.u = !st.u;
    else if (m[0] === "~~") st.s = !st.s;
    else if (m[0] === "*") st.i = !st.i;
    else out.push(<Mention key={out.length} kind={m[3] as MentionKind} name={m[4].trim()} />);
  }
  push(raw.slice(pos));
  return out;
}

/** Notes as they read: headings, lists, quotes, dividers, colours, styles and mentions. */
export function RichNotes({ text, maxLines }: { text: string; maxLines?: number }) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const shown = maxLines ? lines.slice(0, maxLines) : lines;
  const colour: { c?: string } = {};
  const blocks: ReactNode[] = [];
  let list: { ordered: boolean; items: ReactNode[] } | null = null;
  const flush = () => {
    if (!list) return;
    const Tag = list.ordered ? "ol" : "ul";
    blocks.push(<Tag key={blocks.length}>{list.items}</Tag>);
    list = null;
  };
  for (const raw of shown) {
    let m: RegExpMatchArray | null;
    if ((m = raw.match(/^\s*([-*])\s+(.*)$/)) || (m = raw.match(/^\s*(\d+)[.)]\s+(.*)$/))) {
      const ordered = /\d/.test(m[1]);
      if (!list || list.ordered !== ordered) {
        flush();
        list = { ordered, items: [] };
      }
      list.items.push(<li key={list.items.length}>{inline(m[2], colour)}</li>);
      continue;
    }
    flush();
    if ((m = raw.match(/^(#{1,3})\s+(.*)$/))) {
      const level = m[1].length;
      const H = (["h2", "h3", "h4"] as const)[level - 1];
      blocks.push(<H key={blocks.length}>{inline(m[2], colour)}</H>);
    } else if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(raw)) blocks.push(<hr key={blocks.length} />);
    else if ((m = raw.match(/^>\s?(.*)$/))) blocks.push(<blockquote key={blocks.length}>{inline(m[1], colour)}</blockquote>);
    else if (!raw.trim()) blocks.push(<div key={blocks.length} className="notes-gap" />);
    else blocks.push(<p key={blocks.length}>{inline(raw, colour)}</p>);
  }
  flush();
  return <div className="notes-rich">{blocks}</div>;
}

// ---------------------------------------------------------------------------
// Editor helpers

/** Pixel position of the caret inside a textarea (a hidden copy of its text up to the caret). */
function caretPoint(el: HTMLTextAreaElement, pos: number) {
  const div = document.createElement("div");
  const cs = getComputedStyle(el);
  for (const p of ["fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing", "paddingTop", "paddingLeft", "paddingRight", "borderTopWidth", "borderLeftWidth", "boxSizing", "whiteSpace", "wordWrap", "tabSize"] as const)
    div.style[p] = cs[p];
  div.style.position = "absolute";
  div.style.visibility = "hidden";
  div.style.whiteSpace = "pre-wrap";
  div.style.overflowWrap = "anywhere";
  div.style.width = `${el.clientWidth}px`;
  div.textContent = el.value.slice(0, pos);
  const mark = document.createElement("span");
  mark.textContent = "​";
  div.appendChild(mark);
  document.body.appendChild(div);
  const top = mark.offsetTop - el.scrollTop;
  const left = mark.offsetLeft;
  const lh = parseFloat(cs.lineHeight) || 20;
  document.body.removeChild(div);
  return { top: top + lh, left, lh };
}

/** "#" query just before the caret: a mention being typed. */
function mentionQuery(text: string, caret: number) {
  const before = text.slice(0, caret);
  const m = before.match(/(^|[\s(])#([^\s#[\]][^#[\]\n]{0,40})?$/);
  if (!m) return null;
  const q = m[2] ?? "";
  return { start: caret - q.length - 1, q };
}

const Icon = ({ d, size = 16 }: { d: ReactNode; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {d}
  </svg>
);
const STYLE_TOOLS: { id: string; icon: ReactNode; title: string; wrap: string; key?: string }[] = [
  { id: "b", icon: <Icon d={<path d="M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z" />} />, title: "Bold (Ctrl+B)", wrap: "**", key: "b" },
  { id: "i", icon: <Icon d={<path d="M14 5h-4M14 19h-4M14.5 5 9.5 19" />} />, title: "Italic (Ctrl+I)", wrap: "*", key: "i" },
  { id: "u", icon: <Icon d={<path d="M7 4v7a5 5 0 0 0 10 0V4M5 20h14" />} />, title: "Underline (Ctrl+U)", wrap: "__", key: "u" },
  { id: "s", icon: <Icon d={<path d="M5 12h14M16.5 7.5C16 5.8 14.2 5 12 5c-2.6 0-4.5 1.2-4.5 3.2 0 1.6 1.2 2.4 3 3M8 16.5c.6 1.7 2.2 2.5 4.3 2.5 2.7 0 4.7-1.2 4.7-3.4 0-.9-.3-1.6-.9-2.1" />} />, title: "Strike through (Ctrl+Shift+X)", wrap: "~~" },
];
const LINE_TOOLS: { id: string; icon: ReactNode; title: string; prefix: string }[] = [
  { id: "ul", icon: <Icon d={<path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01" />} />, title: "Bullet list", prefix: "- " },
  { id: "ol", icon: <Icon d={<path d="M10 6h10M10 12h10M10 18h10M4 4.5h1.5V9M4 9h3M4 14.5c0-.8.7-1.5 1.5-1.5S7 13.7 7 14.5c0 1-3 2.2-3 4h3" />} />, title: "Numbered list", prefix: "1. " },
  { id: "q", icon: <Icon d={<path d="M6 7h4v4c0 3-1.5 5-4 6M14 7h4v4c0 3-1.5 5-4 6" />} />, title: "Quote", prefix: "> " },
];
const BLOCKS: { label: string; prefix: string; className: string }[] = [
  { label: "Text", prefix: "", className: "" },
  { label: "Big heading", prefix: "# ", className: "h1" },
  { label: "Heading", prefix: "## ", className: "h2" },
  { label: "Small heading", prefix: "### ", className: "h3" },
];
type ViewMode = "write" | "split" | "read";

// ---------------------------------------------------------------------------

export function NotesPage() {
  const store = useStore();
  const { data, error } = usePageData(api.getNotes);
  const [text, setText] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [state, setState] = useState<"saved" | "typing" | "error">("saved");
  const area = useRef<HTMLTextAreaElement>(null);
  const timer = useRef<number>(0);
  const pending = useRef<string | null>(null);
  const pendingBuild = useRef<string | null>(null);
  const versionRef = useRef(store.version);
  versionRef.current = store.version;
  const buildKeyRef = useRef("");
  buildKeyRef.current = `${store.path ?? ""}|${store.overview?.name ?? ""}`;
  // Mention being typed: list of matches and where to show it
  const [sources, setSources] = useState<MentionEntry[] | null>(null);
  const [mq, setMq] = useState<{ start: number; q: string; top: number; left: number; up?: boolean; lh: number } | null>(null);
  const [mSel, setMSel] = useState(0);
  const [mode, setMode] = useState<ViewMode>(() => (localStorage.getItem("notes:mode") as ViewMode) || "split");
  const [lastColour, setLastColour] = useState(() => localStorage.getItem("notes:colour") || "^xAF6025");
  const [menu, setMenu] = useState<"colour" | "block" | null>(null);
  const [lineKind, setLineKind] = useState(0);
  useEffect(() => localStorage.setItem("notes:mode", mode), [mode]);
  useEffect(() => {
    if (!menu) return;
    const away = (e: PointerEvent) => !(e.target as HTMLElement).closest(".notes-menu-wrap") && setMenu(null);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setMenu(null);
    window.addEventListener("pointerdown", away);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("pointerdown", away);
      window.removeEventListener("keydown", esc);
    };
  }, [menu]);

  // New build (or notes changed elsewhere): show its notes
  useEffect(() => {
    if (data && pending.current === null) setText(data.text);
  }, [data]);
  useEffect(() => {
    if (editing) void mentionSources().then(setSources);
  }, [editing]);

  const send = async () => {
    const t = pending.current;
    if (t === null) return;
    pending.current = null;
    // Another build was opened before the text was sent: it belongs to the previous build, drop it
    if (pendingBuild.current !== buildKeyRef.current) return;
    try {
      await api.setNotes(t);
      setShared(api.getNotes, versionRef.current, { text: t, segs: [] });
      store.markDirty();
      setState(pending.current === null ? "saved" : "typing");
    } catch {
      setState("error");
    }
  };
  // Leaving the tab: send what is still waiting
  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
      void send();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const change = (t: string) => {
    setText(t);
    pending.current = t;
    pendingBuild.current = buildKeyRef.current;
    setState("typing");
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void send(), 500);
  };

  /** Replaces [a, b) with `piece` and puts the caret / selection back. */
  const edit = (a: number, b: number, piece: string, selFrom?: number, selTo?: number) => {
    const el = area.current;
    if (!el || text === null) return;
    const next = text.slice(0, a) + piece + text.slice(b);
    change(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(selFrom ?? a + piece.length, selTo ?? selFrom ?? a + piece.length);
    });
  };
  const wrap = (marker: string) => {
    const el = area.current;
    if (!el || text === null) return;
    const a = el.selectionStart, b = el.selectionEnd;
    const sel = text.slice(a, b);
    // Already wrapped: unwrap
    if (text.slice(a - marker.length, a) === marker && text.slice(b, b + marker.length) === marker) {
      edit(a - marker.length, b + marker.length, sel, a - marker.length, b - marker.length);
      return;
    }
    edit(a, b, `${marker}${sel}${marker}`, a + marker.length, b + marker.length);
  };
  const prefix = (p: string) => {
    const el = area.current;
    if (!el || text === null) return;
    const a = text.lastIndexOf("\n", el.selectionStart - 1) + 1;
    let b = text.indexOf("\n", el.selectionEnd);
    if (b < 0) b = text.length;
    const lines = text.slice(a, b).split("\n");
    const strip = (l: string) => l.replace(/^(#{1,3}\s+|[-*]\s+|\d+[.)]\s+|>\s?)/, "");
    // Every line already has it: remove it; else set it (replacing another heading / list / quote marker)
    const all = p !== "" && lines.every((l) => (p === "1. " ? /^\d+[.)]\s/.test(l) : l.startsWith(p)));
    const out = lines.map((l, i) => (all || p === "" ? strip(l) : (p === "1. " ? `${i + 1}. ` : p) + strip(l))).join("\n");
    edit(a, b, out, a, a + out.length);
  };
  const insertColour = (code: string) => {
    const el = area.current;
    if (!el || text === null) return;
    if (code !== "^7") {
      setLastColour(code);
      localStorage.setItem("notes:colour", code);
    }
    setMenu(null);
    const a = el.selectionStart, b = el.selectionEnd;
    // Colours the selection (then back to normal), or starts a colour at the cursor
    const piece = a !== b ? `${code}${text.slice(a, b)}^7` : code;
    edit(a, b, piece);
  };
  const insertMention = () => {
    const el = area.current;
    if (!el || text === null) return;
    const a = el.selectionStart;
    const space = a > 0 && !/\s/.test(text[a - 1]) ? " " : "";
    edit(a, el.selectionEnd, `${space}#`);
    requestAnimationFrame(() => updateMention());
  };

  const matches = useMemo(() => {
    if (!mq || !sources) return [];
    const q = mq.q.toLowerCase().trim();
    if (!q) return [];
    const starts: MentionEntry[] = [], has: MentionEntry[] = [];
    for (const e of sources) {
      const n = e.name.toLowerCase();
      if (n.startsWith(q)) starts.push(e);
      else if (n.includes(q)) has.push(e);
      if (starts.length >= 10) break;
    }
    return [...starts, ...has].slice(0, 10);
  }, [mq, sources]);

  const updateMention = () => {
    const el = area.current;
    if (!el) return;
    const caret = el.selectionStart;
    if (caret !== el.selectionEnd) return setMq(null);
    const found = mentionQuery(el.value, caret);
    if (!found) return setMq(null);
    const pt = caretPoint(el, found.start);
    // Above the line when the list would go past the bottom of the window and there is room above
    const box = el.getBoundingClientRect();
    const up = box.top + pt.top + 270 > window.innerHeight && box.top + pt.top - pt.lh > 280;
    setMq({ ...found, top: pt.top + el.offsetTop, up, lh: pt.lh, left: Math.min(pt.left + el.offsetLeft, el.clientWidth - 300) });
    setMSel(0);
  };
  const pickMention = (e: MentionEntry) => {
    const el = area.current;
    if (!el || !mq || text === null) return;
    const caret = el.selectionStart;
    edit(mq.start, caret, `#[${e.kind}:${e.name}] `);
    setMq(null);
  };

  const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (mq && matches.length) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        setMSel((i) => (i + (e.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        pickMention(matches[mSel]);
        return;
      }
    }
    if (mq && e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setMq(null);
      return;
    }
    if (e.ctrlKey && !e.altKey && !e.shiftKey) {
      const tool = STYLE_TOOLS.find((t) => t.key === e.key.toLowerCase());
      if (tool) {
        e.preventDefault();
        wrap(tool.wrap);
      }
    }
    if (e.ctrlKey && e.shiftKey && !e.altKey && e.key.toLowerCase() === "x") {
      e.preventDefault();
      wrap("~~");
    }
  };
  /** Kind of the caret's line (text or heading), for the block menu's label. */
  const readLine = () => {
    const el = area.current;
    if (!el || text === null) return;
    const a = text.lastIndexOf("\n", el.selectionStart - 1) + 1;
    const m = text.slice(a, a + 4).match(/^(#{1,3})\s/);
    setLineKind(m ? m[1].length : 0);
  };

  if (error) return <div className="page-inner neg">{error}</div>;
  if (text === null) return <div className="page-inner muted">Loading…</div>;

  const status = state === "typing" ? "Editing…" : state === "error" ? "Could not keep the last change" : store.dirty ? "Kept in the build (save the build to write the file)" : "Up to date";

  if (!editing)
    return (
      <div className="page-inner notes-page narrow">
        <div className="page-head">
          <h2>Notes</h2>
          <div className="row-actions">
            {state === "error" && <span className="small neg">{status}</span>}
            {text.trim() && (
              <button className="btn primary" onClick={() => setEditing(true)}>
                Modify
              </button>
            )}
          </div>
        </div>
        <section className="card notes-read">
          {text.trim() ? (
            <RichNotes text={text} />
          ) : (
            <div className="notes-empty">
              <p className="muted">No notes yet: leveling steps, gear to buy, gem swaps… They are saved in the build file and show in PoB too.</p>
              <button className="btn" onClick={() => setEditing(true)}>
                Write notes
              </button>
            </div>
          )}
        </section>
      </div>
    );

  return (
    <div className="page-inner notes-page">
      <div className="page-head">
        <h2>Notes</h2>
        <div className="row-actions">
          <span className={`small ${state === "error" ? "neg" : "muted"}`}>{status}</span>
          <button
            className="btn primary"
            onClick={() => {
              window.clearTimeout(timer.current);
              void send();
              setMq(null);
              setEditing(false);
            }}
          >
            Done
          </button>
        </div>
      </div>

      <div className="notes-toolbar" role="toolbar" aria-label="Formatting">
        <div className="notes-menu-wrap">
          <button className="notes-tool notes-block-btn" title="Text or heading" aria-haspopup="menu" aria-expanded={menu === "block"} onMouseDown={(e) => e.preventDefault()} onClick={() => setMenu(menu === "block" ? null : "block")}>
            {BLOCKS[lineKind].label}
            <Icon size={12} d={<path d="m6 9 6 6 6-6" />} />
          </button>
          {menu === "block" && (
            <div className="notes-menu" role="menu">
              {BLOCKS.map((b, i) => (
                <button
                  key={b.label}
                  role="menuitem"
                  className={`notes-menu-item ${b.className} ${i === lineKind ? "on" : ""}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    prefix(b.prefix);
                    setLineKind(i);
                    setMenu(null);
                  }}
                >
                  {b.label}
                </button>
              ))}
            </div>
          )}
        </div>
        <span className="notes-tool-sep" />
        {STYLE_TOOLS.map((t) => (
          <button key={t.id} className="notes-tool icon" title={t.title} aria-label={t.title} onMouseDown={(e) => e.preventDefault()} onClick={() => wrap(t.wrap)}>
            {t.icon}
          </button>
        ))}
        <div className="notes-menu-wrap notes-colour-split">
          <button className="notes-tool icon notes-colour-apply" title="Colour the selection with the last colour" aria-label="Colour the selection" onMouseDown={(e) => e.preventDefault()} onClick={() => insertColour(lastColour)}>
            <span className="notes-colour-a">A</span>
            <span className="notes-colour-bar" style={{ background: `#${lastColour.slice(2)}` }} />
          </button>
          <button className="notes-tool notes-colour-more" title="More colours" aria-haspopup="menu" aria-expanded={menu === "colour"} onMouseDown={(e) => e.preventDefault()} onClick={() => setMenu(menu === "colour" ? null : "colour")}>
            <Icon size={12} d={<path d="m6 9 6 6 6-6" />} />
          </button>
          {menu === "colour" && (
            <div className="notes-menu notes-palette" role="menu" aria-label="Colours">
              {PALETTE.map((g) => (
                <div key={g.group} className="notes-palette-group">
                  <div className="muted small">{g.group}</div>
                  <div className="notes-swatches">
                    {g.colours.map(([label, code]) => (
                      <button
                        key={code}
                        className={`notes-swatch ${code === lastColour ? "on" : ""}`}
                        style={{ background: `#${code.slice(2)}` }}
                        title={`${label} (${code})`}
                        aria-label={label}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => insertColour(code)}
                      />
                    ))}
                  </div>
                </div>
              ))}
              <div className="notes-palette-foot">
                <label className="notes-custom" title="Any colour">
                  <input
                    type="color"
                    defaultValue={`#${lastColour.slice(2)}`}
                    onChange={(e) => {
                      const code = `^x${e.target.value.slice(1).toUpperCase()}`;
                      setLastColour(code);
                      localStorage.setItem("notes:colour", code);
                    }}
                  />
                  <span>Custom</span>
                </label>
                <button className="btn small" onMouseDown={(e) => e.preventDefault()} onClick={() => insertColour(lastColour)}>
                  Apply
                </button>
                <button className="btn small ghost" onMouseDown={(e) => e.preventDefault()} onClick={() => insertColour("^7")} title="Back to the default colour from the cursor on (^7)">
                  Default colour
                </button>
              </div>
            </div>
          )}
        </div>
        <span className="notes-tool-sep" />
        {LINE_TOOLS.map((t) => (
          <button key={t.id} className="notes-tool icon" title={t.title} aria-label={t.title} onMouseDown={(e) => e.preventDefault()} onClick={() => prefix(t.prefix)}>
            {t.icon}
          </button>
        ))}
        <button
          className="notes-tool icon"
          title="Divider"
          aria-label="Divider"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            const el = area.current;
            if (el) edit(el.selectionStart, el.selectionEnd, `${el.selectionStart > 0 && text[el.selectionStart - 1] !== "\n" ? "\n" : ""}---\n`);
          }}
        >
          <Icon d={<path d="M4 12h16" />} />
        </button>
        <span className="notes-tool-sep" />
        <button className="notes-tool mention-tool" title="Mention a unique, a base, a gem or a passive (or type #)" onMouseDown={(e) => e.preventDefault()} onClick={insertMention}>
          <Icon size={15} d={<path d="M5 9h14M5 15h14M10 4 8 20M16 4l-2 16" />} />
          Mention
        </button>
        <span className="grow" />
        <div className="seg-toggle small" role="radiogroup" aria-label="Layout">
          {(
            [
              ["write", "Write"],
              ["split", "Split"],
              ["read", "Preview"],
            ] as const
          ).map(([id, label]) => (
            <button key={id} role="radio" aria-checked={mode === id} className={mode === id ? "on" : ""} onClick={() => setMode(id)}>
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className={`notes-grid mode-${mode}`}>
        <section className="card notes-edit">
          <textarea
            ref={area}
            value={text}
            autoFocus
            onChange={(e) => {
              change(e.target.value);
              requestAnimationFrame(updateMention);
            }}
            onKeyDown={onKey}
            onKeyUp={(e) => (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "Home" || e.key === "End") && updateMention()}
            onClick={() => (updateMention(), readLine())}
            onSelect={readLine}
            onBlur={() => window.setTimeout(() => setMq(null), 150)}
            onScroll={() => setMq(null)}
            spellCheck={false}
            placeholder={"Leveling steps, gear to buy, gem swaps…\n\nType # to mention a unique, a base, a gem or a passive: its tooltip shows on hover."}
          />
          {/* Text typed after a word that matches nothing (a "#" used as plain text): no list */}
          {mq && !(mq.q.includes(" ") && sources && matches.length === 0) && (
            <div className="mention-pop" style={mq.up ? { top: mq.top - mq.lh - 4, transform: "translateY(-100%)", left: Math.max(8, mq.left) } : { top: mq.top + 4, left: Math.max(8, mq.left) }} role="listbox" aria-label="Mention">
              {!sources ? (
                <div className="muted small mention-hint">Loading the game data…</div>
              ) : !mq.q.trim() ? (
                <div className="muted small mention-hint">Type a name: unique, base, gem or passive</div>
              ) : matches.length === 0 ? (
                <div className="muted small mention-hint">Nothing named like that</div>
              ) : (
                matches.map((m, i) => (
                  <button
                    key={`${m.kind}:${m.key}`}
                    role="option"
                    aria-selected={i === mSel}
                    className={`mention-opt ${i === mSel ? "on" : ""}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() => setMSel(i)}
                    onClick={() => pickMention(m)}
                  >
                    <span className={`mention-kind mention-${m.kind}`}>{KIND_LABEL[m.kind]}</span>
                    <span className={`mention-${m.kind}-text`}>{m.name}</span>
                    {m.sub && <span className="muted small">{m.sub}</span>}
                  </button>
                ))
              )}
            </div>
          )}
        </section>
        <section className="card notes-preview">
          {text.trim() ? <RichNotes text={text} /> : <p className="muted">Start typing to see a preview here.</p>}
        </section>
      </div>
      <div className="notes-foot muted small">
        {text.trim() ? text.trim().split(/\s+/).length : 0} words. Type # to mention an item, a gem or a passive.
      </div>
    </div>
  );
}

/** Dashboard panel: first lines of the notes. */
export function NotesPreview() {
  const { data } = usePageData(api.getNotes);
  if (!data) return <p className="muted">Loading…</p>;
  if (!data.text.trim()) return <p className="muted">No notes yet. Write leveling steps, gear to buy or reminders in the Notes tab.</p>;
  const lines = data.text.split(/\r?\n/).length;
  return (
    <div className="notes-mini">
      <RichNotes text={data.text} maxLines={12} />
      {lines > 12 && <p className="small muted">{lines - 12} more lines in the Notes tab</p>}
    </div>
  );
}
