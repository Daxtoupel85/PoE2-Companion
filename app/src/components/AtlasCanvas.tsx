// Atlas passive tree drawn on a canvas: wheel to zoom, drag to pan, click to allocate or remove.
// Nodes show the game's icons and frames (cdn.poe2db.tw); until a picture has loaded, a shape in the sub-tree
// colour stands in for it.
import { useEffect, useRef } from "react";
import { ATLAS_FRAMES, SUB_COLOR, type AtlasNode, type AtlasTree } from "../atlas";

// Pictures shared by every canvas; each one redraws the canvases when it arrives.
const pictures = new Map<string, HTMLImageElement | null>();
const redraws = new Set<() => void>();
function picture(url: string | undefined): HTMLImageElement | null {
  if (!url) return null;
  const hit = pictures.get(url);
  if (hit !== undefined) return hit && hit.complete && hit.naturalWidth ? hit : null;
  const img = new Image();
  img.decoding = "async";
  img.onload = () => redraws.forEach((f) => f());
  img.onerror = () => pictures.set(url, null);
  img.src = url;
  pictures.set(url, img);
  return null;
}

// Frame size compared to the node radius (frames have a border around the icon)
const FRAME_SCALE: Record<AtlasNode["kind"], number> = { root: 2.4, keystone: 3.1, notable: 2.7, normal: 2.6 };

export interface AtlasView {
  alloc: Set<number>;
  /** Nodes matching the search */
  highlight?: Set<number>;
  /** Path previewed under the pointer */
  preview?: Set<number>;
}

const RADIUS: Record<AtlasNode["kind"], number> = { root: 30, keystone: 34, notable: 24, normal: 13 };

export function AtlasCanvas({
  tree,
  view,
  onHover,
  onClick,
  fitKey,
  focus,
}: {
  tree: AtlasTree;
  view: AtlasView;
  onHover: (node: AtlasNode | null, x: number, y: number) => void;
  onClick: (node: AtlasNode) => void;
  fitKey?: number;
  /** Sub-tree to frame (its starting node), or null for the whole atlas */
  focus?: number | null;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cam = useRef({ x: 0, y: 0, s: 0.05 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const frame = useRef(0);
  const hoverRef = useRef<AtlasNode | null>(null);
  // Latest callbacks (the listeners below are bound once per tree, so a drag survives re-renders)
  const cb = useRef({ onHover, onClick });
  cb.current = { onHover, onClick };

  const draw = () => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const c = canvasRef.current;
      if (!c) return;
      const ctx = c.getContext("2d")!;
      const dpr = window.devicePixelRatio || 1;
      const w = c.clientWidth, h = c.clientHeight;
      if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
        c.width = Math.round(w * dpr);
        c.height = Math.round(h * dpr);
      }
      const { x, y, s } = cam.current;
      const v = viewRef.current;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.setTransform(dpr * s, 0, 0, dpr * s, dpr * (w / 2 - x * s), dpr * (h / 2 - y * s));

      // Links
      ctx.lineCap = "round";
      for (const [a, b, curved] of tree.edges) {
        const A = tree.nodes.get(a)!, B = tree.nodes.get(b)!;
        const on = v.alloc.has(a) && v.alloc.has(b);
        const pv = !on && v.preview && (v.preview.has(a) || v.alloc.has(a)) && (v.preview.has(b) || v.alloc.has(b));
        ctx.strokeStyle = on ? SUB_COLOR[A.sub] ?? "#d9c9a3" : pv ? "rgba(255,255,255,0.55)" : "rgba(255,255,255,0.13)";
        ctx.lineWidth = on ? 9 : 6;
        ctx.beginPath();
        if (curved) {
          const a0 = Math.atan2(A.y - A.gy, A.x - A.gx), a1 = Math.atan2(B.y - B.gy, B.x - B.gx);
          let d = a1 - a0;
          while (d > Math.PI) d -= 2 * Math.PI;
          while (d < -Math.PI) d += 2 * Math.PI;
          ctx.arc(A.gx, A.gy, A.r, a0, a0 + d, d < 0);
        } else {
          ctx.moveTo(A.x, A.y);
          ctx.lineTo(B.x, B.y);
        }
        ctx.stroke();
      }

      // Nodes: icon in a circle, then the frame (allocated / can be allocated / not allocated)
      const canAlloc = (id: number) => !v.alloc.has(id) && (tree.adj.get(id) ?? []).some((b) => v.alloc.has(b));
      for (const n of tree.nodes.values()) {
        const r = RADIUS[n.kind];
        const on = v.alloc.has(n.id);
        const pv = !!v.preview?.has(n.id);
        const icon = picture(n.icon);
        const frameUrl = n.kind === "root" ? undefined : ATLAS_FRAMES[n.kind][on ? 1 : pv || canAlloc(n.id) ? 2 : 0];
        const frameImg = picture(frameUrl);
        if (!icon || (frameUrl && !frameImg)) continue; // drawn as a shape below
        if (n.kind === "root") {
          const d = r * FRAME_SCALE.root;
          ctx.drawImage(icon, n.x - d / 2, n.y - d / 2, d, d);
        } else {
          ctx.save();
          ctx.beginPath();
          ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
          ctx.clip();
          ctx.globalAlpha = on ? 1 : pv ? 0.85 : 0.5;
          ctx.drawImage(icon, n.x - r, n.y - r, r * 2, r * 2);
          ctx.restore();
          const d = r * FRAME_SCALE[n.kind];
          ctx.drawImage(frameImg!, n.x - d / 2, n.y - d / 2, d, d);
        }
        if (v.highlight?.has(n.id)) {
          ctx.beginPath();
          ctx.arc(n.x, n.y, r + 14, 0, Math.PI * 2);
          ctx.strokeStyle = "#ffd76a";
          ctx.lineWidth = 6;
          ctx.stroke();
        }
      }
      // Shapes for nodes whose pictures are not there (yet)
      for (const n of tree.nodes.values()) {
        const fu = n.kind === "root" ? undefined : ATLAS_FRAMES[n.kind][0];
        if (picture(n.icon) && (!fu || picture(fu))) continue;
        const r = RADIUS[n.kind];
        const col = SUB_COLOR[n.sub] ?? "#d9c9a3";
        const on = v.alloc.has(n.id);
        const pv = v.preview?.has(n.id);
        ctx.beginPath();
        if (n.kind === "keystone") {
          // Keystones: diamond
          ctx.moveTo(n.x, n.y - r);
          ctx.lineTo(n.x + r, n.y);
          ctx.lineTo(n.x, n.y + r);
          ctx.lineTo(n.x - r, n.y);
          ctx.closePath();
        } else ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
        ctx.fillStyle = on ? col : n.kind === "root" ? "#2a2a2e" : "#17171a";
        ctx.fill();
        ctx.lineWidth = n.kind === "normal" ? 3.5 : 5;
        ctx.strokeStyle = on ? "#fff7e0" : pv ? "#ffffff" : col;
        ctx.globalAlpha = on || pv ? 1 : 0.75;
        ctx.stroke();
        ctx.globalAlpha = 1;
        if (v.highlight?.has(n.id)) {
          ctx.beginPath();
          ctx.arc(n.x, n.y, r + 14, 0, Math.PI * 2);
          ctx.strokeStyle = "#ffd76a";
          ctx.lineWidth = 6;
          ctx.stroke();
        }
      }

      // Sub-tree names next to their starting node (screen-size text)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.font = "600 13px Inter Variable, Inter, sans-serif";
      ctx.textAlign = "center";
      for (const sub of tree.subs) {
        const n = tree.nodes.get(sub.root);
        if (!n) continue;
        const sx = (n.x - x) * s + w / 2, sy = (n.y - y) * s + h / 2;
        ctx.fillStyle = SUB_COLOR[sub.id] ?? "#ddd";
        ctx.fillText(sub.id === "Atlas" ? "Atlas" : sub.id, sx, sy + RADIUS.root * s + 18);
      }
    });
  };

  // Fit the whole atlas, or one sub-tree
  const fit = () => {
    const c = canvasRef.current;
    if (!c) return;
    let { x0, y0, x1, y1 } = tree.bounds;
    if (focus) {
      const sub = tree.nodes.get(focus)?.sub;
      x0 = y0 = Infinity;
      x1 = y1 = -Infinity;
      for (const n of tree.nodes.values())
        if (n.sub === sub) {
          x0 = Math.min(x0, n.x);
          y0 = Math.min(y0, n.y);
          x1 = Math.max(x1, n.x);
          y1 = Math.max(y1, n.y);
        }
    }
    const pad = 200;
    const s = Math.min(c.clientWidth / (x1 - x0 + pad * 2), c.clientHeight / (y1 - y0 + pad * 2));
    cam.current = { x: (x0 + x1) / 2, y: (y0 + y1) / 2, s };
    moved.current = false;
    draw();
  };
  // Until the user pans or zooms, the view follows the canvas size (the toolbar can wrap after the first frame).
  const moved = useRef(false);
  const fitRef = useRef(fit);
  fitRef.current = fit;

  useEffect(fit, [tree, fitKey, focus]);
  useEffect(draw, [view]);
  const drawRef = useRef(draw);
  drawRef.current = draw;
  useEffect(() => {
    const f = () => drawRef.current();
    redraws.add(f);
    return () => void redraws.delete(f);
  }, []);

  useEffect(() => {
    const c = canvasRef.current!;
    const ro = new ResizeObserver(() => (moved.current ? draw() : fitRef.current()));
    ro.observe(c);
    const toWorld = (cx: number, cy: number) => {
      const rect = c.getBoundingClientRect();
      const { x, y, s } = cam.current;
      return { wx: (cx - rect.left - rect.width / 2) / s + x, wy: (cy - rect.top - rect.height / 2) / s + y };
    };
    const hit = (cx: number, cy: number) => {
      const { wx, wy } = toWorld(cx, cy);
      let best: AtlasNode | null = null, bestD = Infinity;
      for (const n of tree.nodes.values()) {
        const d = Math.hypot(n.x - wx, n.y - wy);
        const reach = RADIUS[n.kind] + 6 / cam.current.s;
        if (d < reach && d < bestD) (best = n), (bestD = d);
      }
      return best;
    };
    let drag: { x: number; y: number; cx: number; cy: number; moved: boolean } | null = null;
    const down = (e: PointerEvent) => {
      if (e.button !== 0) return;
      c.setPointerCapture(e.pointerId);
      drag = { x: e.clientX, y: e.clientY, cx: cam.current.x, cy: cam.current.y, moved: false };
    };
    const move = (e: PointerEvent) => {
      if (drag) {
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
        if (drag.moved) {
          moved.current = true;
          cam.current.x = drag.cx - dx / cam.current.s;
          cam.current.y = drag.cy - dy / cam.current.s;
          draw();
          return;
        }
      }
      const n = hit(e.clientX, e.clientY);
      if (n !== hoverRef.current) hoverRef.current = n;
      c.style.cursor = n && n.kind !== "root" ? "pointer" : "grab";
      cb.current.onHover(n, e.clientX, e.clientY);
    };
    const up = (e: PointerEvent) => {
      if (drag && !drag.moved) {
        const n = hit(e.clientX, e.clientY);
        if (n && n.kind !== "root") cb.current.onClick(n);
      }
      drag = null;
    };
    const leave = () => {
      hoverRef.current = null;
      cb.current.onHover(null, 0, 0);
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      moved.current = true;
      const before = toWorld(e.clientX, e.clientY);
      const k = Math.exp(-e.deltaY * 0.0015);
      cam.current.s = Math.min(1.2, Math.max(0.02, cam.current.s * k));
      const after = toWorld(e.clientX, e.clientY);
      cam.current.x += before.wx - after.wx;
      cam.current.y += before.wy - after.wy;
      draw();
    };
    c.addEventListener("pointerdown", down);
    c.addEventListener("pointermove", move);
    c.addEventListener("pointerup", up);
    c.addEventListener("pointerleave", leave);
    c.addEventListener("wheel", wheel, { passive: false });
    return () => {
      ro.disconnect();
      c.removeEventListener("pointerdown", down);
      c.removeEventListener("pointermove", move);
      c.removeEventListener("pointerup", up);
      c.removeEventListener("pointerleave", leave);
      c.removeEventListener("wheel", wheel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tree]);

  return <canvas ref={canvasRef} className="atlas-canvas" />;
}
