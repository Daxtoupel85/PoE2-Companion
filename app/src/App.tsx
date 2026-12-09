import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type ComponentType, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { useStore } from "./store";
import { BuildPicker, SaveMenu } from "./components/BuildPicker";
import { NewBuildModal } from "./components/NewBuildModal";
import { LoadoutPicker } from "./components/LoadoutPicker";
import { StatSidebar } from "./components/StatSidebar";
import { HoverTipLayer } from "./components/hovertip";
import { LogoMark } from "./components/icons";
import { ItemEditorHost } from "./components/ItemEditor";
import { ConfirmHost } from "./components/ui";
import { DashboardPage } from "./pages/DashboardPage";
import { TreePage } from "./pages/TreePage";
import { CalcsPage } from "./pages/CalcsPage";
import { betaAlias } from "./pages/betaNav";
import { ConfigPage } from "./pages/ConfigPage";
import { NotesPage } from "./pages/NotesPage";
import { ItemsPage } from "./pages/ItemsPage";
import { SkillsPage } from "./pages/SkillsPage";
import { DatabasePage } from "./pages/DatabasePage";
import { SettingsButton, UpdateBanner } from "./components/SettingsMenu";
import { QuitGuard } from "./components/QuitGuard";
import { Footer } from "./components/Credits";
import { BuildTabs } from "./components/BuildTabs";
import { BuildTransferHost, openTransfer } from "./components/BuildTransfer";
import * as api from "./api";

// Less used pages load on first visit, so the app starts with less code to read.
const EndgamePage = lazy(() => import("./pages/EndgamePage").then((m) => ({ default: m.EndgamePage })));
const BetaPage = lazy(() => import("./pages/BetaPage").then((m) => ({ default: m.BetaPage })));
const OverlaysPage = lazy(() => import("./pages/OverlaysPage").then((m) => ({ default: m.OverlaysPage })));

/** Undo / redo of build changes (also Ctrl+Z, Ctrl+Y). */
function HistoryButtons() {
  const store = useStore();
  const { history } = store;
  const undoRef = useRef(store.undo);
  const redoRef = useRef(store.redo);
  undoRef.current = store.undo;
  redoRef.current = store.redo;
  useEffect(() => {
    const u = () => void undoRef.current();
    const r = () => void redoRef.current();
    window.addEventListener("studio:undo", u);
    window.addEventListener("studio:redo", r);
    return () => {
      window.removeEventListener("studio:undo", u);
      window.removeEventListener("studio:redo", r);
    };
  }, []);
  const busy = !!store.busy;
  return (
    <div className="history-btns">
      <button
        className="icon-btn"
        disabled={busy || history.undo === 0}
        title={history.undo ? `Undo: ${history.undoLabel} (Ctrl+Z)${history.undo > 1 ? ` · ${history.undo} steps` : ""}` : "Nothing to undo"}
        aria-label="Undo"
        onClick={() => void store.undo()}
      >
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M9 14 4 9l5-5" />
          <path d="M4 9h11a5 5 0 0 1 0 10h-3" />
        </svg>
      </button>
      <button
        className="icon-btn"
        disabled={busy || history.redo === 0}
        title={history.redo ? `Redo: ${history.redoLabel} (Ctrl+Y)` : "Nothing to redo"}
        aria-label="Redo"
        onClick={() => void store.redo()}
      >
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="m15 14 5-5-5-5" />
          <path d="M20 9H9a5 5 0 0 0 0 10h3" />
        </svg>
      </button>
    </div>
  );
}

/** Test builds (private channel) carry their own name, so they are told apart from the public app. */
export const IS_TEST = import.meta.env.VITE_POE2C_TEST === "1";
export const APP_NAME = IS_TEST ? "PoE 2 Companion Test" : "PoE 2 Companion";

// Pages that work without an open build (the atlas and overlays belong to the account, not a build).
const NO_BUILD_NEEDED = new Set(["endgame", "overlays"]);

const PAGES: { id: string; label: string; Comp: ComponentType }[] = [
  { id: "dashboard", label: "Dashboard", Comp: DashboardPage },
  { id: "tree", label: "Tree", Comp: TreePage },
  { id: "skills", label: "Skills", Comp: SkillsPage },
  { id: "items", label: "Items", Comp: ItemsPage },
  { id: "database", label: "Database", Comp: DatabasePage },
  { id: "calcs", label: "Calcs", Comp: CalcsPage },
  { id: "config", label: "Config", Comp: ConfigPage },
  { id: "notes", label: "Notes", Comp: NotesPage },
  { id: "endgame", label: "Endgame", Comp: EndgamePage },
  { id: "overlays", label: "Overlays", Comp: OverlaysPage },
  // Tools still being finished (Craft, Dummy, Droptimizer): always the last tab
  { id: "beta", label: "Beta Features", Comp: BetaPage },
];

/** Line icon of each page, on its tab (24-unit grid, drawn with the tab's text colour). */
const TAB_ICONS: Record<string, ReactNode> = {
  dashboard: (
    <>
      <rect x="3.5" y="3.5" width="7" height="8" rx="1.6" />
      <rect x="13.5" y="3.5" width="7" height="5" rx="1.6" />
      <rect x="13.5" y="11.5" width="7" height="9" rx="1.6" />
      <rect x="3.5" y="14.5" width="7" height="6" rx="1.6" />
    </>
  ),
  tree: (
    <>
      <circle cx="12" cy="5" r="2.3" />
      <circle cx="5.5" cy="17" r="2.3" />
      <circle cx="18.5" cy="17" r="2.3" />
      <circle cx="12" cy="12.5" r="1.6" />
      <path d="M12 7.3v3.6M10.7 13.6l-3.6 1.9M13.3 13.6l3.6 1.9" />
    </>
  ),
  skills: (
    <>
      <path d="M12 3 19 9l-7 12L5 9z" />
      <path d="M5 9h14M9.5 9 12 21l2.5-12M9.5 9 12 3l2.5 6" />
    </>
  ),
  items: (
    <>
      <path d="M12 3 19.5 6v5.5c0 4.6-3.2 8.2-7.5 9.5-4.3-1.3-7.5-4.9-7.5-9.5V6z" />
      <path d="M12 7.5v9M8.5 11h7" />
    </>
  ),
  database: (
    <>
      <ellipse cx="12" cy="5.5" rx="7.5" ry="2.8" />
      <path d="M4.5 5.5v13c0 1.6 3.4 2.8 7.5 2.8s7.5-1.2 7.5-2.8v-13" />
      <path d="M4.5 12c0 1.6 3.4 2.8 7.5 2.8s7.5-1.2 7.5-2.8" />
    </>
  ),
  calcs: (
    <>
      <rect x="4.5" y="3" width="15" height="18" rx="2.2" />
      <path d="M8 7h8M8 11.5h1.5M11.3 11.5h1.4M14.5 11.5H16M8 15.5h1.5M11.3 15.5h1.4M14.5 15.5H16" />
    </>
  ),
  config: (
    <>
      <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
      <circle cx="15" cy="7" r="2.2" />
      <circle cx="9" cy="17" r="2.2" />
    </>
  ),
  notes: (
    <>
      <path d="M6 3.5h9l3.5 3.5v13.5H6z" />
      <path d="M15 3.5V7h3.5M9 11h6.5M9 14.5h6.5M9 18h4" />
    </>
  ),
  endgame: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="m15.5 8.5-2 5-5 2 2-5z" />
    </>
  ),
  overlays: (
    <>
      <path d="m12 3.5 8.5 4.5-8.5 4.5L3.5 8z" />
      <path d="m3.5 12 8.5 4.5 8.5-4.5M3.5 16l8.5 4.5 8.5-4.5" />
    </>
  ),
  beta: (
    <>
      <path d="M9.5 3.5h5M10.5 3.5v6L5 19a1.5 1.5 0 0 0 1.3 2h11.4A1.5 1.5 0 0 0 19 19l-5.5-9.5v-6" />
      <path d="M7.5 15h9" />
    </>
  ),
};
function TabIcon({ id }: { id: string }) {
  const icon = TAB_ICONS[id];
  if (!icon) return null;
  return (
    <svg className="tab-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {icon}
    </svg>
  );
}

const TAB_ORDER_KEY = "tabs:order";
/** The tabs in the user's order (pages added later go at the end, removed ones drop out). */
function readTabOrder(): string[] {
  let saved: string[] = [];
  try {
    saved = JSON.parse(localStorage.getItem(TAB_ORDER_KEY) || "[]");
  } catch {
    saved = [];
  }
  const ids = PAGES.map((p) => p.id);
  const kept = (Array.isArray(saved) ? saved : []).map((id) => (id === "db" ? "items" : id)).filter((id, i, a) => ids.includes(id) && a.indexOf(id) === i);
  // A page added later goes right after the page it follows in the list (Database after Items), else at the end
  const order = [...kept];
  for (const id of ids) {
    if (order.includes(id)) continue;
    const before = ids[ids.indexOf(id) - 1];
    const at = before ? order.indexOf(before) : -1;
    if (at >= 0) order.splice(at + 1, 0, id);
    else order.push(id);
  }
  // Beta Features stays at the right end
  return [...order.filter((id) => id !== "beta"), "beta"];
}

/**
 * Page tabs. Drag a tab sideways to move it (the order is kept); a gold line slides under the open one.
 * Pointer events, not HTML5 drag and drop (blocked by Tauri on Windows).
 * Split view from the tabs: Shift+click a tab to open it beside the open one; or Ctrl+click two tabs, then right-click
 * one of them; or right-click any tab.
 */
function TabBar({
  page,
  side,
  onPick,
  onSplit,
  onCloseSplit,
}: {
  page: string;
  side: string | null;
  onPick: (id: string) => void;
  onSplit: (left: string, right: string) => void;
  onCloseSplit: () => void;
}) {
  const [order, setOrder] = useState(readTabOrder);
  // Tabs picked with Ctrl+click (two at most) and the right-click menu
  const [picked, setPicked] = useState<string[]>([]);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  useEffect(() => {
    if (!menu) return;
    const away = (e: PointerEvent) => !(e.target as HTMLElement).closest(".tab-menu") && setMenu(null);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setMenu(null);
    window.addEventListener("pointerdown", away);
    window.addEventListener("keydown", esc);
    window.addEventListener("blur", () => setMenu(null), { once: true });
    return () => {
      window.removeEventListener("pointerdown", away);
      window.removeEventListener("keydown", esc);
    };
  }, [menu]);
  useEffect(() => {
    if (!picked.length) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setPicked([]);
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [picked.length]);
  const [dragId, setDragId] = useState<string | null>(null);
  const navRef = useRef<HTMLElement>(null);
  // Tabs that do not fit on the bar go into a "More" menu (the open one always stays on the bar)
  const measureRef = useRef<HTMLDivElement>(null);
  const [hidden, setHidden] = useState<string[]>([]);
  // Not enough room for every tab with its name: icons only (the open tab keeps its name), before using "More"
  const [compact, setCompact] = useState(false);
  const [moreOpen, setMoreOpen] = useState<DOMRect | null>(null);
  useLayoutEffect(() => {
    const nav = navRef.current, meas = measureRef.current;
    const bar = nav?.closest<HTMLElement>(".topbar");
    if (!nav || !meas || !bar) return;
    const calc = () => {
      const brand = bar.querySelector<HTMLElement>(".brand");
      const right = bar.querySelector<HTMLElement>(".topbar-right");
      const cs = getComputedStyle(bar);
      const gap = parseFloat(cs.columnGap) || 0;
      const pad = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
      const navCs = getComputedStyle(nav);
      const navPad = (parseFloat(navCs.paddingLeft) || 0) + (parseFloat(navCs.paddingRight) || 0);
      const tabGap = parseFloat(navCs.columnGap) || 0;
      // The tabs sit centred between two columns as wide as the wider side (grid 1fr auto 1fr)
      const side = Math.max(brand?.offsetWidth ?? 0, right?.offsetWidth ?? 0);
      const avail = bar.clientWidth - pad - 2 * side - 2 * gap - navPad;
      const full = new Map<string, number>();
      const label = new Map<string, number>();
      let moreW = 0;
      for (const el of meas.children as HTMLCollectionOf<HTMLElement>) {
        if (el.dataset.m === "__more") moreW = el.getBoundingClientRect().width;
        else {
          full.set(el.dataset.m!, el.getBoundingClientRect().width);
          const l = el.querySelector<HTMLElement>(".tab-label");
          if (l && el.querySelector(".tab-icon")) label.set(el.dataset.m!, l.getBoundingClientRect().width + 8);
        }
      }
      const fullTotal = order.reduce((n, id) => n + (full.get(id) ?? 0) + tabGap, 0);
      const small = fullTotal > avail;
      setCompact(small);
      const width = new Map([...full].map(([id, v]) => [id, small && id !== page ? v - (label.get(id) ?? 0) : v]));
      const w = (id: string) => (width.get(id) ?? 0) + tabGap;
      const total = order.reduce((n, id) => n + w(id), 0);
      let next: string[] = [];
      if (total > avail) {
        let room = avail - moreW - tabGap;
        const shown: string[] = [];
        for (const id of order) {
          if (room - w(id) < 0) break;
          shown.push(id);
          room -= w(id);
        }
        if (!shown.includes(page)) {
          while (shown.length && room < w(page)) room += w(shown.pop()!);
          shown.push(page);
        }
        next = order.filter((id) => !shown.includes(id));
      }
      setHidden((cur) => (cur.join() === next.join() ? cur : next));
    };
    calc();
    const ro = new ResizeObserver(calc);
    ro.observe(bar);
    bar.querySelectorAll(".brand, .topbar-right, .topbar-tools").forEach((el) => ro.observe(el));
    return () => ro.disconnect();
  }, [order, page]);
  useEffect(() => {
    if (!moreOpen) return;
    const away = (e: PointerEvent) => !(e.target as HTMLElement).closest(".tab-more-menu, .tab-more") && setMoreOpen(null);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setMoreOpen(null);
    window.addEventListener("pointerdown", away);
    window.addEventListener("keydown", esc);
    window.addEventListener("resize", () => setMoreOpen(null), { once: true });
    return () => {
      window.removeEventListener("pointerdown", away);
      window.removeEventListener("keydown", esc);
    };
  }, [moreOpen]);
  const inkRef = useRef<HTMLSpanElement>(null);
  const drag = useRef<{ id: string; x0: number; grab: number; moved: boolean; pointer: number } | null>(null);
  const justDragged = useRef(false);

  // Gold line under the open tab
  useLayoutEffect(() => {
    const nav = navRef.current, ink = inkRef.current;
    if (!nav || !ink) return;
    const place = () => {
      const el = nav.querySelector<HTMLElement>(`[data-tab="${page}"]`);
      if (!el) return;
      ink.style.width = `${el.offsetWidth - 20}px`;
      ink.style.transform = `translateX(${el.offsetLeft + 10}px)`;
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(nav);
    return () => ro.disconnect();
  }, [page, order, hidden]);

  const save = (next: string[]) => {
    setOrder(next);
    localStorage.setItem(TAB_ORDER_KEY, JSON.stringify(next));
  };
  const orderRef = useRef(order);
  orderRef.current = order;
  // The drag follows the pointer on the window: the tab's node moves in the page while it is dragged, which would
  // drop a pointer capture taken on it.
  const onDown = (e: ReactPointerEvent<HTMLButtonElement>, id: string) => {
    if (e.button !== 0) return;
    const r = e.currentTarget.getBoundingClientRect();
    drag.current = { id, x0: e.clientX, grab: e.clientX - r.left, moved: false, pointer: e.pointerId };
    const move = (ev: PointerEvent) => {
      const d = drag.current, nav = navRef.current;
      if (!d || !nav || ev.pointerId !== d.pointer) return;
      if (!d.moved) {
        if (Math.abs(ev.clientX - d.x0) < 6) return;
        d.moved = true;
        setDragId(d.id);
      }
      const tabs = [...nav.querySelectorAll<HTMLElement>("[data-tab]")];
      const me = tabs.find((t) => t.dataset.tab === d.id);
      if (!me) return;
      // Where the dragged tab's centre is, among the others' centres
      const centre = ev.clientX - d.grab + me.offsetWidth / 2;
      const others = tabs.filter((t) => t !== me);
      let idx = others.findIndex((t) => {
        const b = t.getBoundingClientRect();
        return centre < b.left + b.width / 2;
      });
      if (idx < 0) idx = others.length;
      const ids = others.map((t) => t.dataset.tab!);
      ids.splice(idx, 0, d.id);
      if (ids.join() !== orderRef.current.join()) {
        orderRef.current = ids;
        setOrder(ids);
      }
      // The tab follows the pointer from where it now sits (after React has moved it)
      requestAnimationFrame(() => {
        const left = me.getBoundingClientRect().left - (parseFloat(me.style.getPropertyValue("--dx")) || 0);
        if (drag.current) me.style.setProperty("--dx", `${ev.clientX - d.grab - left}px`);
      });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      const d = drag.current;
      drag.current = null;
      if (!d?.moved) return;
      navRef.current?.querySelector<HTMLElement>(`[data-tab="${d.id}"]`)?.style.removeProperty("--dx");
      justDragged.current = true;
      // A click may not follow (pointer released off the tab): do not swallow the next real click
      window.setTimeout(() => (justDragged.current = false), 0);
      setDragId(null);
      save(orderRef.current);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  const byId = new Map(PAGES.map((p) => [p.id, p]));
  return (
    <nav className={`tabs ${dragId ? "dragging" : ""} ${compact ? "compact" : ""}`} role="tablist" aria-label="Pages" ref={navRef}>
      {order.map((id, i) => {
        const p = byId.get(id)!;
        if (hidden.includes(id)) return null;
        return (
          <button
            key={id}
            data-tab={id}
            title={
              id === side
                ? `${p.label}: open in the right pane, click to swap the two sides`
                : `${p.label}. ${i < 10 ? `Ctrl+${(i + 1) % 10}. ` : ""}Shift+click: open beside the open tab. Drag to move`
            }
            role="tab"
            aria-selected={id === page}
            className={`tab ${id === page ? "active" : ""} ${id === side ? "side" : ""} ${picked.includes(id) ? "picked" : ""} ${dragId === id ? "lifted" : ""}`}
            onPointerDown={(e) => onDown(e, id)}
            // Shift+click must not select the text of the tabs
            onMouseDown={(e) => e.shiftKey && e.preventDefault()}
            onClick={(e) => {
              if (justDragged.current) {
                justDragged.current = false;
                return;
              }
              if (e.shiftKey && !e.ctrlKey && !e.metaKey) {
                // Shift+click: this tab beside the open one (on the open tab itself: close the split view)
                setPicked([]);
                if (id === page) onCloseSplit();
                else onSplit(page, id);
                return;
              }
              if (e.ctrlKey || e.metaKey) {
                // Pick for the split view (the open tab counts as the first pick)
                setPicked((p) => {
                  if (p.includes(id)) return p.filter((x) => x !== id);
                  const start = p.length === 0 && id !== page ? [page] : p;
                  return [...start, id].slice(-2);
                });
                return;
              }
              setPicked([]);
              onPick(id);
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              setMenu({ id, x: e.clientX, y: e.clientY });
            }}
            onKeyDown={(e) => {
              // Alt+Left / Alt+Right move the focused tab, for the keyboard
              if (!e.altKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
              e.preventDefault();
              const j = i + (e.key === "ArrowLeft" ? -1 : 1);
              if (j < 0 || j >= order.length) return;
              const next = [...order];
              [next[i], next[j]] = [next[j], next[i]];
              save(next);
            }}
          >
            <TabIcon id={id} />
            <span className="tab-label">{p.label}</span>
          </button>
        );
      })}
      {hidden.length > 0 && (
        <button
          className={`tab tab-more ${hidden.includes(side ?? "") ? "side" : ""}`}
          aria-haspopup="menu"
          aria-expanded={!!moreOpen}
          title={`${hidden.length} more page${hidden.length > 1 ? "s" : ""}: ${hidden.map((id) => byId.get(id)?.label).join(", ")}`}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setMoreOpen((o) => (o ? null : r));
          }}
        >
          More
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="m6 9 6 6 6-6" />
          </svg>
        </button>
      )}
      {moreOpen && (
        <div className="tab-menu tab-more-menu" role="menu" style={{ left: Math.max(8, Math.min(moreOpen.left, window.innerWidth - 220)), top: moreOpen.bottom + 4 }}>
          {hidden.map((id) => (
            <button
              key={id}
              role="menuitem"
              className={`tab-menu-item ${id === side ? "strong" : ""}`}
              onClick={() => {
                setMoreOpen(null);
                onPick(id);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                setMoreOpen(null);
                setMenu({ id, x: e.clientX, y: e.clientY });
              }}
            >
              <TabIcon id={id} />
              {byId.get(id)?.label}
              {id === side && <span className="muted small"> (right pane)</span>}
            </button>
          ))}
        </div>
      )}
      {/* Off-screen copies of every tab, to know their widths whether they are on the bar or in the menu */}
      <div className="tabs-measure" ref={measureRef} aria-hidden>
        {order.map((id) => (
          <span key={id} className="tab" data-m={id}>
            <TabIcon id={id} />
            <span className="tab-label">{byId.get(id)!.label}</span>
          </span>
        ))}
        <span className="tab tab-more" data-m="__more">
          More
          <svg width="11" height="11" viewBox="0 0 24 24" />
        </span>
      </div>
      <span className="tab-ink" ref={inkRef} aria-hidden />
      {menu && (
        <TabMenu
          menu={menu}
          page={page}
          side={side}
          picked={picked}
          label={(id) => byId.get(id)?.label ?? id}
          close={() => setMenu(null)}
          onSplit={(a, b) => {
            setPicked([]);
            onSplit(a, b);
          }}
          onCloseSplit={onCloseSplit}
          onPick={onPick}
        />
      )}
    </nav>
  );
}

/** Right-click menu of a tab: side by side with the picked tab or the open one, close the split view. */
function TabMenu({
  menu,
  page,
  side,
  picked,
  label,
  close,
  onSplit,
  onCloseSplit,
  onPick,
}: {
  menu: { id: string; x: number; y: number };
  page: string;
  side: string | null;
  picked: string[];
  label: (id: string) => string;
  close: () => void;
  onSplit: (left: string, right: string) => void;
  onCloseSplit: () => void;
  onPick: (id: string) => void;
}) {
  const id = menu.id;
  const items: { text: string; run: () => void; strong?: boolean }[] = [];
  if (picked.length === 2) items.push({ text: `Open ${label(picked[0])} and ${label(picked[1])} side by side`, run: () => onSplit(picked[0], picked[1]), strong: true });
  if (id !== page && !(picked.length === 2 && picked.includes(id) && picked.includes(page)))
    items.push({ text: `Open beside ${label(page)}`, run: () => onSplit(page, id), strong: picked.length < 2 });
  if (id === page && side) items.push({ text: "Swap the two sides", run: () => onSplit(side, page) });
  if (id !== page) items.push({ text: `Open ${label(id)} alone`, run: () => (side ? onCloseSplit() : null, onPick(id)) });
  if (side) items.push({ text: "Close the split view", run: onCloseSplit });
  const left = Math.min(menu.x, window.innerWidth - 280);
  return (
    <div className="tab-menu" role="menu" style={{ left, top: menu.y + 6 }}>
      {items.length === 0 && <div className="muted small tab-menu-hint">Shift+click a tab to open it beside the open one.</div>}
      {items.map((it) => (
        <button
          key={it.text}
          role="menuitem"
          className={`tab-menu-item ${it.strong ? "strong" : ""}`}
          onClick={() => {
            close();
            it.run();
          }}
        >
          {it.text}
        </button>
      ))}
      <div className="muted small tab-menu-hint">Tip: Shift+click a tab to open it beside the open one.</div>
    </div>
  );
}

const SPLIT_KEY = "split:page";
const SPLIT_LAST_KEY = "split:last";
const known = (id: string | null | undefined): id is string => !!id && PAGES.some((p) => p.id === id);

/** Pages shown: the one the tabs pick (left) and, in split view, a second one on the right (never the same). */
type View = { left: string; right: string | null };
function readView(): View {
  const saved = localStorage.getItem(SPLIT_KEY);
  const right = saved ? betaAlias(saved) : saved;
  return { left: "dashboard", right: known(right) && right !== "dashboard" ? right : null };
}

export function App() {
  const store = useStore();
  // "Equip in my build" in the overlay's item analysis: the item goes into that slot of the open build, undoable
  const equipRef = useRef(store.mutate);
  equipRef.current = store.mutate;
  useEffect(() => {
    const un = listen<{ raw: string; slot: string }>("studio:equip", (e) => {
      void equipRef.current("Equip from the overlay", () => api.addItem(e.payload.raw, e.payload.slot));
    });
    return () => void un.then((f) => f());
  }, []);
  const [view, setView] = useState<View>(readView);
  /** Split view with another build: the tab whose build the right pane shows (null: the same build on both sides). */
  const [splitTab, setSplitTabState] = useState<string | null>(null);
  const splitTabRef = useRef(splitTab);
  splitTabRef.current = splitTab;
  const setSplitTab = (id: string | null) => {
    setSplitTabState(id);
    setView((v) => {
      // Another build beside: the same page on both sides to compare them
      if (id) return v.right ? v : { ...v, right: v.left };
      // Back to one build: the two sides cannot show the same page
      return v.right === v.left ? { ...v, right: null } : v;
    });
  };
  /** In split view, the pane the top tabs (and Ctrl+1…) navigate: the last one clicked in. */
  const [focus, setFocusState] = useState<"left" | "right">("left");
  const focusRef = useRef(focus);
  focusRef.current = focus;
  const setFocus = (f: "left" | "right") => {
    focusRef.current = f;
    setFocusState(f);
  };
  const viewRef = useRef(view);
  viewRef.current = view;
  /** Open a page in the focused pane. With one build on both sides, a page already shown in a pane focuses that pane
   * (the two sides never show the same page). */
  const setPage = (id: string) => {
    // The item database now lives in the Items tab
    if (id === "db") id = "items";
    // Craft, Dummy and Droptimizer live in the Beta Features tab
    id = betaAlias(id);
    if (!known(id)) id = "dashboard";
    const v = viewRef.current;
    if (v.right) {
      if (!splitTabRef.current) {
        if (v.left === id) return setFocus("left");
        if (v.right === id) return setFocus("right");
      }
      if (focusRef.current === "right") {
        if (v.right !== id) setView({ ...v, right: id });
        return;
      }
    }
    if (v.left !== id) setView({ ...v, left: id });
  };
  const setPageRef = useRef(setPage);
  setPageRef.current = setPage;
  useEffect(() => {
    if (!view.right) setFocus("left");
  }, [view.right]);
  useEffect(() => {
    if (view.right) {
      localStorage.setItem(SPLIT_KEY, view.right);
      localStorage.setItem(SPLIT_LAST_KEY, view.right);
    } else localStorage.removeItem(SPLIT_KEY);
  }, [view.right]);
  const toggleSplit = () =>
    setView((v) => {
      if (v.right) {
        setSplitTabState(null);
        return { ...v, right: null };
      }
      const last = localStorage.getItem(SPLIT_LAST_KEY);
      const right = known(last) && last !== v.left ? last : v.left === "calcs" ? "skills" : "calcs";
      return { ...v, right };
    });
  const toggleRef = useRef(toggleSplit);
  toggleRef.current = toggleSplit;
  useEffect(() => {
    const go = (e: Event) => setPageRef.current((e as CustomEvent<string>).detail);
    window.addEventListener("studio:page", go);
    // "All settings" in the overlay opens a tab here
    const fromOverlay = listen<string>("studio:open-page", (e) => {
      setPageRef.current(e.payload);
      const w = getCurrentWindow();
      void w.unminimize().then(() => w.setFocus());
    });
    // Ctrl+1 … Ctrl+9, Ctrl+0: go to a tab. Ctrl+Z / Ctrl+Y (or Ctrl+Shift+Z): undo / redo a build change,
    // except while typing in a field (the field undoes its own text).
    const key = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.altKey || e.metaKey) return;
      const k = e.key.toLowerCase();
      // Ctrl+O: import a build
      if (!e.shiftKey && k === "o") {
        e.preventDefault();
        openTransfer("import");
        return;
      }
      // Ctrl+E: export the open build
      if (!e.shiftKey && k === "e") {
        e.preventDefault();
        openTransfer("export");
        return;
      }
      // Ctrl+B: fold / show the stats panel
      if (!e.shiftKey && k === "b") {
        e.preventDefault();
        window.dispatchEvent(new Event("studio:toggle-sidebar"));
        return;
      }
      // Ctrl+Shift+S: split view on / off
      if (e.shiftKey && k === "s") {
        e.preventDefault();
        toggleRef.current();
        return;
      }
      if (k === "z" || k === "y") {
        const t = e.target;
        if (t instanceof HTMLElement && (t.closest("input, textarea, select, [contenteditable=true]") || t.isContentEditable)) return;
        e.preventDefault();
        window.dispatchEvent(new Event(k === "y" || e.shiftKey ? "studio:redo" : "studio:undo"));
        return;
      }
      if (e.shiftKey) return;
      const n = e.key === "0" ? 10 : Number(e.key);
      const order = readTabOrder();
      if (n >= 1 && n <= order.length) {
        e.preventDefault();
        setPageRef.current(order[n - 1]);
      }
    };
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("studio:page", go);
      void fromOverlay.then((f) => f());
      window.removeEventListener("keydown", key);
    };
  }, []);
  // An unknown page (old saved choice, stale link from the overlay) falls back to the dashboard instead of crashing
  const current = PAGES.find((p) => p.id === view.left) ?? PAGES[0];
  const side = view.right ? (PAGES.find((p) => p.id === view.right) ?? null) : null;
  const [ratio, setRatio] = useSplitRatio();
  const [sideOpen, setSideOpen] = useSideOpen();
  const [sideW, setSideW] = useSideWidth();
  const panesRef = useRef<HTMLDivElement>(null);
  const pageBody =(p: (typeof PAGES)[number], inSide = false) =>
    store.overview || NO_BUILD_NEEDED.has(p.id) ? (
      <Suspense fallback={<div className="page-inner muted">Loading…</div>}>
        <p.Comp />
      </Suspense>
    ) : inSide ? (
      <div className="page-inner muted">Open a build to see this page.</div>
    ) : (
      <Welcome />
    );
  const banner = store.error && (
    <div className="banner error" role="alert">
      <span>{store.error}</span>
      <button className="btn ghost small" onClick={store.clearError}>
        Dismiss
      </button>
    </div>
  );

  return (
    <div className="app-shell">
      <UpdateBanner />
    <div
      className={`app ${sideOpen ? "" : "side-folded"} ${store.tabs.length > 1 ? "has-tabs" : ""}`}
      style={sideOpen && sideW ? { gridTemplateColumns: `${sideW}px minmax(0, 1fr)` } : undefined}
    >
      <BuildTabs splitTab={splitTab} onSplitTab={setSplitTab} />
      <header className="topbar">
        <div className="brand">
          <LogoMark />
          <span className="brand-name">PoE 2 Companion</span>
          {/* Kept when the name is hidden (narrow window): a test copy is always told apart */}
          {IS_TEST && (
            <span className="brand-test" title="Test version (private channel)">
              Test
            </span>
          )}
          <EngineBadge />
          {/* Window tools on the left, the build tools on the right: the bar stays balanced around the tabs */}
          <div className="topbar-tools">
            <button className={`icon-btn ${side ? "on" : ""}`} onClick={toggleSplit} title={side ? "Close the split view (Ctrl+Shift+S)" : "Split view: two tabs side by side (Ctrl+Shift+S)"} aria-label="Split view" aria-pressed={!!side}>
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <rect x="3" y="4" width="18" height="16" rx="2.5" />
                <path d="M12 4v16" />
              </svg>
            </button>
            <button className="icon-btn" onClick={() => void store.newTab()} disabled={!!store.busy || !store.overview} title="Open another build in this window (Ctrl+T)" aria-label="Open another build in this window">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M4 8V6.5A2.5 2.5 0 0 1 6.5 4H10l2 2.5h5.5A2.5 2.5 0 0 1 20 9v8.5a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5V12" />
                <path d="M12 10.5v6M9 13.5h6" />
              </svg>
            </button>
            {store.overview && <LoadoutPicker />}
          </div>
        </div>
        <TabBar
          page={side && focus === "right" ? side.id : current.id}
          side={side ? (focus === "right" ? current.id : side.id) : null}
          onPick={(id) => setPage(id)}
          onSplit={(left, right) => left !== right && known(left) && known(right) && setView({ left, right })}
          onCloseSplit={() => (setSplitTabState(null), setView((v) => ({ ...v, right: null })))}
        />
        <div className="topbar-right">
          {store.overview && <HistoryButtons />}
          <BuildPicker />
          <SaveMenu />
          <SettingsButton />
        </div>
      </header>

      <aside className="sidebar" aria-label="Build stats">
        <button
          className="sidebar-toggle"
          onClick={() => setSideOpen(!sideOpen)}
          title={sideOpen ? "Fold the stats panel (Ctrl+B)" : "Show the stats panel (Ctrl+B)"}
          aria-label={sideOpen ? "Fold the stats panel" : "Show the stats panel"}
          aria-expanded={sideOpen}
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d={sideOpen ? "m15 6-6 6 6 6" : "m9 6 6 6-6 6"} />
          </svg>
        </button>
        {sideOpen && <SideResizer width={sideW} onChange={setSideW} />}
        {sideOpen ? (
          <div className="sidebar-scroll">
            <StatSidebar />
          </div>
        ) : (
          <button className="sidebar-rail" onClick={() => setSideOpen(true)} aria-label="Show the stats panel" tabIndex={-1} />
        )}
      </aside>

      {side ? (
        <main className="page split">
          {banner}
          <div className="panes" ref={panesRef} style={{ gridTemplateColumns: `minmax(0, ${ratio}fr) auto minmax(0, ${100 - ratio}fr)` }}>
            <section className={`pane ${focus === "left" ? "focused" : ""}`} aria-label={current.label} onPointerDownCapture={() => setFocus("left")}>
              <PaneHead value={current.id} other={splitTab ? "" : side.id} onPick={(id) => setView((v) => ({ ...v, left: id }))} />
              <div className="pane-body">{pageBody(current)}</div>
            </section>
            <SplitDivider ratio={ratio} onChange={setRatio} panes={panesRef} />
            <section className={`pane ${focus === "right" ? "focused" : ""}`} aria-label={side.label} onPointerDownCapture={() => setFocus("right")}>
              <PaneHead
                value={side.id}
                other={splitTab ? "" : current.id}
                onPick={(id) => setView((v) => ({ ...v, right: id }))}
                onSwap={splitTab ? undefined : () => setView((v) => ({ left: v.right ?? v.left, right: v.left }))}
                onClose={() => (setSplitTabState(null), setView((v) => ({ ...v, right: null })))}
                build={
                  <select
                    className="small-select pane-build"
                    value={splitTab ?? ""}
                    onChange={(e) => setSplitTab(e.target.value || null)}
                    aria-label="Build in this pane"
                    disabled={!!store.busy}
                  >
                    <option value="">Same build</option>
                    {store.tabs
                      .filter((t) => !t.empty && t.id !== store.activeTab)
                      .map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.title}
                          {t.dirty ? " •" : ""}
                        </option>
                      ))}
                  </select>
                }
              />
              <div className="pane-body">
                {splitTab ? (
                  <BuildFrame
                    key="frame"
                    tabId={splitTab}
                    page={side.id}
                    onPage={(id) => known(id) && setView((v) => ({ ...v, right: id }))}
                    onDone={() => setSplitTab(null)}
                    onFocus={() => setFocus("right")}
                  />
                ) : (
                  pageBody(side, true)
                )}
              </div>
            </section>
          </div>
        </main>
      ) : (
        <main className="page">
          {banner}
          {pageBody(current)}
        </main>
      )}

      {store.notice && (
        <div className="toast" role="status">
          {store.notice}
        </div>
      )}
      <HoverTipLayer />
      <ItemEditorHost />
      <BuildTransferHost />
      <ConfirmHost />
      <QuitGuard />

      <Footer />
    </div>
    </div>
  );
}

const SIDEBAR_KEY = "sidebar:folded";
/** Stats panel shown or folded (a thin rail with the arrow), kept between sessions; Ctrl+B toggles it. */
function useSideOpen() {
  const [open, set] = useState(() => localStorage.getItem(SIDEBAR_KEY) !== "1");
  const setOpen = (v: boolean) => {
    set(v);
    if (v) localStorage.removeItem(SIDEBAR_KEY);
    else localStorage.setItem(SIDEBAR_KEY, "1");
  };
  const ref = useRef(setOpen);
  ref.current = setOpen;
  const openRef = useRef(open);
  openRef.current = open;
  useEffect(() => {
    const t = () => ref.current(!openRef.current);
    window.addEventListener("studio:toggle-sidebar", t);
    return () => window.removeEventListener("studio:toggle-sidebar", t);
  }, []);
  return [open, setOpen] as const;
}

const SIDE_WIDTH_KEY = "sidebar:width";
const SIDE_MIN = 220;
/** Widest the stats panel may get: 520 px, and never more than 45 % of the window. */
const sideMax = () => Math.max(SIDE_MIN, Math.min(520, Math.round(window.innerWidth * 0.45)));
/** Width of the stats panel chosen by dragging its edge (null: the default, which follows the window size). */
function useSideWidth() {
  const [w, set] = useState<number | null>(() => {
    const n = Number(localStorage.getItem(SIDE_WIDTH_KEY));
    return n >= SIDE_MIN ? n : null;
  });
  const setW = (n: number | null) => {
    set(n);
    if (n === null) localStorage.removeItem(SIDE_WIDTH_KEY);
    else localStorage.setItem(SIDE_WIDTH_KEY, String(n));
  };
  // A window made narrower than the saved width allows: the panel shrinks with it
  return [w === null ? null : Math.min(w, sideMax()), setW] as const;
}

/** Right edge of the stats panel: drag it to widen or narrow the panel, double-click for the default width, or focus it
 * and use the arrow keys. The fold arrow stays on top of it. */
function SideResizer({ width, onChange }: { width: number | null; onChange: (n: number | null) => void }) {
  const [drag, setDrag] = useState(false);
  const clamp = (n: number) => Math.round(Math.max(SIDE_MIN, Math.min(sideMax(), n)));
  const current = () => width ?? (document.querySelector(".sidebar") as HTMLElement | null)?.offsetWidth ?? 272;
  return (
    <div
      className={`sidebar-resize ${drag ? "dragging" : ""}`}
      role="separator"
      aria-orientation="vertical"
      aria-label="Stats panel width"
      aria-valuenow={current()}
      aria-valuemin={SIDE_MIN}
      aria-valuemax={sideMax()}
      tabIndex={0}
      title="Drag to change the width (double-click: default width)"
      onPointerDown={(e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        setDrag(true);
      }}
      onPointerMove={(e) => drag && onChange(clamp(e.clientX))}
      onPointerUp={() => setDrag(false)}
      onPointerCancel={() => setDrag(false)}
      onDoubleClick={() => onChange(null)}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 40 : 10;
        if (e.key === "ArrowLeft") onChange(clamp(current() - step));
        else if (e.key === "ArrowRight") onChange(clamp(current() + step));
        else if (e.key === "Home") onChange(SIDE_MIN);
        else if (e.key === "End") onChange(sideMax());
        else return;
        e.preventDefault();
      }}
    />
  );
}

const SPLIT_RATIO_KEY = "split:ratio";
/** Width of the left pane in % (the right one takes the rest), saved between sessions. */
function useSplitRatio() {
  const [ratio, set] = useState(() => {
    const n = Number(localStorage.getItem(SPLIT_RATIO_KEY));
    return n >= 10 && n <= 90 ? n : 50;
  });
  const setRatio = (n: number) => {
    set(n);
    if (n === 50) localStorage.removeItem(SPLIT_RATIO_KEY);
    else localStorage.setItem(SPLIT_RATIO_KEY, String(n));
  };
  return [ratio, setRatio] as const;
}

/** Each pane keeps at least this width (px), whatever the window size. */
const PANE_MIN = 300;

/**
 * Handle between the two panes: drag it to share the width (60 / 40…), double-click to go back to half and half,
 * or focus it and use the arrow keys (Home / End for the limits). Snaps to the usual shares while dragging.
 */
function SplitDivider({ ratio, onChange, panes }: { ratio: number; onChange: (n: number) => void; panes: RefObject<HTMLDivElement | null> }) {
  const [drag, setDrag] = useState(false);
  const limits = () => {
    const w = panes.current?.clientWidth ?? 0;
    const min = w > 0 ? Math.min(50, Math.ceil((PANE_MIN / w) * 100)) : 20;
    return [Math.max(10, min), Math.min(90, 100 - min)] as const;
  };
  const clamp = (n: number) => {
    const [lo, hi] = limits();
    return Math.min(hi, Math.max(lo, Math.round(n)));
  };
  const SNAPS = [25, 100 / 3, 40, 50, 60, 200 / 3, 75];
  const fromPointer = (x: number) => {
    const box = panes.current?.getBoundingClientRect();
    if (!box || box.width <= 0) return ratio;
    let n = ((x - box.left) / box.width) * 100;
    const near = SNAPS.find((s) => Math.abs(s - n) * box.width < 100 * 8);
    if (near != null) n = near;
    return clamp(n);
  };
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag(true);
    document.body.classList.add("resizing-cols");
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!drag) return;
    const n = fromPointer(e.clientX);
    if (n !== ratio) onChange(n);
  };
  const stop = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!drag) return;
    e.currentTarget.releasePointerCapture(e.pointerId);
    setDrag(false);
    document.body.classList.remove("resizing-cols");
  };
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 10 : 5;
    const [lo, hi] = limits();
    const next = e.key === "ArrowLeft" ? ratio - step : e.key === "ArrowRight" ? ratio + step : e.key === "Home" ? lo : e.key === "End" ? hi : e.key === "Enter" ? 50 : null;
    if (next == null) return;
    e.preventDefault();
    onChange(clamp(next));
  };
  return (
    <div
      className={`split-divider ${drag ? "dragging" : ""}`}
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize the two panes"
      aria-valuemin={10}
      aria-valuemax={90}
      aria-valuenow={ratio}
      aria-valuetext={`${ratio} / ${100 - ratio}`}
      tabIndex={0}
      title="Drag to resize the panes. Double-click: half and half."
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={stop}
      onPointerCancel={stop}
      onDoubleClick={() => onChange(50)}
      onKeyDown={onKeyDown}
    >
      {drag && (
        <span className="split-share" aria-hidden>
          {ratio} / {100 - ratio}
        </span>
      )}
    </div>
  );
}

/** Head of a split-view pane: which page it shows (any but the other pane's), swap sides, close. */
function PaneHead({
  value,
  other,
  onPick,
  onSwap,
  onClose,
  build,
}: {
  value: string;
  other: string;
  onPick: (id: string) => void;
  onSwap?: () => void;
  onClose?: () => void;
  build?: ReactNode;
}) {
  return (
    <div className="pane-head">
      {build}
      <select className="small-select" value={value} onChange={(e) => onPick(e.target.value)} aria-label="Page in this pane">
        {readTabOrder()
          .filter((id) => id !== other)
          .map((id) => (
            <option key={id} value={id}>
              {PAGES.find((p) => p.id === id)!.label}
            </option>
          ))}
      </select>
      <span className="grow" />
      {onSwap && (
        <button className="btn ghost small" onClick={onSwap} title="Swap the two sides">
          Swap sides
        </button>
      )}
      {onClose && (
        <button className="icon-btn" onClick={onClose} title="Close this pane" aria-label="Close this pane">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>
      )}
    </div>
  );
}

/** Engine state: nothing when all is well, a badge only while loading or on error. */
function EngineBadge() {
  const { engine, engineError } = useStore();
  if (engine === "ready") return null;
  if (engine === "error")
    return (
      <span className="pill err" title={engineError ?? ""}>
        Engine error
      </span>
    );
  return <span className="pill">Loading engine…</span>;
}

/** "3 h ago", "yesterday", "12 Mar" for a file date. */
function ago(ms: number) {
  const d = Date.now() - ms;
  const min = Math.round(d / 60000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h ago`;
  const days = Math.round(h / 24);
  if (days === 1) return "yesterday";
  if (days < 7) return `${days} days ago`;
  return new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

/** First screen, no build open: what the app does, the latest builds to reopen, and the other ways to start. */
function Welcome() {
  const { builds, appBuilds, openFile, openCode, openDemo, engine, busy } = useStore();
  const [code, setCode] = useState("");
  const [newOpen, setNewOpen] = useState(false);
  const ready = engine === "ready" && !busy;
  const recent = [...appBuilds, ...builds].sort((a, b) => b.modified - a.modified).slice(0, 6);
  return (
    <div className="welcome">
      <header className="welcome-head">
        <LogoMark size={72} variant="tile" />
        <div>
          <h1>Welcome to PoE 2 Companion</h1>
          <p className="muted">
            Plan your Path of Exile 2 character, try changes and see what each one is worth.
          </p>
        </div>
      </header>

      <div className="welcome-grid">
        <section className="welcome-card" aria-labelledby="welcome-recent">
          <h2 id="welcome-recent">Pick up where you left off</h2>
          {recent.length > 0 ? (
            <ul className="welcome-builds">
              {recent.map((b) => (
                <li key={b.path}>
                  <button disabled={!ready} onClick={() => void openFile(b.path)} title={b.path}>
                    <span className="welcome-build-name">{b.name}</span>
                    <span className="muted small">
                      {b.folder ? `${b.folder}, ` : ""}
                      {ago(b.modified)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted small">
              No builds yet. Save a build in Path of Building (Ctrl+S): it shows up here, and reloads by itself each time you save it there.
            </p>
          )}
          {recent.length > 0 && <p className="muted small welcome-foot">Every build is in the menu at the top right.</p>}
        </section>

        <section className="welcome-card" aria-labelledby="welcome-import">
          <h2 id="welcome-import">Import a build</h2>
          <form
            className="welcome-import"
            onSubmit={(e) => {
              e.preventDefault();
              if (code.trim()) void openCode(code.trim()).then(() => setCode(""));
            }}
          >
            <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Build code, or a pobb.in, poe.ninja or Maxroll link" spellCheck={false} aria-label="Build code or link" />
            <button className="btn primary" type="submit" disabled={!ready || !code.trim()}>
              Import
            </button>
          </form>
          <button
            className="btn ghost small"
            disabled={!ready}
            onClick={async () => {
              const p = await openDialog({ multiple: false, filters: [{ name: "Build (Path of Building .xml, game planner .build or .zip)", extensions: ["xml", "build", "zip"] }] });
              if (typeof p === "string") await openFile(p);
            }}
          >
            Open a file (.xml, .build, .zip)…
          </button>
          <button className="btn ghost small" onClick={() => openTransfer("import")}>
            More ways to import…
          </button>
          <h2 className="welcome-sub">Or start from scratch</h2>
          <div className="row gap-s">
            <button className="btn" disabled={!ready} onClick={() => setNewOpen(true)}>
              New build
            </button>
            {newOpen && <NewBuildModal onClose={() => setNewOpen(false)} />}
            <button className="btn ghost" disabled={!ready} onClick={() => void openDemo()}>
              Try the demo build
            </button>
          </div>
        </section>
      </div>
      {engine !== "ready" && <p className="muted small welcome-foot">The engine is loading: a few seconds the first time.</p>}
    </div>
  );
}

// ---------- Split view with another build ----------

/** Calls to the second engine run one after the other (a build handed back before the next one is loaded). */
let frameQueue: Promise<unknown> = Promise.resolve();
const queued = <T,>(f: () => Promise<T>): Promise<T> => {
  const p = frameQueue.then(f, f);
  frameQueue = p.catch(() => {});
  return p;
};
let engineCloseTimer = 0;

/** Right pane showing another tab's build: the app itself in a frame (?engine=1), on a second engine started for it.
 * Changes made there go back to that tab when the pane closes, shows another build, or that tab is picked. */
function BuildFrame({ tabId, page, onPage, onDone, onFocus }: { tabId: string; page: string; onPage: (id: string) => void; onDone: () => void; onFocus: () => void }) {
  const store = useStore();
  const [state, setState] = useState<{ tab: string; ready: boolean; error?: string }>({ tab: tabId, ready: false });
  const frame = useRef<HTMLIFrameElement>(null);
  const dirty = useRef(false);
  const live = useRef({ onPage, onDone, onFocus, markTabDirty: store.markTabDirty });
  live.current = { onPage, onDone, onFocus, markTabDirty: store.markTabDirty };
  const startPage = useRef(page);

  const handBack = (id: string) =>
    queued(async () => {
      if (!dirty.current) return;
      dirty.current = false;
      const { xml } = await api.buildXmlOf(1);
      await api.tabPut(id, xml);
    });

  useEffect(() => {
    window.clearTimeout(engineCloseTimer);
    let on = true;
    setState({ tab: tabId, ready: false });
    startPage.current = page;
    queued(async () => {
      await api.engineOpen();
      const { xml, name } = await api.tabXml(tabId);
      await api.loadBuildXml(1, xml, name);
    }).then(
      () => on && setState({ tab: tabId, ready: true }),
      (e) => on && setState({ tab: tabId, ready: false, error: api.cleanLuaError(e) }),
    );
    // Picking this tab, or closing it, ends the split with it
    window.__beforeTabSwitch = async (_from, to) => {
      if (to !== tabId) return;
      await handBack(tabId);
      live.current.onDone();
    };
    window.__beforeTabClose = async (id) => {
      if (id !== tabId) return;
      dirty.current = false;
      live.current.onDone();
    };
    return () => {
      on = false;
      void handBack(tabId).catch(() => {});
      delete window.__beforeTabSwitch;
      delete window.__beforeTabClose;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabId]);

  // The second engine stops once the pane is gone (not at once: StrictMode and quick toggles mount it again)
  useEffect(
    () => () => {
      engineCloseTimer = window.setTimeout(() => void queued(() => api.engineClose()), 1500);
    },
    [],
  );

  useEffect(() => {
    const msg = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      const d = e.data as { type?: string; page?: string };
      if (d.type === "pane-dirty") {
        dirty.current = true;
        live.current.markTabDirty(tabId);
      } else if (d.type === "pane-page" && d.page) live.current.onPage(d.page);
      // A click in the frame does not reach this window: the frame says so, to focus its pane
      else if (d.type === "pane-focus") live.current.onFocus();
    };
    window.addEventListener("message", msg);
    return () => window.removeEventListener("message", msg);
  }, [tabId]);

  useEffect(() => {
    frame.current?.contentWindow?.postMessage({ type: "page", page }, "*");
  }, [page]);

  if (state.error)
    return (
      <div className="page-inner">
        <p className="neg">{state.error}</p>
      </div>
    );
  if (!state.ready || state.tab !== tabId)
    return (
      <div className="page-inner muted pane-starting">
        <span className="spinner" aria-hidden /> Opening the build beside… (a few seconds the first time)
      </div>
    );
  return <iframe ref={frame} key={tabId} className="pane-frame" src={`/?engine=1&page=${encodeURIComponent(startPage.current)}`} title="Build beside" />;
}

/** The app as shown in the split view's frame: one page of another build, on the second engine. */
export function PaneApp() {
  const store = useStore();
  const [page, setPageState] = useState(() => {
    const q = new URLSearchParams(window.location.search).get("page");
    const p = q ? betaAlias(q) : q;
    return known(p) ? p : "dashboard";
  });
  const live = useRef(store);
  live.current = store;
  useEffect(() => {
    const fromParent = (e: MessageEvent) => {
      const d = e.data as { type?: string; page?: string };
      if (e.source === window.parent && d.type === "page" && known(d.page)) setPageState(d.page);
    };
    // Links between pages ("Open in Craft"…) change this pane's page; the main window's selector follows
    const go = (e: Event) => {
      let id = (e as CustomEvent<string>).detail;
      if (id === "db") id = "items";
      id = betaAlias(id);
      if (!known(id)) return;
      setPageState(id);
      window.parent.postMessage({ type: "pane-page", page: id }, "*");
    };
    const key = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.altKey || e.metaKey) return;
      const k = e.key.toLowerCase();
      if (k !== "z" && k !== "y") return;
      const t = e.target;
      if (t instanceof HTMLElement && (t.closest("input, textarea, select, [contenteditable=true]") || t.isContentEditable)) return;
      e.preventDefault();
      void (k === "y" || e.shiftKey ? live.current.redo() : live.current.undo());
    };
    const focus = () => window.parent.postMessage({ type: "pane-focus" }, "*");
    window.addEventListener("message", fromParent);
    window.addEventListener("studio:page", go);
    window.addEventListener("keydown", key);
    window.addEventListener("pointerdown", focus, true);
    return () => {
      window.removeEventListener("pointerdown", focus, true);
      window.removeEventListener("message", fromParent);
      window.removeEventListener("studio:page", go);
      window.removeEventListener("keydown", key);
    };
  }, []);
  const p = PAGES.find((x) => x.id === page) ?? PAGES[0];
  return (
    <div className="pane-app">
      {store.error && (
        <div className="banner error" role="alert">
          <span>{store.error}</span>
          <button className="btn ghost small" onClick={store.clearError}>
            Dismiss
          </button>
        </div>
      )}
      {store.overview || NO_BUILD_NEEDED.has(p.id) ? (
        <Suspense fallback={<div className="page-inner muted">Loading…</div>}>
          <p.Comp />
        </Suspense>
      ) : (
        <div className="page-inner muted">Loading the build…</div>
      )}
      {store.notice && (
        <div className="toast" role="status">
          {store.notice}
        </div>
      )}
      <HoverTipLayer />
      <ItemEditorHost />
      <ConfirmHost />
    </div>
  );
}
