// Passive tree rendering with the real game images (icons, frames, class and ascendancy
// backgrounds), decoded by the app from PoB's files (treeart protocol, see treeart.rs).
// Mouse wheel zoom, mouse drag to pan, hover (tooltip + path) and click to allocate / remove.
//
// Everything is drawn in world units: when zooming out, frames shrink along with the rest (no
// outlines getting thicker). When a node gets too small to read, it switches to a
// plain coloured dot (level of detail).
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { dimmed, dimmedReady, sheetFor, sheetListeners, type Sprite } from "./sprites";
import type { JewelRadius, JewelRing } from "../api";

export interface TreeNodeArt {
  icon?: string;
  /** Half-size of the icon (world units). */
  size?: number;
  frame?: { unalloc?: string; path?: string; alloc?: string };
  frameSize?: number;
  /** Glow behind notables (lit when allocated). */
  effect?: string;
  effectSize?: number;
}

export interface TreeNode {
  id: number;
  x: number;
  y: number;
  /** Normal, Notable, Keystone, Socket, Mastery, ClassStart, AscendClassStart */
  type: string;
  name: string;
  stats: string[];
  asc: string | null;
  attr?: boolean;
  unlock?: number[];
  /** Jewel socket without a radius ring (charm, cluster, Sinister sockets). */
  noRadius?: boolean;
  /** Sinister socket, granted by the Voices jewel. */
  sinister?: boolean;
  art?: TreeNodeArt;
}

export interface TreeEdge {
  a: number;
  b: number;
  /** Circular arc (nodes on the same orbit): centre, radius, angles (radians). */
  arc?: { cx: number; cy: number; r: number; a1: number; a2: number } | null;
}

export type TreeSprite = Sprite;

export interface TreeDecor {
  x: number;
  y: number;
  image?: string;
  size: number;
  asc?: string;
  unlock?: number[];
}

export interface TreeAscendancy {
  id: number;
  name: string;
  internalId: string;
  replace?: string;
  replaceBy?: string;
  bg?: { image?: string; x: number; y: number; w: number; h: number };
}

export interface TreeClassInfo {
  id: number;
  name: string;
  startNode?: number;
  ascendancies: TreeAscendancy[];
  bg?: { image?: string; x: number; y: number; w: number; h: number; activeW?: number; activeH?: number; treeW?: number; treeH?: number };
}

export interface TreeData {
  version: string;
  nodes: TreeNode[];
  edges: TreeEdge[];
  decor?: TreeDecor[];
  classes: TreeClassInfo[];
  sprites?: Record<string, TreeSprite>;
}

export interface TreeView {
  alloc: Set<number>;
  /** Nodes to highlight (search). */
  highlight: Set<number>;
  /** Path previewed on hover. */
  preview: Set<number>;
  /** Nodes that would be removed when hovering an allocated node. */
  removePreview: Set<number>;
  /** Class and ascendancy of the build (internal ascendancy id, e.g. "Stormweaver"). */
  classId: number;
  ascendancy: string | null;
  /** Specific colour for some allocated nodes (chosen attributes: Str, Dex, Int). */
  nodeColor: Map<number, string>;
  /** Nodes allocated to weapon set 1 (red), 2 (green) and 3 (blue, with "Gain an additional Weapon Set"). */
  ws1?: Set<number>;
  ws2?: Set<number>;
  ws3?: Set<number>;
  /** Current allocation mode: 0 normal, 1 to 3 = weapon set (colours the previewed path). */
  mode?: 0 | 1 | 2 | 3;
  /** Nodes highlighted from another page (optimizer): golden glow. */
  focus?: Set<number>;
  /** Jewels socketed in the tree: socket node id -> picture URL. */
  jewels?: Map<number, string>;
  /** Nodes granted by items (Voices' Sinister sockets…): drawn as allocated. */
  granted?: Set<number>;
  /** Jewel radius rings, Intuitive Leap-like keystone rings, and every radius (hover preview). */
  rings?: JewelRing[];
  leapRings?: { node: number; outer: number }[];
  radii?: JewelRadius[];
}

// Ring tints of Timeless jewels (by conqueror), the others are neutral as in PoB.
const CONQUEROR: Record<string, string> = {
  vaal: "232,84,64", karui: "236,140,58", maraketh: "232,200,96", templar: "240,214,140",
  eternal: "190,220,255", kalguur: "96,170,255", kalguuran: "96,170,255", abyss: "110,210,120",
};

// Jewel pictures, loaded once; the tree redraws when one arrives.
const jewelImages = new Map<string, HTMLImageElement>();
function jewelImage(url: string, onLoad: () => void) {
  let img = jewelImages.get(url);
  if (!img) {
    img = new Image();
    img.src = url;
    jewelImages.set(url, img);
  }
  if (!img.complete) img.addEventListener("load", onLoad, { once: true });
  return img.complete && img.naturalWidth > 0 ? img : null;
}

/** Hidden ascendancies: variants that replace another are only shown when chosen (as in PoB). */
export function hiddenAscendancies(classes: TreeClassInfo[], current: string | null): Set<string> {
  const hidden = new Set<string>();
  for (const c of classes)
    for (const a of c.ascendancies) {
      if (a.replaceBy && a.replaceBy === current) hidden.add(a.internalId);
      else if (a.replace && a.internalId !== current) hidden.add(a.internalId);
    }
  return hidden;
}

// ---------------------------------------------------------------------------

const C = {
  bg: "#07080b",
  edge: "rgba(120,112,96,0.55)",
  edgeAlloc: "#e2b35c",
  edgePreview: "#7fd6a0",
  edgeRemove: "#e86a5f",
  dot: "rgba(150,158,176,0.55)",
  dotAlloc: "#e2b35c",
  preview: "#7fd6a0",
  remove: "#e86a5f",
  highlight: "#5cb8ff",
  ws1: "#e0464a",
  ws2: "#3fd07a",
  ws3: "#5a8ff0",
  focus: "#ffd27a",
  sinister: "#b884ff",
};

const FALLBACK_SIZE: Record<string, number> = { Normal: 37, Notable: 54, Keystone: 82, Socket: 76, ClassStart: 0, AscendClassStart: 50 };

function nodeSize(n: TreeNode) {
  return n.art?.size ?? n.art?.frameSize ?? FALLBACK_SIZE[n.type] ?? 37;
}

interface Props {
  data: TreeData;
  view: TreeView;
  onHover: (node: TreeNode | null, screen: { x: number; y: number } | null) => void;
  onClick: (node: TreeNode) => void;
  /** Changes on every recentre request. */
  fitKey: number;
  /** Centre the view on a node (key changes on every request). */
  focusNode?: { id: number; key: number; zoom?: number } | null;
}

/**
 * Memoised: the parent page re-renders on every mouse move (tooltip), the tree must only
 * redraw when its data, view or size change. Callbacks go through refs.
 */
export const TreeCanvas = memo(TreeCanvasImpl, (a, b) => a.data === b.data && a.view === b.view && a.fitKey === b.fitKey && a.focusNode?.key === b.focusNode?.key);

function TreeCanvasImpl({ data, view, onHover: onHoverProp, onClick: onClickProp, fitKey, focusNode }: Props) {
  const cbs = useRef({ onHover: onHoverProp, onClick: onClickProp });
  cbs.current = { onHover: onHoverProp, onClick: onClickProp };
  const onHover: Props["onHover"] = (n, p) => cbs.current.onHover(n, p);
  const onClick: Props["onClick"] = (n) => cbs.current.onClick(n);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const cam = useRef({ x: 0, y: 0, s: 0.05 });
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const hoverRef = useRef<TreeNode | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const frame = useRef(0);

  const hidden = useMemo(() => hiddenAscendancies(data.classes, view.ascendancy), [data, view.ascendancy]);
  const visible = useMemo(() => data.nodes.filter((n) => !n.asc || !hidden.has(n.asc)), [data, hidden]);
  const byId = useMemo(() => new Map(data.nodes.map((n) => [n.id, n])), [data]);
  const visibleIds = useMemo(() => new Set(visible.map((n) => n.id)), [visible]);
  // While the wheel or a drag moves the view, images are drawn with a cheaper filter; a sharp frame follows
  const moving = useRef(false);
  const settle = useRef(0);
  const markMoving = () => {
    moving.current = true;
    window.clearTimeout(settle.current);
    settle.current = window.setTimeout(() => {
      moving.current = false;
      requestDraw();
    }, 140);
  };
  /** Links grouped by how they are drawn (normal, allocated, previewed path, removal, weapon sets), as one path per
   * group in world units: built when the view changes, not on every frame of a zoom or a pan. */
  const edgePaths = useMemo(() => {
    const ws1 = view.ws1 ?? new Set<number>(), ws2 = view.ws2 ?? new Set<number>(), ws3 = view.ws3 ?? new Set<number>();
    const paths = [0, 1, 2, 3, 4, 5, 6].map(() => new Path2D());
    for (const e of data.edges) {
      if (!visibleIds.has(e.a) || !visibleIds.has(e.b)) continue;
      const aA = view.alloc.has(e.a), bA = view.alloc.has(e.b);
      const kind =
        view.removePreview.has(e.a) || view.removePreview.has(e.b)
          ? aA && bA
            ? 3
            : 0
          : aA && bA
            ? ws1.has(e.a) || ws1.has(e.b)
              ? 4
              : ws2.has(e.a) || ws2.has(e.b)
                ? 5
                : ws3.has(e.a) || ws3.has(e.b)
                  ? 6
                  : 1
            : (view.preview.has(e.a) || aA) && (view.preview.has(e.b) || bA) && (view.preview.has(e.a) || view.preview.has(e.b))
              ? 2
              : 0;
      const path = paths[kind];
      if (e.arc) {
        path.moveTo(e.arc.cx + e.arc.r * Math.cos(e.arc.a1), e.arc.cy + e.arc.r * Math.sin(e.arc.a1));
        path.arc(e.arc.cx, e.arc.cy, e.arc.r, e.arc.a1, e.arc.a2);
      } else {
        const a = byId.get(e.a)!, b = byId.get(e.b)!;
        path.moveTo(a.x, a.y);
        path.lineTo(b.x, b.y);
      }
    }
    return paths;
  }, [data, view, visibleIds, byId]);
  const grid = useMemo(() => {
    const cell = 400;
    const g = new Map<string, TreeNode[]>();
    for (const n of visible) {
      const k = `${Math.floor(n.x / cell)},${Math.floor(n.y / cell)}`;
      const list = g.get(k);
      if (list) list.push(n);
      else g.set(k, [n]);
    }
    return { cell, g };
  }, [visible]);

  const bounds = useMemo(() => {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const n of visible) {
      if (n.x < minX) minX = n.x;
      if (n.y < minY) minY = n.y;
      if (n.x > maxX) maxX = n.x;
      if (n.y > maxY) maxY = n.y;
    }
    return { minX, minY, maxX, maxY };
  }, [visible]);

  // Redraw when an image finishes loading
  useEffect(() => {
    const f = () => requestDraw();
    sheetListeners.add(f);
    return () => {
      sheetListeners.delete(f);
    };
  });

  // Container size
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Recentre: on allocated nodes if any, otherwise the whole tree. Only when the tree first shows and on the
  // Recentre button: a change of ascendancy or class (other visible nodes) must not move the view.
  const fitted = useRef<number | null>(null);
  const focused = useRef<number | null>(null);
  useEffect(() => {
    if (fitted.current === fitKey) return;
    // a pending centring on a node wins over the first automatic fit
    if (fitted.current === null && focusNode && focused.current !== focusNode.key && byId.has(focusNode.id)) return;
    let { minX, minY, maxX, maxY } = bounds;
    const allocated = visible.filter((n) => view.alloc.has(n.id) && !n.asc);
    if (allocated.length > 3) {
      minX = Math.min(...allocated.map((n) => n.x)) - 1500;
      maxX = Math.max(...allocated.map((n) => n.x)) + 1500;
      minY = Math.min(...allocated.map((n) => n.y)) - 1500;
      maxY = Math.max(...allocated.map((n) => n.y)) + 1500;
    }
    if (!isFinite(minX) || size.w === 0) return;
    const s = Math.min(size.w / (maxX - minX), size.h / (maxY - minY)) * 0.95;
    cam.current = { s, x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
    fitted.current = fitKey;
    requestDraw();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey, bounds, size.w === 0]);

  // Centre on a requested node (link from the optimizer, a jewel…): once per request
  useEffect(() => {
    if (!focusNode || size.w === 0 || focused.current === focusNode.key) return;
    const n = byId.get(focusNode.id);
    if (!n) return;
    cam.current = { s: focusNode.zoom ?? Math.max(cam.current.s, 0.22), x: n.x, y: n.y };
    focused.current = focusNode.key;
    fitted.current ??= fitKey; // the first automatic fit is no longer needed
    requestDraw();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusNode?.key, size.w === 0, byId]);

  const toWorld = (x: number, y: number) => {
    const c = cam.current;
    return { x: (x - size.w / 2) / c.s + c.x, y: (y - size.h / 2) / c.s + c.y };
  };

  function draw() {
    const canvas = canvasRef.current;
    if (!canvas || size.w === 0) return;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(size.w * dpr) || canvas.height !== Math.round(size.h * dpr)) {
      canvas.width = Math.round(size.w * dpr);
      canvas.height = Math.round(size.h * dpr);
    }
    const ctx = canvas.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = C.bg;
    ctx.fillRect(0, 0, size.w, size.h);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = moving.current ? "low" : "high";

    const c = cam.current;
    const sprites = data.sprites ?? {};
    const ver = data.version;
    ctx.save();
    ctx.translate(size.w / 2, size.h / 2);
    ctx.scale(c.s, c.s);
    ctx.translate(-c.x, -c.y);

    // Visible area (world), with a margin
    const half = { w: size.w / 2 / c.s, h: size.h / 2 / c.s };
    const vx0 = c.x - half.w, vx1 = c.x + half.w, vy0 = c.y - half.h, vy1 = c.y + half.h;
    const inView = (x: number, y: number, r: number) => x + r >= vx0 && x - r <= vx1 && y + r >= vy0 && y - r <= vy1;
    const px = 1 / c.s; // one screen pixel in world units

    /** Draws a centred sprite (hw, hh = half-sizes). Returns false if it is not available (yet). */
    const sprite = (name: string | undefined, x: number, y: number, hw: number, hh: number, dim = false) => {
      if (!name) return false;
      const sp = sprites[name];
      if (!sp || !inView(x, y, Math.max(hw, hh))) return false;
      const s = sheetFor(ver, sp);
      if (!s) return false;
      if (dim && (s.sw > 512 || !dimmedReady(s.sheet))) {
        // Large images (ascendancy backgrounds): darkened through transparency, without an in-memory copy
        const a = ctx.globalAlpha;
        ctx.globalAlpha = a * 0.45;
        ctx.drawImage(s.sheet.img, s.sx, s.sy, s.sw, s.sh, x - hw, y - hh, hw * 2, hh * 2);
        ctx.globalAlpha = a;
      } else {
        ctx.drawImage(dim ? dimmed(s.sheet) : s.sheet.img, s.sx, s.sy, s.sw, s.sh, x - hw, y - hh, hw * 2, hh * 2);
      }
      return true;
    };
    const unlocked = (list?: number[]) => !list || list.some((id) => view.alloc.has(id));

    // 1. Class background (art of the chosen ascendancy) and centre circle pointing to the start.
    const cls = data.classes.find((k) => k.id === view.classId);
    if (cls?.bg) {
      const b = cls.bg;
      const asc = cls.ascendancies.find((a) => a.internalId === view.ascendancy);
      sprite(asc?.bg?.image ?? b.image, b.x, b.y, b.w, b.h);
      const start = cls.startNode != null ? byId.get(cls.startNode) : undefined;
      if (b.activeW && start) {
        const ang = Math.PI / 2 + Math.atan2(start.y - b.y, start.x - b.x);
        ctx.save();
        ctx.translate(b.x, b.y);
        ctx.rotate(ang);
        sprite("BGTreeActive", 0, 0, b.activeW, b.activeH ?? b.activeW);
        ctx.restore();
      }
      if (b.treeW) sprite("BGTree", b.x, b.y, b.treeW, b.treeH ?? b.treeW);
    }

    // 2. All ascendancies (the build's one fully lit, the others darkened)
    for (const k of data.classes)
      for (const a of k.ascendancies) {
        if (!a.bg || hidden.has(a.internalId)) continue;
        sprite(a.bg.image, a.bg.x, a.bg.y, a.bg.w, a.bg.h, a.internalId !== view.ascendancy);
      }

    // 3. Decorations at group centres
    ctx.globalAlpha = 0.15;
    for (const d of data.decor ?? []) {
      if ((d.asc && hidden.has(d.asc)) || !unlocked(d.unlock)) continue;
      sprite(d.image, d.x, d.y, d.size, d.size);
    }
    ctx.globalAlpha = 1;

    // 4. Links: normal ones first, then highlighted ones on top. Width in world units.
    const ws1 = view.ws1 ?? new Set<number>(), ws2 = view.ws2 ?? new Set<number>(), ws3 = view.ws3 ?? new Set<number>();
    const previewCol = view.mode === 1 ? C.ws1 : view.mode === 2 ? C.ws2 : view.mode === 3 ? C.ws3 : C.edgePreview;
    const layers: [string, number][] = [
      [C.edge, 7],
      [C.edgeAlloc, 11],
      [previewCol, 11],
      [C.edgeRemove, 11],
      [C.ws1, 11],
      [C.ws2, 11],
      [C.ws3, 11],
    ];
    ctx.lineCap = "round";
    for (let layer = 0; layer < layers.length; layer++) {
      ctx.strokeStyle = layers[layer][0];
      ctx.lineWidth = Math.max(layers[layer][1], (layer === 0 ? 0.6 : 1.8) * px);
      ctx.stroke(edgePaths[layer]);
    }

    // 4b. Jewel radius rings (PoB: allocated sockets with a radius jewel, From Nothing on its keystones,
    // Intuitive Leap-like rings on allocated keystones), then every radius around a hovered socket.
    const shaded = (x: number, y: number, outer: number, inner: number, rgb: string) => {
      if (!inView(x, y, outer)) return;
      const band = (r: number, toward: number) => {
        const g = ctx.createRadialGradient(x, y, Math.min(r, toward), x, y, Math.max(r, toward));
        const edge = `rgba(${rgb},0.26)`, clear = `rgba(${rgb},0)`;
        g.addColorStop(0, toward < r ? clear : edge);
        g.addColorStop(1, toward < r ? edge : clear);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x, y, Math.max(r, toward), 0, Math.PI * 2);
        ctx.arc(x, y, Math.min(r, toward), 0, Math.PI * 2, true);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(${rgb},0.75)`;
        ctx.lineWidth = Math.max(5, 1.4 * px);
        ctx.stroke();
      };
      band(outer, outer * 0.86);
      if (inner > 0) band(inner, Math.min(outer, inner * 1.14));
    };
    const neutral = "235,222,190";
    for (const ring of view.rings ?? []) {
      if (!ring.active) continue;
      const sock = byId.get(ring.node);
      if (!sock || !visibleIds.has(sock.id)) continue;
      if (ring.keystones) {
        for (const id of ring.keystones) {
          const k = byId.get(id);
          if (k) shaded(k.x, k.y, ring.outer, 150, neutral);
        }
      } else shaded(sock.x, sock.y, ring.outer, ring.inner, (ring.conqueror && CONQUEROR[ring.conqueror]) || neutral);
    }
    for (const lr of view.leapRings ?? []) {
      const k = byId.get(lr.node);
      if (k) shaded(k.x, k.y, lr.outer, 0, neutral);
    }
    const hov = hoverRef.current;
    if (hov?.type === "Socket" && !hov.noRadius && view.radii) {
      const ring = view.rings?.find((r) => r.node === hov.id);
      ctx.lineWidth = Math.max(6, 1.6 * px);
      for (const r of view.radii) {
        const show = ring?.variable ? r.inner > 0 : r.inner === 0 && !r.increased === !ring?.increased;
        if (!show) continue;
        ctx.strokeStyle = r.col || "#ffffff";
        for (const rad of r.inner > 0 ? [r.outer, r.inner] : [r.outer]) {
          ctx.beginPath();
          ctx.arc(hov.x, hov.y, rad, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
    }

    // 4c. Node effects (the large glow of keystones and notables), all before the nodes: drawn with each node, a
    // glow covered the nodes drawn before it. Unlit ones are faint: left out when zoomed out, where they cost the
    // most and show the least.
    for (const n of visible) {
      if (!n.art?.effect || !n.art.effectSize || !unlocked(n.unlock)) continue;
      const fr = n.art.frameSize ?? nodeSize(n) * 1.4;
      if (fr * c.s < 2.6 || !inView(n.x, n.y, n.art.effectSize)) continue;
      const lit = view.alloc.has(n.id) || !!view.granted?.has(n.id) || view.preview.has(n.id);
      if (!lit && c.s < 0.12) continue;
      ctx.globalAlpha = lit ? 1 : 0.15;
      sprite(n.art.effect, n.x, n.y, n.art.effectSize, n.art.effectSize);
    }
    ctx.globalAlpha = 1;

    // 5. Nodes
    const ringW = Math.max(6, 2 * px);
    const dots = new Map<string, Path2D>();
    for (const n of visible) {
      if (n.type === "ClassStart") continue;
      const r = nodeSize(n);
      const fr = n.art?.frameSize ?? r * 1.4;
      if (!inView(n.x, n.y, Math.max(fr, n.art?.effectSize ?? 0))) continue;
      const alloc = view.alloc.has(n.id) || !!view.granted?.has(n.id);
      const prev = view.preview.has(n.id);
      const rem = view.removePreview.has(n.id);
      const hl = view.highlight.has(n.id) || !!view.focus?.has(n.id);
      const wsCol = ws1.has(n.id) ? C.ws1 : ws2.has(n.id) ? C.ws2 : ws3.has(n.id) ? C.ws3 : undefined;
      const prevCol = view.mode === 1 ? C.ws1 : view.mode === 2 ? C.ws2 : view.mode === 3 ? C.ws3 : C.preview;
      const hlCol = view.focus?.has(n.id) ? C.focus : C.highlight;
      const tiny = fr * c.s < 2.6;

      if (tiny) {
        // Lowest level of detail: a round dot (grouped by colour, drawn in one go)
        const col = rem ? C.remove : alloc ? (wsCol ?? view.nodeColor.get(n.id) ?? C.dotAlloc) : prev ? prevCol : hl ? hlCol : C.dot;
        const big = alloc || prev || rem || hl;
        const d = Math.max(r * (big ? 1 : 0.7), (big ? 1.3 : 0.75) * px);
        let path = dots.get(col);
        if (!path) dots.set(col, (path = new Path2D()));
        path.moveTo(n.x + d, n.y);
        path.arc(n.x, n.y, d, 0, Math.PI * 2);
        continue;
      }

      // Jewel socket textures come out of the decoder with opaque corners: keep only the round part.
      const round = n.type === "Socket";
      if (round) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(n.x, n.y, fr * 0.97, 0, Math.PI * 2);
        ctx.clip();
      }
      // Sinister sockets look the same in every state: the ones Voices does not grant are faded
      if (n.sinister && !alloc) ctx.globalAlpha = 0.4;
      const iconOk = sprite(n.art?.icon, n.x, n.y, r, r, !alloc);
      const state = alloc ? "alloc" : prev ? "path" : "unalloc";
      const frameOk = sprite(n.art?.frame?.[state] ?? n.art?.frame?.unalloc, n.x, n.y, fr, fr);
      if (round) ctx.restore();
      ctx.globalAlpha = 1;
      if (n.sinister && alloc) {
        // granted by Voices: violet glow and ring
        ctx.save();
        ctx.shadowColor = C.sinister;
        ctx.shadowBlur = 14;
        ctx.strokeStyle = C.sinister;
        ctx.lineWidth = ringW * 1.2;
        ctx.beginPath();
        ctx.arc(n.x, n.y, fr * 0.95, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
      if (!iconOk && !frameOk) {
        // Images not ready yet: plain circle
        ctx.beginPath();
        ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
        ctx.fillStyle = alloc ? "#3b2f17" : "#1a1d24";
        ctx.fill();
      }
      // Socketed jewel: its picture inside the socket
      const jewelUrl = view.jewels?.get(n.id);
      if (jewelUrl) {
        const img = jewelImage(jewelUrl, requestDraw);
        if (img) {
          // Inside the socket ring: clipped to a circle (the pictures have an opaque background)
          const rad = r * 0.78;
          const k = Math.min((2 * rad) / img.naturalWidth, (2 * rad) / img.naturalHeight) * 1.25;
          const w = img.naturalWidth * k, h = img.naturalHeight * k;
          ctx.save();
          ctx.beginPath();
          ctx.arc(n.x, n.y, rad, 0, Math.PI * 2);
          ctx.fillStyle = "#0b0b0d";
          ctx.fill();
          ctx.clip();
          ctx.drawImage(img, n.x - w / 2, n.y - h / 2, w, h);
          ctx.restore();
        }
      }
      // State marks on top (chosen attribute, path, removal, search)
      const mark = rem ? C.remove : prev ? prevCol : hl ? hlCol : alloc ? (wsCol ?? view.nodeColor.get(n.id)) : undefined;
      if (mark) {
        ctx.beginPath();
        ctx.arc(n.x, n.y, fr * 0.92, 0, Math.PI * 2);
        ctx.strokeStyle = mark;
        ctx.lineWidth = ringW;
        ctx.stroke();
        if (rem) {
          ctx.fillStyle = "rgba(232,106,95,0.25)";
          ctx.fill();
        }
      }
      // Node highlighted from the optimizer: double golden ring and glow
      if (view.focus?.has(n.id)) {
        ctx.save();
        ctx.shadowColor = C.focus;
        ctx.shadowBlur = 18;
        ctx.strokeStyle = C.focus;
        ctx.lineWidth = ringW * 1.4;
        ctx.beginPath();
        ctx.arc(n.x, n.y, fr * 1.25, 0, Math.PI * 2);
        ctx.stroke();
        ctx.globalAlpha = 0.5;
        ctx.lineWidth = ringW * 0.8;
        ctx.beginPath();
        ctx.arc(n.x, n.y, fr * 1.7, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }
    // Dots: grey ones first, then coloured ones on top
    for (const [col, path] of [...dots].sort((a, b) => (a[0] === C.dot ? 0 : 1) - (b[0] === C.dot ? 0 : 1))) {
      ctx.fillStyle = col;
      ctx.fill(path);
    }
    ctx.restore();
  }

  function requestDraw() {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(draw);
  }

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(requestDraw, [data, view, size, hidden, edgePaths]);

  // Wheel: zoom on the pointer. Native non-passive listener, so the page does not scroll at the same time.
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
      const before = toWorld(sx, sy);
      const c = cam.current;
      c.s = Math.min(2, Math.max(0.012, c.s * Math.pow(1.0015, -e.deltaY)));
      const after = toWorld(sx, sy);
      c.x += before.x - after.x;
      c.y += before.y - after.y;
      markMoving();
      requestDraw();
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  });

  function pick(sx: number, sy: number): TreeNode | null {
    const w = toWorld(sx, sy);
    const cx = Math.floor(w.x / grid.cell), cy = Math.floor(w.y / grid.cell);
    let best: TreeNode | null = null;
    let bestD = Infinity;
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++) {
        for (const n of grid.g.get(`${cx + dx},${cy + dy}`) ?? []) {
          const d = Math.hypot(n.x - w.x, n.y - w.y);
          const r = (n.type === "ClassStart" ? 120 : (n.art?.frameSize ?? nodeSize(n)) * 0.85) + 6 / cam.current.s;
          if (d < r && d < bestD) {
            best = n;
            bestD = d;
          }
        }
      }
    return best;
  }

  return (
    <div className="tree-wrap" ref={wrapRef}>
      <canvas
        ref={canvasRef}
        style={{ width: size.w, height: size.h, cursor: "grab" }}
        onMouseDown={(e) => {
          drag.current = { x: e.clientX, y: e.clientY, moved: false };
        }}
        onMouseMove={(e) => {
          const rect = canvasRef.current!.getBoundingClientRect();
          const d = drag.current;
          if (d && e.buttons & 1) {
            const dx = e.clientX - d.x, dy = e.clientY - d.y;
            if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
            if (d.moved) {
              cam.current.x -= dx / cam.current.s;
              cam.current.y -= dy / cam.current.s;
              d.x = e.clientX;
              d.y = e.clientY;
              markMoving();
              requestDraw();
              return;
            }
          }
          const n = pick(e.clientX - rect.left, e.clientY - rect.top);
          e.currentTarget.style.cursor = n ? "pointer" : "grab";
          if (n !== hoverRef.current) {
            const redraw = n?.type === "Socket" || hoverRef.current?.type === "Socket";
            hoverRef.current = n;
            if (redraw) requestDraw();
            onHover(n, n ? { x: e.clientX, y: e.clientY } : null);
          } else if (n) {
            onHover(n, { x: e.clientX, y: e.clientY });
          }
        }}
        onMouseUp={(e) => {
          const d = drag.current;
          drag.current = null;
          if (d && !d.moved) {
            const rect = canvasRef.current!.getBoundingClientRect();
            const n = pick(e.clientX - rect.left, e.clientY - rect.top);
            if (n) onClick(n);
          }
        }}
        onMouseLeave={() => {
          drag.current = null;
          if (hoverRef.current?.type === "Socket") requestDraw();
          hoverRef.current = null;
          onHover(null, null);
        }}
      />
    </div>
  );
}
