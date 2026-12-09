// Hover tooltips (items, gems, item database): the content comes from the engine (same tooltips
// as PoB, comparison included). A single floating tooltip for the whole app (<HoverTipLayer />).
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import type { TooltipLine } from "../api";
import { useStore } from "../store";
import { Segs } from "./ui";

/** The engine comparison lines that matter most (total damage, eHP): drawn bold so they stand out */
const KEY_LINE = /^[+-−]?[d.,]+%?s+(Total DPS|Full DPS|Combined DPS|Effective Hit Pool|Total EHP)/i;
const isKeyLine = (l: TooltipLine) => KEY_LINE.test((l.segs ?? []).map((s) => s.t).join("").trim());

export function TipLines({ lines, className }: { lines: TooltipLine[]; className?: string }) {
  return (
    <div className={`item-tip ${className ?? ""}`}>
      {lines.map((l, i) =>
        l.sep ? (
          <hr key={i} />
        ) : (
          <div key={i} className={`tip-line ${l.center ? "center" : ""} ${l.size && l.size >= 20 ? "title" : ""} ${l.src ? `tip-${l.src}` : ""} ${isKeyLine(l) ? "tip-key" : ""}`}>
            <Segs segs={l.segs} />
          </div>
        ),
      )}
    </div>
  );
}

type Loader = () => Promise<{ lines: TooltipLine[] }>;
interface TipState {
  key: string;
  x: number;
  y: number;
  load: Loader;
  art?: ReactNode;
  extra?: ReactNode;
}

let setGlobal: ((s: TipState | null) => void) | null = null;
/** Moves the visible tooltip without a React render (mouse moves over the same element). */
let moveGlobal: ((x: number, y: number) => void) | null = null;
let shownKey: string | null = null;
let showTimer = 0;
const cache = new Map<string, TooltipLine[]>();
let cacheVersion = -1;

/** Props to spread on an element so it shows a tooltip on hover. `key` identifies the content,
 *  `art` (optional) is the image shown at the top (item, gem), `extra` a block under the text (where a jewel sits). */
export function hoverTip(key: string, load: Loader, art?: ReactNode, extra?: ReactNode) {
  const move = (e: MouseEvent) => {
    const { clientX: x, clientY: y } = e;
    window.clearTimeout(showTimer);
    if (shownKey === key && moveGlobal) {
      moveGlobal(x, y);
      return;
    }
    // Short delay: no engine call when the mouse is just passing over.
    showTimer = window.setTimeout(() => setGlobal?.({ key, x, y, load, art, extra }), cache.has(key) ? 0 : 120);
  };
  return {
    onMouseEnter: move,
    onMouseMove: move,
    onMouseLeave: () => {
      window.clearTimeout(showTimer);
      shownKey = null;
      setGlobal?.(null);
    },
  };
}

export function HoverTipLayer() {
  const { version } = useStore();
  const [tip, setTip] = useState<TipState | null>(null);
  const [lines, setLines] = useState<TooltipLine[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const at = useRef({ x: 0, y: 0 });
  shownKey = tip?.key ?? null;
  // Places the tooltip next to the mouse, inside the window (direct DOM write, no render).
  const place = () => {
    const el = ref.current;
    if (!el) return;
    const { x, y } = at.current;
    // A tooltip taller than the window (a gem with many stat sets) is scaled down to fit, never cut
    const room = window.innerHeight - 16;
    const k = el.offsetHeight > room ? room / el.offsetHeight : 1;
    const w = el.offsetWidth * k, h = el.offsetHeight * k;
    let left = x + 18, top = y + 14;
    if (left + w > window.innerWidth - 8) left = Math.max(8, x - w - 18);
    if (top + h > window.innerHeight - 8) top = Math.max(8, window.innerHeight - h - 8);
    el.style.transform = `translate(${left}px, ${top}px)${k < 1 ? ` scale(${k})` : ""}`;
  };

  useEffect(() => {
    setGlobal = setTip;
    moveGlobal = (x, y) => {
      at.current = { x, y };
      place();
    };
    // A click or a scroll closes the tooltip (the hovered element can disappear without a "mouseleave").
    const hide = () => {
      window.clearTimeout(showTimer);
      shownKey = null;
      setTip(null);
    };
    window.addEventListener("mousedown", hide, true);
    window.addEventListener("wheel", hide, true);
    return () => {
      setGlobal = null;
      moveGlobal = null;
      window.removeEventListener("mousedown", hide, true);
      window.removeEventListener("wheel", hide, true);
    };
  }, []);

  // The build changed (an edit, or another tab): comparisons are no longer valid, and the hovered element may
  // now stand for something else (gem 2 of group 1 of another build): the tooltip closes
  if (cacheVersion !== version) {
    cache.clear();
    cacheVersion = version;
    if (tip) {
      shownKey = null;
      setTip(null);
    }
  }

  const key = tip?.key;
  useEffect(() => {
    if (!tip) {
      setLines(null);
      setErr(null);
      return;
    }
    const hit = cache.get(tip.key);
    if (hit) {
      setLines(hit);
      return;
    }
    setLines(null);
    setErr(null);
    let alive = true;
    tip.load().then(
      (r) => {
        if (cacheVersion === version) cache.set(tip.key, r.lines);
        if (alive) setLines(r.lines);
      },
      (e) => alive && setErr(String(e)),
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, version]);

  useLayoutEffect(() => {
    if (!tip) return;
    at.current = { x: tip.x, y: tip.y };
    place();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tip, lines, err]);

  if (!tip) return null;
  return (
    <div ref={ref} className="hover-tip">
      {tip.art && <div className="hover-tip-art">{tip.art}</div>}
      {err ? <div className="item-tip neg">{err}</div> : lines ? lines.length > 0 && <TipLines lines={lines} /> : <div className="item-tip muted small">Calculating…</div>}
      {tip.extra && <div className="hover-tip-extra">{tip.extra}</div>}
    </div>
  );
}
