// Atlas passive tree (endgame): reads the RePoE export (game files) shipped with the app or downloaded from the
// settings, and keeps the user's atlas plans. The atlas is per account, not per build: plans live in localStorage.
import * as api from "./api";
// Options of the nodes where the player picks one bonus (Swamp Mastery, Expanding Territory…): the RePoE export
// only has "Select a bonus…", the options come from poe2db (scripts/atlas-choices.mjs)
import CHOICES from "./data/atlas-choices.json";

export type AtlasKind = "root" | "normal" | "notable" | "keystone";

export interface AtlasNode {
  id: number;
  name: string;
  stats: string[];
  kind: AtlasKind;
  /** Sub-tree: "Atlas" (main tree) or the mechanic (Breach, Delirium…) */
  sub: string;
  x: number;
  y: number;
  /** Group centre and orbit radius (for curved links) */
  gx: number;
  gy: number;
  r: number;
  group: number;
  /** Icon picture (cdn.poe2db.tw, game art) */
  icon?: string;
  /** Node where one bonus is picked among these (switchable in game at any time) */
  choices?: string[];
}

export interface AtlasTree {
  nodes: Map<number, AtlasNode>;
  /** Links: [a, b, curved] */
  edges: [number, number, boolean][];
  adj: Map<number, number[]>;
  /** Sub-trees in display order, with their starting node */
  subs: { id: string; root: number }[];
  bounds: { x0: number; y0: number; x1: number; y1: number };
  updated: string;
}

export const SUB_COLOR: Record<string, string> = {
  Atlas: "#d9c9a3",
  Breach: "#b38cff",
  Delirium: "#c3c9d6",
  Ritual: "#e66a5c",
  Abyss: "#5fc28a",
  Expedition: "#e6a94a",
  Incursion: "#4fb6cc",
};

/** Game art served as webp by cdn.poe2db.tw (same paths as the game files). */
export const artUrl = (path: string) => `https://cdn.poe2db.tw/image/${path.replace(/\.dds$/i, "")}.webp`;

/** Node frames of the atlas screen: [not allocated, allocated, can be allocated]. */
const FRAME = "Art/2DArt/UIImages/InGame/AtlasScreen/";
export const ATLAS_FRAMES: Record<"normal" | "notable" | "keystone", [string, string, string]> = {
  normal: ["PassiveSkillScreenPassiveFrameNormal", "PassiveSkillScreenPassiveFrameActive", "PassiveSkillScreenPassiveFrameCanAllocate"].map((f) => artUrl(FRAME + f)) as [string, string, string],
  notable: ["AtlasPassiveSkillScreenNotableFrameNormal", "AtlasPassiveSkillScreenNotableFrameActive", "AtlasPassiveSkillScreenNotableFrameCanAllocate"].map((f) => artUrl(FRAME + f)) as [string, string, string],
  keystone: ["AtlasPassiveSkillScreenKeystoneFrameNormal", "AtlasPassiveSkillScreenKeystoneFrameActive", "AtlasPassiveSkillScreenKeystoneFrameCanAllocate"].map((f) => artUrl(FRAME + f)) as [string, string, string],
};

// "[ContainsExpedition|Expeditions]" -> "Expeditions", "[Breach]" -> "Breach"
const cleanText = (s: string) => s.replace(/\[([^\]|]*)\|([^\]]*)\]/g, "$2").replace(/\[([^\]]*)\]/g, "$1");

interface RawPassive {
  hash: number;
  name?: string;
  stat_text?: string[];
  is_notable?: boolean;
  is_keystone?: boolean;
  is_atlas_root?: boolean;
  atlas_subtree?: { id?: string; image?: string } | null;
  id?: string;
  icon?: string;
}
interface RawTree {
  groups: { x: number; y: number; passives: { hash: number; radius: number; position_clockwise: number; connections: (number | { id: number })[] }[] }[];
  passives: Record<string, RawPassive>;
  orbit_radii: number[];
  skills_per_orbit: number[];
  roots: number[];
}

export function parseAtlas(json: string, updated: string): AtlasTree {
  const raw = JSON.parse(json) as RawTree;
  const nodes = new Map<number, AtlasNode>();
  const edges: [number, number, boolean][] = [];
  const adj = new Map<number, number[]>();
  const link = (a: number, b: number) => {
    if (!adj.has(a)) adj.set(a, []);
    if (!adj.get(a)!.includes(b)) adj.get(a)!.push(b);
  };
  raw.groups.forEach((g, gi) => {
    for (const p of g.passives) {
      const info = raw.passives[String(p.hash)] ?? ({ hash: p.hash } as RawPassive);
      const r = raw.orbit_radii[p.radius] ?? 0;
      const a = (2 * Math.PI * p.position_clockwise) / (raw.skills_per_orbit[p.radius] || 1);
      const root = !!info.is_atlas_root || raw.roots.includes(p.hash);
      nodes.set(p.hash, {
        id: p.hash,
        name: info.name || (root ? `${info.atlas_subtree?.id ?? "Atlas"} start` : ""),
        stats: (info.stat_text ?? []).map(cleanText),
        kind: root ? "root" : info.is_keystone ? "keystone" : info.is_notable ? "notable" : "normal",
        sub: info.atlas_subtree?.id ?? (info.id?.match(/^Atlas(Ritual|Breach|Delirium|Abyss|Incursion|Expedition)/)?.[1] || "Atlas"),
        x: g.x + Math.sin(a) * r,
        y: g.y - Math.cos(a) * r,
        gx: g.x,
        gy: g.y,
        r,
        group: gi,
        icon: root && info.atlas_subtree?.image ? artUrl(info.atlas_subtree.image) : info.icon ? artUrl(info.icon) : undefined,
        choices: info.id ? (CHOICES as Record<string, { options: string[] }>)[info.id]?.options : undefined,
      });
    }
  });
  const seen = new Set<string>();
  raw.groups.forEach((g) => {
    for (const p of g.passives)
      for (const c of p.connections) {
        const to = typeof c === "number" ? c : c.id;
        if (!nodes.has(to)) continue;
        const key = p.hash < to ? `${p.hash}-${to}` : `${to}-${p.hash}`;
        link(p.hash, to);
        link(to, p.hash);
        if (seen.has(key)) continue;
        seen.add(key);
        const A = nodes.get(p.hash)!, B = nodes.get(to)!;
        edges.push([p.hash, to, A.group === B.group && A.r === B.r && A.r > 0]);
      }
  });
  const order = ["Atlas", "Breach", "Delirium", "Ritual", "Abyss", "Expedition", "Incursion"];
  const rank = (id: string) => (order.includes(id) ? order.indexOf(id) : order.length);
  const subs = raw.roots
    .map((root) => ({ id: nodes.get(root)?.sub ?? "Atlas", root }))
    .sort((a, b) => rank(a.id) - rank(b.id));
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const n of nodes.values()) {
    x0 = Math.min(x0, n.x);
    y0 = Math.min(y0, n.y);
    x1 = Math.max(x1, n.x);
    y1 = Math.max(y1, n.y);
  }
  return { nodes, edges, adj, subs, bounds: { x0, y0, x1, y1 }, updated };
}

let cached: Promise<AtlasTree> | null = null;
/** Atlas tree, loaded once (reloaded after an update from the settings). */
export function loadAtlas(): Promise<AtlasTree> {
  if (!cached) cached = api.atlasData().then((d) => parseAtlas(d.json, d.updated));
  cached.catch(() => (cached = null));
  return cached;
}
if (typeof window !== "undefined") window.addEventListener("studio:atlas-updated", () => (cached = null));

// ---------------------------------------------------------------------------
// Plans

export interface AtlasPlan {
  name: string;
  nodes: number[];
  /** Picked option (index in `choices`) per choice node */
  picks?: Record<number, number>;
}
interface Plans {
  current: number;
  list: AtlasPlan[];
}

const KEY = "atlas:plans";
export function loadPlans(): Plans {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) ?? "") as Plans;
    if (Array.isArray(p.list) && p.list.length) return { current: Math.min(p.current ?? 0, p.list.length - 1), list: p.list };
  } catch {
    /* none yet */
  }
  return { current: 0, list: [{ name: "My atlas", nodes: [] }] };
}
export function savePlans(p: Plans) {
  localStorage.setItem(KEY, JSON.stringify(p));
  window.dispatchEvent(new Event("studio:atlas-plans"));
}

/** Allocated set including the starting nodes (always active). */
export function activeSet(tree: AtlasTree, nodes: number[]) {
  const s = new Set(nodes.filter((n) => tree.nodes.has(n)));
  for (const r of tree.subs) s.add(r.root);
  return s;
}

/** Shortest path from the allocated nodes to `target` (nodes to add, target included), or null. */
export function pathTo(tree: AtlasTree, alloc: Set<number>, target: number): number[] | null {
  if (alloc.has(target)) return [];
  const prev = new Map<number, number>();
  const queue = [target];
  prev.set(target, target);
  while (queue.length) {
    const cur = queue.shift()!;
    for (const nb of tree.adj.get(cur) ?? []) {
      if (prev.has(nb)) continue;
      prev.set(nb, cur);
      if (alloc.has(nb)) {
        // Walk back from the allocated neighbour to the target
        const path: number[] = [];
        let n = cur;
        for (;;) {
          path.push(n);
          if (n === target) break;
          n = prev.get(n)!;
        }
        return path;
      }
      // Starting nodes of other sub-trees are not crossed
      if (tree.nodes.get(nb)?.kind !== "root") queue.push(nb);
    }
  }
  return null;
}

/** Removes `id` and every node that is no longer linked to a starting node. */
export function removeNode(tree: AtlasTree, nodes: number[], id: number): number[] {
  const left = new Set(nodes.filter((n) => n !== id));
  const reach = new Set<number>();
  const queue = tree.subs.map((s) => s.root);
  queue.forEach((r) => reach.add(r));
  while (queue.length) {
    const cur = queue.shift()!;
    for (const nb of tree.adj.get(cur) ?? []) if (left.has(nb) && !reach.has(nb)) reach.add(nb), queue.push(nb);
  }
  return [...left].filter((n) => reach.has(n));
}

/** Points spent per sub-tree. */
export function pointsBySub(tree: AtlasTree, nodes: number[]) {
  const out = new Map<string, number>();
  for (const s of tree.subs) out.set(s.id, 0);
  for (const id of nodes) {
    const n = tree.nodes.get(id);
    if (n && n.kind !== "root") out.set(n.sub, (out.get(n.sub) ?? 0) + 1);
  }
  return out;
}

/** Stats of the allocated nodes added up, per sub-tree: lines that only differ by their numbers are summed
 * ("6% increased Quantity of Waystones" twice -> 12%). A choice node counts its picked bonus. */
export function statsBySub(tree: AtlasTree, nodes: number[], picks: Record<number, number> = {}) {
  const out = new Map<string, { text: string; count: number }[]>();
  const sums = new Map<string, Map<string, { nums: number[]; count: number; text: string }>>();
  const NUM = /-?\d+(?:\.\d+)?/g;
  for (const id of nodes) {
    const n = tree.nodes.get(id);
    if (!n || n.kind === "root") continue;
    const lines = n.choices ? (picks[id] !== undefined ? [n.choices[picks[id]]] : []) : n.stats;
    let sub = sums.get(n.sub);
    if (!sub) sums.set(n.sub, (sub = new Map()));
    // A stat may span several lines (wrapped text, a list of choices): it stays whole
    for (const raw of lines) {
      const line = raw.replace(/\r/g, "").trim();
      if (!line) continue;
      const key = line.replace(NUM, "#");
      const nums = (line.match(NUM) ?? []).map(Number);
      const cur = sub.get(key);
      if (!cur) sub.set(key, { nums, count: 1, text: line });
      else {
        cur.count++;
        cur.nums = cur.nums.map((v, i) => v + (nums[i] ?? 0));
      }
    }
  }
  for (const s of tree.subs) {
    const sub = sums.get(s.id);
    if (!sub?.size) continue;
    const list = [...sub.entries()].map(([key, v]) => {
      let i = 0;
      // Numbers that are not amounts (e.g. "1 additional ...") are summed too: a node set twice gives twice as many
      const text = v.count > 1 ? key.replace(/#/g, () => String(Math.round((v.nums[i++] ?? 0) * 100) / 100)) : v.text;
      return { text, count: v.count };
    });
    list.sort((a, b) => b.count - a.count || a.text.localeCompare(b.text));
    out.set(s.id, list);
  }
  return out;
}

/** Share code: base64 of the node list. */
export const planCode = (p: AtlasPlan) => btoa(JSON.stringify({ v: 1, name: p.name, n: p.nodes, c: p.picks ?? {} }));
export function readPlanCode(code: string): AtlasPlan | null {
  try {
    const o = JSON.parse(atob(code.trim()));
    if (Array.isArray(o.n) && o.n.every((x: unknown) => typeof x === "number")) {
      const picks: Record<number, number> = {};
      for (const [k, v] of Object.entries(o.c ?? {})) if (typeof v === "number") picks[Number(k)] = v;
      return { name: String(o.name || "Imported atlas"), nodes: o.n, picks };
    }
  } catch {
    /* not a code */
  }
  return null;
}
