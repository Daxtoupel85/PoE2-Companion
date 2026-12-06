// Board of rearrangeable panels: moved by grabbing the title bar (pointer events: HTML5 drag and drop is
// intercepted by the Tauri window on Windows), resized from the bottom-right corner (width snaps to the
// grid columns, height is free). Order, widths and heights are saved per board. Panels stack like bricks
// (masonry): each one takes its own height, so a short panel leaves no hole beside a tall one.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

export interface BoardItem {
  id: string;
  title: ReactNode;
  /** Default width in columns */
  span?: number;
  /** Colour of the top border */
  accent?: string;
  /** Content to the right of the title */
  extra?: ReactNode;
  /** Default height of this panel (px or a CSS length), instead of the board's */
  height?: number | string;
  body: ReactNode;
}

interface Saved {
  order: string[];
  spans: Record<string, number>;
  /** Heights set by the user (px) */
  heights: Record<string, number>;
}

const GAP = 14;
const MIN_HEIGHT = 120;
/** Grid row unit: a panel spans as many rows as its height needs. */
const ROW = 2;

function load(id: string): Saved {
  try {
    const s = JSON.parse(localStorage.getItem(`board:${id}`) ?? "");
    if (Array.isArray(s.order)) return { order: s.order, spans: s.spans ?? {}, heights: s.heights ?? {} };
  } catch {
    /* nothing saved */
  }
  return { order: [], spans: {}, heights: {} };
}

/** Pointer drag helper: calls `move` with the offset from the start, then `end`. */
function dragFrom(e: React.PointerEvent, move: (dx: number, dy: number, ev: PointerEvent) => void, end: () => void) {
  e.preventDefault();
  const handle = e.currentTarget as HTMLElement;
  handle.setPointerCapture(e.pointerId);
  const x0 = e.clientX, y0 = e.clientY;
  const onMove = (ev: PointerEvent) => move(ev.clientX - x0, ev.clientY - y0, ev);
  const onUp = () => {
    handle.removeEventListener("pointermove", onMove);
    handle.removeEventListener("pointerup", onUp);
    handle.removeEventListener("pointercancel", onUp);
    end();
  };
  handle.addEventListener("pointermove", onMove);
  handle.addEventListener("pointerup", onUp);
  handle.addEventListener("pointercancel", onUp);
}

/**
 * `height`: default panel height (px or a CSS length; the content scrolls inside) so that all blocks start with the same size.
 * `maxHeight`: panels take their content's height up to this, then scroll. Without either, a panel is as tall as its
 * content until the user sets a height.
 * `aligned`: panels sit in plain rows, each row as tall as its tallest panel (no masonry), for boards whose wide and
 * narrow panels would otherwise leave holes between them.
 */
export function Board({
  id,
  items,
  minCol = 360,
  maxCols,
  height,
  maxHeight,
  aligned,
}: {
  id: string;
  items: BoardItem[];
  minCol?: number;
  maxCols?: number;
  height?: number | string;
  maxHeight?: number;
  aligned?: boolean;
}) {
  const [saved, setSaved] = useState<Saved>(() => load(id));
  // Another board id (the filtered view, a new layout version): its own saved layout, never the previous one's
  const [shownId, setShownId] = useState(id);
  if (shownId !== id) {
    setShownId(id);
    setSaved(load(id));
  }
  const [dragging, setDragging] = useState<string | null>(null);
  const [resizing, setResizing] = useState<string | null>(null);
  const [cols, setCols] = useState(3);
  const gridRef = useRef<HTMLDivElement>(null);
  /** Rows each panel spans, from its measured height */
  const [rows, setRows] = useState<Record<string, number>>({});
  useLayoutEffect(() => {
    const grid = gridRef.current;
    if (!grid) return;
    const measure = (els: Element[]) =>
      setRows((r) => {
        let next = r;
        for (const el of els) {
          const key = (el as HTMLElement).dataset.boardItem;
          if (!key) continue;
          const n = Math.ceil(((el as HTMLElement).offsetHeight + GAP) / ROW);
          if (next[key] !== n) next = { ...next, [key]: n };
        }
        return next;
      });
    const ro = new ResizeObserver((entries) => measure(entries.map((e) => e.target)));
    const watch = () => {
      ro.disconnect();
      const cards = [...grid.querySelectorAll(":scope > [data-board-item]")];
      cards.forEach((c) => ro.observe(c));
      measure(cards);
    };
    watch();
    const mo = new MutationObserver(watch);
    mo.observe(grid, { childList: true });
    return () => {
      ro.disconnect();
      mo.disconnect();
    };
  }, []);
  useEffect(() => {
    if (shownId === id) localStorage.setItem(`board:${id}`, JSON.stringify(saved));
  }, [id, shownId, saved]);

  // Number of grid columns (depends on the window width): widths are capped to it.
  useLayoutEffect(() => {
    const grid = gridRef.current;
    if (!grid) return;
    // From the width, as auto-fill does: the computed template also lists the implicit columns a wide panel adds,
    // which would keep a narrow window at the count of a wide one
    const count = () => {
      const w = grid.getBoundingClientRect().width;
      const col = Math.min(w, maxCols ? Math.max(minCol, (w - GAP * (maxCols - 1)) / maxCols) : minCol);
      setCols(Math.max(1, Math.floor((w + GAP) / (col + GAP))));
    };
    count();
    const ro = new ResizeObserver(count);
    ro.observe(grid);
    return () => ro.disconnect();
  }, [minCol, maxCols]);

  // Order: the saved one, then new panels in their original order
  const known = new Set(items.map((i) => i.id));
  const order = [...saved.order.filter((x) => known.has(x)), ...items.map((i) => i.id).filter((x) => !saved.order.includes(x))];
  const orderRef = useRef(order);
  orderRef.current = order;
  const byId = new Map(items.map((i) => [i.id, i]));

  const startDrag = (key: string, e: React.PointerEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button, input, select, a, textarea")) return;
    setDragging(key);
    dragFrom(
      e,
      (_dx, _dy, ev) => {
        // Panel under the pointer (the panel being moved lets the pointer through)
        const el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>("[data-board-item]");
        const over = el?.dataset.boardItem;
        if (!over || over === key || !gridRef.current?.contains(el!)) return;
        const cur = orderRef.current;
        const from = cur.indexOf(key), to = cur.indexOf(over);
        if (from < 0 || to < 0) return;
        const next = cur.filter((x) => x !== key);
        next.splice(to, 0, key);
        setSaved((s) => ({ ...s, order: next }));
      },
      () => setDragging(null),
    );
  };

  const startResize = (key: string, e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const card = (e.currentTarget as HTMLElement).closest<HTMLElement>("[data-board-item]");
    const grid = gridRef.current;
    if (!card || !grid) return;
    e.stopPropagation();
    const w0 = card.offsetWidth, h0 = card.offsetHeight;
    const colW = (grid.clientWidth - GAP * (cols - 1)) / cols;
    setResizing(key);
    dragFrom(
      e,
      (dx, dy) => {
        const span = Math.min(cols, Math.max(1, Math.round((w0 + dx + GAP) / (colW + GAP))));
        const h = Math.max(MIN_HEIGHT, Math.round(h0 + dy));
        setSaved((s) => (s.spans[key] === span && s.heights[key] === h ? s : { ...s, spans: { ...s.spans, [key]: span }, heights: { ...s.heights, [key]: h } }));
      },
      () => setResizing(null),
    );
  };

  const resetSize = (key: string) =>
    setSaved((s) => {
      const spans = { ...s.spans }, heights = { ...s.heights };
      delete spans[key];
      delete heights[key];
      return { ...s, spans, heights };
    });

  const custom = saved.order.length > 0 || Object.keys(saved.spans).length > 0 || Object.keys(saved.heights).length > 0;
  return (
    <div className={`board-wrap ${dragging ? "is-dragging" : ""} ${resizing ? "is-resizing" : ""}`}>
      {custom && (
        <button className="btn ghost small board-reset" onClick={() => setSaved({ order: [], spans: {}, heights: {} })} title="Restore the default layout">
          Reset layout
        </button>
      )}
      {/* `maxCols`: a column never gets narrower than its share of `maxCols` columns */}
      <div
        ref={gridRef}
        className={`board ${aligned ? "aligned" : ""}`}
        style={{ gridTemplateColumns: `repeat(auto-fill, minmax(min(${maxCols ? `max(${minCol}px, calc((100% - ${GAP * (maxCols - 1)}px) / ${maxCols}))` : `${minCol}px`}, 100%), 1fr))` }}
      >
        {order.map((key) => {
          const it = byId.get(key)!;
          const span = Math.min(cols, saved.spans[key] ?? it.span ?? 1);
          const h = saved.heights[key] ?? it.height ?? height;
          const capped = !h && maxHeight;
          const nextSpan = span >= Math.min(3, cols) ? 1 : span + 1;
          return (
            <section
              key={key}
              data-board-item={key}
              className={`board-card ${h || capped ? "sized" : ""} ${it.accent ? "accented" : ""} ${dragging === key ? "dragging" : ""} ${resizing === key ? "resizing" : ""}`}
              style={{
                gridColumn: span > 1 ? `span ${span}` : undefined,
                gridRow: !aligned && rows[key] ? `span ${rows[key]}` : undefined,
                height: h,
                maxHeight: capped ? maxHeight : undefined,
                ...(it.accent ? ({ "--card-accent": it.accent } as React.CSSProperties) : {}),
              }}
            >
              <header className="board-head" onPointerDown={(e) => startDrag(key, e)} title="Drag to move">
                <h3>{it.title}</h3>
                {it.extra}
                <span className="grow" />
                {cols > 1 && (
                  <button className="board-span" title={nextSpan > span ? "Widen" : "Shrink"} onClick={() => setSaved((s) => ({ ...s, spans: { ...s.spans, [key]: nextSpan } }))}>
                    <SpanGlyph span={span} />
                  </button>
                )}
              </header>
              <div className="board-body">{it.body}</div>
              <span
                className="board-resize"
                onPointerDown={(e) => startResize(key, e)}
                onDoubleClick={() => resetSize(key)}
                title="Drag to resize, double-click for the default size"
                aria-hidden
              />
            </section>
          );
        })}
      </div>
    </div>
  );
}

/** Shows the current width (1, 2 or 3 columns). */
function SpanGlyph({ span }: { span: number }) {
  return (
    <svg width="18" height="10" viewBox="0 0 18 10" aria-hidden>
      {[0, 1, 2].map((i) => (
        <rect key={i} x={i * 6.5} y="1" width="5" height="8" rx="1.5" fill="currentColor" opacity={i < span ? 0.9 : 0.25} />
      ))}
    </svg>
  );
}
