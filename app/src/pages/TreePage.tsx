// Tree page: interactive passive tree. Hover = stat gain/loss computed by the engine,
// click = allocate / remove, class, ascendancy and level selection.
import { TipLines } from "../components/hovertip";
import { useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "../store";
import { SetPicker } from "../components/LoadoutPicker";
import * as api from "../api";
import { TreeCanvas, hiddenAscendancies, type TreeData, type TreeNode } from "../components/TreeCanvas";
import { jewelMap } from "../components/sprites";
import { Modal, confirmAction } from "../components/ui";
import { FOCUS_EVENT, takeFocus } from "../nav";

const ATTRS = [
  { idx: 1, label: "Strength", color: "#e0705a" },
  { idx: 2, label: "Dexterity", color: "#6fcf7f" },
  { idx: 3, label: "Intelligence", color: "#6f9cf0" },
];
const ATTR_COLOR: Record<string, string> = { Strength: ATTRS[0].color, Dexterity: ATTRS[1].color, Intelligence: ATTRS[2].color };

const TYPE_LABEL: Record<string, string> = {
  Normal: "Passive",
  Notable: "Notable",
  Keystone: "Keystone",
  Socket: "Jewel socket",
  ClassStart: "Class start",
  AscendClassStart: "Ascendancy start",
};

let treeDataCache: TreeData | null = null;
let treeDataLoading: Promise<TreeData> | null = null;

/** Static tree data, loaded once and shared (Tree, Dashboard, Optimizer): calls made while it loads share the same request. */
export function loadTreeData(version?: string): Promise<TreeData> {
  if (treeDataCache && (!version || treeDataCache.version === version)) return Promise.resolve(treeDataCache);
  if (!treeDataLoading)
    treeDataLoading = api.studio<TreeData>("treeData").then(
      (d) => {
        treeDataLoading = null;
        return (treeDataCache = d);
      },
      (e) => {
        treeDataLoading = null;
        throw e;
      },
    );
  return treeDataLoading;
}

export function TreePage() {
  const store = useStore();
  const [data, setData] = useState(treeDataCache);
  const [state, setState] = useState<api.TreeState | null>(null);
  const [hover, setHover] = useState<{ node: TreeNode; x: number; y: number } | null>(null);
  const [info, setInfo] = useState<api.NodeInfo | null>(null);
  const [search, setSearch] = useState("");
  const [fitKey, setFitKey] = useState(0);
  const [attrPick, setAttrPick] = useState<{ node: TreeNode; x: number; y: number; alloc: boolean } | null>(null);
  const [confirmClass, setConfirmClass] = useState<{ classId: number; ascId?: number } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Allocation mode: 0 = normal, 1 / 2 / 3 = weapon set 1 / 2 / 3 points (like Alt+wheel in PoB)
  const [mode, setMode] = useState<0 | 1 | 2 | 3>(0);
  const [focus, setFocus] = useState(() => takeFocus("tree"));
  useEffect(() => {
    const on = () => {
      const f = takeFocus("tree");
      if (f) setFocus(f);
    };
    window.addEventListener(FOCUS_EVENT, on);
    return () => window.removeEventListener(FOCUS_EVENT, on);
  }, []);
  const infoCache = useRef(new Map<number, api.NodeInfo>());
  const hoverTimer = useRef<number>(0);

  // Static data (once)
  useEffect(() => {
    if (!state) return;
    loadTreeData(state.version).then(setData, (e) => setLoadError(String(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state?.version]);

  // Build state (on every change)
  const hoverRef = useRef<TreeNode | null>(null);
  hoverRef.current = hover?.node ?? null;
  useEffect(() => {
    infoCache.current.clear();
    setInfo(null);
    api.treeState().then(setState, () => {});
    // The build changed: recompute the tooltip of the hovered node
    const n = hoverRef.current;
    if (n && n.type !== "ClassStart" && n.type !== "AscendClassStart") {
      api.nodeInfo(n.id).then((i) => {
        infoCache.current.set(n.id, i);
        if (hoverRef.current?.id === n.id) setInfo(i);
      }, () => {});
    }
  }, [store.version]);

  // A click shows its result at once (the path it allocates, the nodes it removes) while the engine works
  const [pending, setPending] = useState<{ add: number[]; remove: number[] } | null>(null);
  useEffect(() => setPending(null), [state]);
  const alloc = useMemo(() => {
    const set = new Set(state?.alloc ?? []);
    for (const id of pending?.add ?? []) set.add(id);
    for (const id of pending?.remove ?? []) set.delete(id);
    return set;
  }, [state, pending]);
  const names = useMemo(() => new Map((state?.overrides ?? []).map((o) => [o.id, o])), [state]);
  const nodeColor = useMemo(() => {
    const m = new Map<number, string>();
    for (const o of state?.overrides ?? []) if (ATTR_COLOR[o.name]) m.set(o.id, ATTR_COLOR[o.name]);
    return m;
  }, [state]);

  const highlight = useMemo(() => {
    const set = new Set<number>();
    const q = search.trim().toLowerCase();
    if (!data || q.length < 2) return set;
    const words = q.split(/\s+/);
    const hidden = hiddenAscendancies(data.classes, state?.ascInternal ?? null);
    for (const n of data.nodes) {
      if (n.type === "ClassStart") continue;
      if (n.asc && hidden.has(n.asc)) continue;
      const hay = (n.name + " " + n.stats.join(" ")).toLowerCase();
      if (words.every((w) => hay.includes(w))) set.add(n.id);
    }
    return set;
  }, [data, search, state?.ascInternal]);

  const view = useMemo(
    () => ({
      alloc,
      highlight,
      preview: new Set(info && !info.alloc ? info.path : []),
      removePreview: new Set(info && info.alloc ? info.removes : []),
      classId: state?.classId ?? 0,
      ascendancy: state?.ascInternal ?? null,
      nodeColor,
      ws1: new Set(state?.ws1 ?? []),
      ws2: new Set(state?.ws2 ?? []),
      ws3: new Set(state?.ws3 ?? []),
      jewels: jewelMap(state?.jewels),
      granted: new Set(state?.granted ?? []),
      rings: state?.rings,
      leapRings: state?.leapRings,
      radii: state?.radii,
      mode,
      focus: new Set(focus ? [focus.id] : []),
    }),
    [alloc, highlight, info, state, nodeColor, mode, focus],
  );

  function onHover(node: TreeNode | null, pos: { x: number; y: number } | null) {
    // Still over the same node: only the tooltip moves (its request, if any, keeps going)
    if (node && pos && hoverRef.current?.id === node.id) {
      setHover({ node, x: pos.x, y: pos.y });
      return;
    }
    window.clearTimeout(hoverTimer.current);
    if (!node || !pos) {
      setHover(null);
      setInfo(null);
      return;
    }
    setHover({ node, x: pos.x, y: pos.y });
    if (info?.id === node.id) return;
    const cached = infoCache.current.get(node.id);
    if (cached) {
      setInfo(cached);
      return;
    }
    setInfo(null);
    if (node.type === "ClassStart" || node.type === "AscendClassStart") return;
    hoverTimer.current = window.setTimeout(() => {
      api.nodeInfo(node.id).then((i) => {
        infoCache.current.set(node.id, i);
        setInfo((cur) => (cur === null || cur.id !== node.id ? i : cur));
      }, () => {});
    }, 60);
  }

  // Ascendancy (and its class) of a node that belongs to an ascendancy other than the build's.
  function otherAscendancy(node: TreeNode) {
    if (!data || !state || !node.asc || node.asc === state.ascInternal) return null;
    for (const c of data.classes) {
      const a = c.ascendancies.find((x) => x.internalId === node.asc);
      if (a) return { cls: c, asc: a };
    }
    return null;
  }

  async function onClick(node: TreeNode) {
    if (node.type === "ClassStart") {
      const c = data?.classes.find((k) => k.startNode === node.id);
      if (c && c.id !== state?.classId) await pickClass(c.id);
      return;
    }
    const other = otherAscendancy(node);
    if (other) {
      await pickClass(other.cls.id, other.asc.id);
      return;
    }
    if (node.type === "AscendClassStart") return;
    const isAlloc = alloc.has(node.id);
    if (state?.granted.includes(node.id)) return; // granted by an item (Voices' Sinister sockets): not removable
    if (!isAlloc && mode > 0 && (node.type === "Keystone" || node.type === "Socket" || node.asc)) {
      store.setError(`This type of node cannot be allocated with weapon set ${mode} points.`);
      return;
    }
    if (node.attr && hover) {
      setAttrPick({ node, x: hover.x, y: hover.y, alloc: isAlloc });
      return;
    }
    const known = info?.id === node.id ? info : infoCache.current.get(node.id);
    setPending(isAlloc ? { add: [], remove: known?.removes?.length ? known.removes : [node.id] } : { add: known?.path?.length ? known.path : [node.id], remove: [] });
    setInfo(null);
    const ok = isAlloc ? await store.mutate("Removing node…", () => api.deallocNode(node.id)) : await store.mutate("Allocating…", () => api.allocNode(node.id, undefined, mode));
    if (!ok) setPending(null);
  }

  async function pickClass(classId: number, ascId?: number) {
    const r = await store.mutate(ascId ? "Changing ascendancy…" : "Changing class…", () => api.setClass(classId, ascId));
    if (r && r.needsReset) setConfirmClass({ classId, ascId });
  }

  function switchLabel(node: TreeNode): string | undefined {
    if (node.type === "ClassStart") {
      const c = data?.classes.find((k) => k.startNode === node.id);
      return c && c.id !== state?.classId ? `Click: play ${c.name}` : undefined;
    }
    const o = otherAscendancy(node);
    if (!o) return undefined;
    return o.cls.id === state?.classId ? `Click: choose the ${o.asc.name} ascendancy` : `Click: switch to ${o.cls.name} — ${o.asc.name}`;
  }

  // Attribute nodes: while hovering, 1 / 2 / 3 (or S / D / I) allocates with that attribute or changes it
  const hoverNode = hover?.node;
  useEffect(() => {
    if (!hoverNode?.attr) return;
    const f = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey || (e.target as HTMLElement)?.closest?.("input, textarea, select")) return;
      const idx = ({ "1": 1, "2": 2, "3": 3, s: 1, d: 2, i: 3 } as Record<string, number>)[e.key.toLowerCase()];
      if (!idx) return;
      e.preventDefault();
      if (alloc.has(hoverNode.id)) void store.mutate("Changing attribute…", () => api.setAttribute(hoverNode.id, idx));
      else void store.mutate("Allocating…", () => api.allocNode(hoverNode.id, idx, mode));
    };
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, [hoverNode, alloc, mode, store]);

  if (loadError) return <div className="page-inner neg">Could not load the tree: {loadError}</div>;
  if (!data || !state) return <div className="page-inner muted">Loading the tree…</div>;
  const cls = data.classes.find((c) => c.id === state.classId);
  const p = state.points;

  return (
    <div className="tree-page">
      <div className="tree-toolbar">
        <SetPicker kind="tree" label="Tree" />
        <label className="field">
          <span>Class</span>
          <select value={state.classId} onChange={(e) => pickClass(Number(e.target.value))}>
            {data.classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Ascendancy</span>
          <select
            value={state.ascId}
            onChange={(e) => {
              // read now: React puts the controlled value back before the change runs (after the undo snapshot)
              const ascId = Number(e.target.value);
              void store.mutate("Changing ascendancy…", () => api.setClass(state.classId, ascId));
            }}
          >
            <option value={0}>None</option>
            {cls?.ascendancies.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        <LevelField />
        <div className="field grow">
          <span>Search</span>
          <div className="search-box">
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="e.g. critical, mana, Elemental Equilibrium" />
            {search.trim().length >= 2 && <span className="pill">{highlight.size} result(s)</span>}
          </div>
        </div>
        <div className="tree-points">
          <div>
            <strong className={p.used > p.max ? "neg" : ""}>{p.used}</strong>
            <span className="muted"> / {p.max} passives</span>
          </div>
          <div>
            <strong className={p.ascUsed > p.ascMax ? "neg" : ""}>{p.ascUsed}</strong>
            <span className="muted"> / {p.ascMax} ascendancy</span>
          </div>
        </div>
        <div className="ws-mode" role="radiogroup" aria-label="Allocate points to">
          <button role="radio" aria-checked={mode === 0} className={mode === 0 ? "on" : ""} onClick={() => setMode(0)} title="Normal allocation">
            Tree
          </button>
          <button role="radio" aria-checked={mode === 1} className={`ws1 ${mode === 1 ? "on" : ""}`} onClick={() => setMode(1)} title="Allocate with weapon set 1 points">
            Set I <b>{p.ws1}</b>
            <span>/{p.wsMax}</span>
          </button>
          <button role="radio" aria-checked={mode === 2} className={`ws2 ${mode === 2 ? "on" : ""}`} onClick={() => setMode(2)} title="Allocate with weapon set 2 points">
            Set II <b>{p.ws2}</b>
            <span>/{p.wsMax}</span>
          </button>
          {((p.weaponSets ?? 2) === 3 || (p.ws3 ?? 0) > 0) && (
            <button role="radio" aria-checked={mode === 3} className={`ws3 ${mode === 3 ? "on" : ""}`} onClick={() => setMode(3)} title="Allocate with weapon set 3 points (Gain an additional Weapon Set)">
              Set III <b>{p.ws3 ?? 0}</b>
              <span>/{p.wsMax}</span>
            </button>
          )}
        </div>
        <button
          className="btn ghost small danger-text"
          title="Remove every allocated passive of this tree"
          onClick={async () => {
            if (await confirmAction("Clear the passive tree?", { body: "Every allocated passive of this tree set is removed. Reopen the saved build to get it back.", confirm: "Clear tree" }))
              void store.mutate("Clearing the tree…", api.resetTree);
          }}
        >
          Clear tree
        </button>
      </div>

      {state && state.latestVersion && state.version !== state.latestVersion && (
        <div className="banner warn tree-old">
          <span>
            This build uses the passive tree of patch {state.version.replace("_", ".")}: calculations follow that old tree. Convert it
            to the current tree ({state.latestVersion.replace("_", ".")}) to plan for today's game: passives that no longer exist are
            dropped from the copy, and the old tree stays in the tree menu.
          </span>
          <button className="btn small" onClick={() => void store.mutate("Converting the tree…", api.convertTree)}>
            Convert to {state.latestVersion.replace("_", ".")}
          </button>
        </div>
      )}

      <div className="tree-stage">
        <TreeCanvas data={data} view={view} onHover={onHover} onClick={onClick} fitKey={fitKey} focusNode={focus} />
        <div className="tree-legend muted small">Wheel: zoom · Drag: pan · Click: allocate / remove</div>
        <button className="btn small tree-recentre" onClick={() => setFitKey((k) => k + 1)} title="Show your whole tree">
          Recentre
        </button>
        {hover && !attrPick && (
          <NodeTooltip
            node={hover.node}
            info={info}
            x={hover.x}
            y={hover.y}
            override={names.get(hover.node.id)}
            alloc={alloc.has(hover.node.id)}
            switchTo={switchLabel(hover.node)}
          />
        )}
      </div>

      {attrPick && (
        <div className="attr-pick-backdrop" onMouseDown={() => setAttrPick(null)}>
          <div className="attr-pick" style={{ left: attrPick.x, top: attrPick.y }} onMouseDown={(e) => e.stopPropagation()}>
            <div className="muted small">{attrPick.alloc ? "Change attribute" : "Allocate with"}</div>
            {ATTRS.map((a) => (
              <button
                key={a.idx}
                className="btn small"
                style={{ borderColor: a.color, color: a.color }}
                onClick={async () => {
                  const n = attrPick.node;
                  setAttrPick(null);
                  if (attrPick.alloc) await store.mutate("Changing attribute…", () => api.setAttribute(n.id, a.idx));
                  else await store.mutate("Allocating…", () => api.allocNode(n.id, a.idx, mode));
                }}
              >
                +5 {a.label}
              </button>
            ))}
            {attrPick.alloc && (
              <button
                className="btn small ghost"
                onClick={async () => {
                  const n = attrPick.node;
                  setAttrPick(null);
                  await store.mutate("Removing node…", () => api.deallocNode(n.id));
                }}
              >
                Remove
              </button>
            )}
          </div>
        </div>
      )}

      {confirmClass && (
        <Modal title="Change class" onClose={() => setConfirmClass(null)}>
          <p>Your current tree is not connected to this class's starting point. To switch, you need to start from an empty tree.</p>
          <div className="row-actions">
            <button className="btn ghost" onClick={() => setConfirmClass(null)}>
              Cancel
            </button>
            <button
              className="btn primary"
              onClick={async () => {
                const { classId: id, ascId } = confirmClass;
                setConfirmClass(null);
                await store.mutate("Changing class…", () => api.setClass(id, ascId, true));
              }}
            >
              Clear the tree and switch
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function LevelField() {
  const store = useStore();
  const ov = store.overview!;
  const [val, setVal] = useState(String(ov.level));
  useEffect(() => setVal(String(ov.level)), [ov.level]);
  const commit = () => {
    const n = Number(val);
    if (Number.isInteger(n) && n >= 1 && n <= 100 && n !== ov.level) void store.mutate("Setting level…", () => api.setLevel(n));
  };
  // The arrows and the mouse wheel change the number without leaving the field: send it once the value settles
  useEffect(() => {
    if (Number(val) === ov.level) return;
    const t = window.setTimeout(commit, 600);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [val]);
  return (
    <label className="field">
      <span>Level</span>
      <div className="level-box">
        <input
          type="number"
          min={1}
          max={100}
          value={val}
          onChange={(e) => setVal(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => e.key === "Enter" && commit()}
        />
        <button
          className={`btn small ${ov.autoLevel ? "primary" : "ghost"}`}
          title="Level estimated automatically from points spent"
          onClick={() => store.mutate("Setting level…", () => api.setLevel(ov.autoLevel ? ov.level : null))}
        >
          Auto
        </button>
      </div>
    </label>
  );
}

function NodeTooltip({
  node,
  info,
  x,
  y,
  override,
  alloc,
  switchTo,
}: {
  switchTo?: string;
  node: TreeNode;
  info: api.NodeInfo | null;
  x: number;
  y: number;
  override?: { name: string; stats: string[] };
  alloc: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x + 18, top: y + 18 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth, h = el.offsetHeight;
    let left = x + 18, top = y + 18;
    if (left + w > window.innerWidth - 8) left = x - w - 18;
    if (top + h > window.innerHeight - 8) top = Math.max(8, window.innerHeight - h - 8);
    setPos({ left, top });
  }, [x, y, info]);
  const name = info?.name ?? override?.name ?? node.name;
  const stats = info?.stats ?? override?.stats ?? node.stats;
  return (
    <div ref={ref} className={`node-tip type-${node.type}`} style={pos}>
      <div className="node-tip-head">
        <span className="node-tip-name">{name}</span>
        <span className="tag">{TYPE_LABEL[node.type] ?? node.type}</span>
      </div>
      {stats.length > 0 && (
        <ul className="node-tip-stats">
          {stats.map((s, i) => (
            <li key={i}>{s}</li>
          ))}
        </ul>
      )}
      {info?.jewel ? (
        <TipLines lines={info.jewel.lines} className="node-tip-jewel" />
      ) : (
        node.type === "Socket" && info && <div className="muted small">Empty jewel socket</div>
      )}
      {node.attr && (
        <div className="node-tip-keys">
          {ATTRS.map((a) => (
            <span key={a.idx} style={{ color: a.color }}>
              <kbd>{a.idx}</kbd> {a.label}
            </span>
          ))}
        </div>
      )}
      {switchTo ? (
        <div className="node-tip-calc">
          <div className="muted small hint">{switchTo}</div>
        </div>
      ) : node.type !== "ClassStart" && node.type !== "AscendClassStart" && (
        <div className="node-tip-calc">
          {!info ? (
            <span className="muted small">Calculating…</span>
          ) : !info.reachable && !info.granted ? (
            <span className="muted small">Not connected to your tree.</span>
          ) : (
            <>
              <CompareBlock
                title={info.granted ? "Granted by an item; without it" : alloc ? "Remove this node" : "Allocate this node"}
                lines={info.single}
              />
              {info.whole && (
                <CompareBlock
                  title={alloc ? `Remove with its dependents (${info.removes.length} nodes)` : `Allocate the full path (${info.path.length} points)`}
                  lines={info.whole}
                />
              )}
              {info.granted ? (
                <div className="muted small hint">Granted by an item</div>
              ) : info.leap && !alloc ? (
                <div className="muted small hint">Click: allocate (1 point, no path needed)</div>
              ) : (
                <div className="muted small hint">{alloc ? "Click: remove" : `Click: allocate (${Math.max(1, info.path.length)} point${info.path.length > 1 ? "s" : ""})`}</div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function CompareBlock({ title, lines }: { title: string; lines: api.CompareLine[] }) {
  return (
    <div className="compare-block">
      <div className="compare-title">{title}</div>
      {lines.length === 0 ? (
        <div className="muted small">No change to the displayed stats.</div>
      ) : (
        lines.map((l, i) => (
          <div key={i} className="compare-line" style={l.color ? { color: l.color } : undefined}>
            {l.text}
          </div>
        ))
      )}
    </div>
  );
}
