// Small map of the passive tree that shows where a jewel socket sits: the build's path in gold, the other jewel
// sockets as rings, the socket asked for circled. Used in the jewel tooltips and the jewel replace window.
import { useEffect, useRef, useState } from "react";
import * as api from "../api";
import { useStore } from "../store";
import { loadTreeData } from "../pages/TreePage";
import type { TreeData } from "./TreeCanvas";

// Build state shared by every map on screen, read again when the build changes
let stateCache: { version: number; p: Promise<api.TreeState> } | null = null;
function treeStateFor(version: number) {
  if (!stateCache || stateCache.version !== version) {
    const p = api.treeState();
    stateCache = { version, p };
    p.catch(() => (stateCache = null));
  }
  return stateCache.p;
}

/** Main tree only (no ascendancy): its bounds, for the fit. */
function mainNodes(data: TreeData) {
  return data.nodes.filter((n) => !n.asc && n.type !== "AscendClassStart");
}

export function TreeMiniMap({ node, size = 240, label = true }: { node: number; size?: number; label?: boolean }) {
  const { version } = useStore();
  const ref = useRef<HTMLCanvasElement>(null);
  const [data, setData] = useState<TreeData | null>(null);
  const [state, setState] = useState<api.TreeState | null>(null);
  useEffect(() => {
    let live = true;
    treeStateFor(version).then((s) => {
      if (!live) return;
      setState(s);
      loadTreeData(s.version).then((d) => live && setData(d), () => {});
    }, () => {});
    return () => {
      live = false;
    };
  }, [version]);

  useEffect(() => {
    const cv = ref.current;
    if (!cv || !data || !state) return;
    const dpr = window.devicePixelRatio || 1;
    cv.width = size * dpr;
    cv.height = size * dpr;
    const g = cv.getContext("2d");
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, size, size);
    const nodes = mainNodes(data);
    const byId = new Map(data.nodes.map((n) => [n.id, n]));
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const n of nodes) {
      if (n.x < x0) x0 = n.x;
      if (n.x > x1) x1 = n.x;
      if (n.y < y0) y0 = n.y;
      if (n.y > y1) y1 = n.y;
    }
    const pad = 8;
    const k = (size - pad * 2) / Math.max(x1 - x0, y1 - y0, 1);
    const ox = pad + (size - pad * 2 - (x1 - x0) * k) / 2;
    const oy = pad + (size - pad * 2 - (y1 - y0) * k) / 2;
    const px = (x: number) => ox + (x - x0) * k;
    const py = (y: number) => oy + (y - y0) * k;
    const alloc = new Set(state.alloc);
    const main = (id: number) => {
      const n = byId.get(id);
      return n && !n.asc && n.type !== "AscendClassStart" ? n : null;
    };

    // Every link, faint; the build's path in gold (orbit links follow their arc)
    const link = (e: (typeof data.edges)[number], a: { x: number; y: number }, b: { x: number; y: number }) => {
      if (e.arc) {
        g.moveTo(px(e.arc.cx + e.arc.r * Math.cos(e.arc.a1)), py(e.arc.cy + e.arc.r * Math.sin(e.arc.a1)));
        g.arc(px(e.arc.cx), py(e.arc.cy), e.arc.r * k, e.arc.a1, e.arc.a2);
      } else {
        g.moveTo(px(a.x), py(a.y));
        g.lineTo(px(b.x), py(b.y));
      }
    };
    g.lineCap = "round";
    g.lineWidth = 0.7;
    g.strokeStyle = "rgba(255,255,255,0.13)";
    g.beginPath();
    const taken: (typeof data.edges)[number][] = [];
    for (const e of data.edges) {
      const a = main(e.a), b = main(e.b);
      if (!a || !b) continue;
      if (alloc.has(a.id) && alloc.has(b.id)) taken.push(e);
      else link(e, a, b);
    }
    g.stroke();
    // Nodes: faint dots, notables and keystones a bit bigger
    g.fillStyle = "rgba(255,255,255,0.22)";
    g.beginPath();
    for (const n of nodes) {
      if (n.type === "Socket" || alloc.has(n.id)) continue;
      const r = n.type === "Keystone" ? 1.6 : n.type === "Notable" ? 1.1 : 0.6;
      g.moveTo(px(n.x) + r, py(n.y));
      g.arc(px(n.x), py(n.y), r, 0, Math.PI * 2);
    }
    g.fill();
    g.strokeStyle = "rgba(226,183,92,0.95)";
    g.lineWidth = 1.4;
    g.beginPath();
    for (const e of taken) link(e, byId.get(e.a)!, byId.get(e.b)!);
    g.stroke();
    g.fillStyle = "rgba(240,200,110,1)";
    g.beginPath();
    for (const n of nodes) {
      if (!alloc.has(n.id) || n.type === "Socket") continue;
      const r = n.type === "Keystone" ? 2 : n.type === "Notable" ? 1.5 : 0.9;
      g.moveTo(px(n.x) + r, py(n.y));
      g.arc(px(n.x), py(n.y), r, 0, Math.PI * 2);
    }
    g.fill();

    // Jewel sockets: rings (filled when a jewel sits in it)
    const socketed = new Set(state.jewels.map((j) => j.node));
    for (const n of nodes) {
      if (n.type !== "Socket") continue;
      g.beginPath();
      g.arc(px(n.x), py(n.y), 2.4, 0, Math.PI * 2);
      if (socketed.has(n.id)) {
        g.fillStyle = "rgba(140,170,255,0.85)";
        g.fill();
      } else {
        g.strokeStyle = "rgba(255,255,255,0.35)";
        g.lineWidth = 0.8;
        g.stroke();
      }
    }

    // The socket asked for: circled, with guide lines to the edges
    const t = byId.get(node);
    if (t) {
      const x = px(t.x), y = py(t.y);
      g.strokeStyle = "rgba(255,214,120,0.28)";
      g.lineWidth = 1;
      g.setLineDash([2, 3]);
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(x - 9, y);
      g.moveTo(x + 9, y);
      g.lineTo(size, y);
      g.moveTo(x, 0);
      g.lineTo(x, y - 9);
      g.moveTo(x, y + 9);
      g.lineTo(x, size);
      g.stroke();
      g.setLineDash([]);
      g.beginPath();
      g.arc(x, y, 9, 0, Math.PI * 2);
      g.fillStyle = "rgba(255,200,90,0.16)";
      g.fill();
      g.strokeStyle = "#ffd679";
      g.lineWidth = 1.8;
      g.stroke();
      g.beginPath();
      g.arc(x, y, 3.4, 0, Math.PI * 2);
      g.fillStyle = "#ffd679";
      g.fill();
    }
  }, [data, state, node, size]);

  const name = data?.nodes.find((n) => n.id === node)?.name;
  return (
    <figure className="tree-minimap" style={{ width: size }}>
      <canvas ref={ref} style={{ width: size, height: size }} aria-label={`Where this socket is on the passive tree${name ? `: ${name}` : ""}`} role="img" />
      {label && <figcaption className="muted small">{!data ? "Loading the tree…" : name && name !== "Jewel Socket" ? `On the tree: ${name}` : "Where it sits on your tree"}</figcaption>}
    </figure>
  );
}

/** Node id of a tree jewel socket slot ("Jewel 26725"), else null. */
export function socketNode(slot?: string | null) {
  const m = slot && /^Jewel (\d+)$/.exec(slot);
  return m ? Number(m[1]) : null;
}
