// Endgame: the atlas passive tree (main tree and the mechanic sub-trees), planned like the character tree.
// The atlas belongs to the account, not to a build: plans are kept in the app, with share codes.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AtlasCanvas } from "../components/AtlasCanvas";
import { confirmAction } from "../components/ui";
import { useStore } from "../store";
import {
  activeSet,
  loadAtlas,
  loadPlans,
  pathTo,
  planCode,
  pointsBySub,
  readPlanCode,
  removeNode,
  savePlans,
  statsBySub,
  SUB_COLOR,
  type AtlasNode,
  type AtlasTree,
} from "../atlas";

export function EndgamePage() {
  const store = useStore();
  const [tree, setTree] = useState<AtlasTree | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [plans, setPlans] = useState(loadPlans);
  const [hover, setHover] = useState<{ node: AtlasNode; x: number; y: number } | null>(null);
  const [search, setSearch] = useState("");
  const [focus, setFocus] = useState<number | null>(null);
  const [fitKey, setFitKey] = useState(0);
  const [renaming, setRenaming] = useState<string | null>(null);

  useEffect(() => {
    const load = () => loadAtlas().then(setTree, (e) => setError(String(e)));
    void load();
    window.addEventListener("studio:atlas-updated", load);
    return () => window.removeEventListener("studio:atlas-updated", load);
  }, []);

  // Plans changed elsewhere (another window, an import): reload them
  useEffect(() => {
    const f = () => setPlans(loadPlans());
    window.addEventListener("studio:atlas-plans", f);
    return () => window.removeEventListener("studio:atlas-plans", f);
  }, []);

  const plan = plans.list[plans.current];
  const update = (next: typeof plans) => {
    setPlans(next);
    savePlans(next);
  };
  const setNodes = (nodes: number[]) => update({ ...plans, list: plans.list.map((p, i) => (i === plans.current ? { ...p, nodes } : p)) });
  const setPick = (id: number, option: number) =>
    update({ ...plans, list: plans.list.map((p, i) => (i === plans.current ? { ...p, picks: { ...p.picks, [id]: option } } : p)) });

  const alloc = useMemo(() => (tree ? activeSet(tree, plan.nodes) : new Set<number>()), [tree, plan.nodes]);
  const hoverId = hover?.node.id;
  const preview = useMemo(() => {
    if (!tree || hoverId === undefined || alloc.has(hoverId)) return undefined;
    const p = pathTo(tree, alloc, hoverId);
    return p ? new Set(p) : undefined;
  }, [tree, hoverId, alloc]);
  const highlight = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!tree || q.length < 2) return undefined;
    const out = new Set<number>();
    for (const n of tree.nodes.values()) if (`${n.name} ${n.stats.join(" ")}`.toLowerCase().includes(q)) out.add(n.id);
    return out;
  }, [tree, search]);
  const view = useMemo(() => ({ alloc, preview, highlight }), [alloc, preview, highlight]);

  // Choice nodes: picking a bonus allocates the node (and its path) if it is not yet
  const choose = (node: AtlasNode, i: number) => {
    if (!tree) return;
    const path = alloc.has(node.id) ? [] : pathTo(tree, alloc, node.id);
    if (!path) return store.setError("This node is not connected to your atlas tree.");
    update({
      ...plans,
      list: plans.list.map((p, j) => (j === plans.current ? { ...p, nodes: [...p.nodes, ...path], picks: { ...p.picks, [node.id]: i } } : p)),
    });
  };

  // Hovering a choice node opens a card that stays while the mouse goes into it: its options are clicked there
  // (or picked with 1..n while hovering)
  const [card, setCard] = useState<{ node: AtlasNode; x: number; y: number } | null>(null);
  const inCard = useRef(false);
  const closeTimer = useRef<number | undefined>(undefined);
  const cardNode = card?.node;
  useEffect(() => {
    if (!cardNode?.choices) return;
    const f = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey || (e.target as HTMLElement)?.closest?.("input, textarea, select")) return;
      const i = Number(e.key) - 1;
      if (!Number.isInteger(i) || i < 0 || i >= cardNode.choices!.length) return;
      e.preventDefault();
      choose(cardNode, i);
    };
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  });

  const onHover = useCallback((node: AtlasNode | null, x: number, y: number) => {
    setHover(node ? { node, x, y } : null);
    if (node?.choices) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = undefined;
      setCard((c) => (c?.node.id === node.id ? c : { node, x, y }));
    } else if (closeTimer.current === undefined) {
      // Left the node: the card stays only for the time to reach it (each mouse move must not push that back)
      closeTimer.current = window.setTimeout(() => {
        closeTimer.current = undefined;
        if (!inCard.current) setCard(null);
      }, 300);
    }
  }, []);
  const onClick = (node: AtlasNode) => {
    if (!tree) return;
    if (alloc.has(node.id)) setNodes(removeNode(tree, plan.nodes, node.id));
    else {
      const path = pathTo(tree, alloc, node.id);
      if (path) setNodes([...plan.nodes, ...path]);
    }
  };

  if (error) return <div className="page-inner neg">Could not load the atlas tree: {error}</div>;
  if (!tree) return <div className="page-inner muted">Loading the atlas tree…</div>;
  const points = pointsBySub(tree, plan.nodes);
  const total = [...points.values()].reduce((a, b) => a + b, 0);
  // Allocated nodes where a bonus is picked
  const choiceNodes = plan.nodes.map((id) => tree.nodes.get(id)).filter((n): n is AtlasNode => !!n?.choices);
  const unpicked = choiceNodes.filter((n) => plan.picks?.[n.id] === undefined).length;

  const newPlan = () => update({ current: plans.list.length, list: [...plans.list, { name: `Atlas ${plans.list.length + 1}`, nodes: [] }] });
  const rename = (name: string) => {
    setRenaming(null);
    if (name.trim()) update({ ...plans, list: plans.list.map((p, i) => (i === plans.current ? { ...p, name: name.trim() } : p)) });
  };
  const remove = async () => {
    if (plans.list.length === 1) {
      if (await confirmAction("Clear this atlas plan?", { confirm: "Clear" })) setNodes([]);
      return;
    }
    if (!(await confirmAction(`Delete "${plan.name}"?`, { confirm: "Delete" }))) return;
    const list = plans.list.filter((_, i) => i !== plans.current);
    update({ current: Math.max(0, plans.current - 1), list });
  };
  const copy = async () => {
    await navigator.clipboard.writeText(planCode(plan));
    store.notify("Atlas code copied");
  };
  const paste = async () => {
    const text = await navigator.clipboard.readText().catch(() => "");
    const p = readPlanCode(text);
    if (!p) return store.setError("The clipboard does not hold an atlas code from this app.");
    update({ current: plans.list.length, list: [...plans.list, { ...p, nodes: p.nodes.filter((n) => tree.nodes.has(n)) }] });
    store.notify(`Imported "${p.name}"`);
  };

  return (
    <div className="tree-page atlas-page">
      <div className="tree-toolbar">
        <label className="field">
          <span>Atlas plan</span>
          {renaming !== null ? (
            <input
              autoFocus
              value={renaming}
              onChange={(e) => setRenaming(e.target.value)}
              onBlur={() => rename(renaming)}
              onKeyDown={(e) => {
                if (e.key === "Enter") rename(renaming);
                if (e.key === "Escape") setRenaming(null);
              }}
            />
          ) : (
            <select value={plans.current} onChange={(e) => update({ ...plans, current: Number(e.target.value) })}>
              {plans.list.map((p, i) => (
                <option key={i} value={i}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
        </label>
        <div className="row gap-s">
          <button className="btn ghost small" onClick={newPlan}>
            New
          </button>
          <button className="btn ghost small" onClick={() => setRenaming(plan.name)}>
            Rename
          </button>
          <button className="btn ghost small" onClick={copy} title="Copy a code to share this plan">
            Copy code
          </button>
          <button className="btn ghost small" onClick={paste} title="Import a plan from a code in the clipboard">
            Paste code
          </button>
          <button className="btn ghost small danger-text" onClick={remove}>
            {plans.list.length === 1 ? "Clear" : "Delete"}
          </button>
        </div>
        <div className="field grow">
          <span>Search</span>
          <div className="search-box">
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="e.g. breach, waystone, rare monsters" />
            {highlight && <span className="pill">{highlight.size} result(s)</span>}
          </div>
        </div>
      </div>

      <div className="atlas-subs" role="tablist" aria-label="Sub-trees">
        <button className={`atlas-sub ${focus === null ? "on" : ""}`} onClick={() => (setFocus(null), setFitKey((k) => k + 1))}>
          Whole atlas <b>{total}</b>
        </button>
        {tree.subs.map((s) => (
          <button
            key={s.id}
            className={`atlas-sub ${focus === s.root ? "on" : ""}`}
            style={{ "--sub": SUB_COLOR[s.id] } as React.CSSProperties}
            onClick={() => (setFocus(s.root), setFitKey((k) => k + 1))}
          >
            <i />
            {s.id === "Atlas" ? "Main tree" : s.id} <b>{points.get(s.id) ?? 0}</b>
          </button>
        ))}
        <span className="grow" />
        <span className="muted small">
          Game data: {tree.updated === "bundled" ? "shipped with the app" : `downloaded ${new Date(Number(tree.updated) * 1000).toLocaleDateString("en-GB")}`} (update it in
          Settings)
        </span>
      </div>

      <div className="tree-stage">
        <AtlasCanvas tree={tree} view={view} onHover={onHover} onClick={onClick} fitKey={fitKey} focus={focus} />
        <div className="tree-legend muted small">Wheel: zoom · Drag: pan · Click: allocate / remove</div>
        <button className="btn small tree-recentre" onClick={() => setFitKey((k) => k + 1)}>
          Recentre
        </button>
        <div className="atlas-side">
          <AtlasStats tree={tree} nodes={plan.nodes} picks={plan.picks} />
          {choiceNodes.length > 0 && (
            <aside className="atlas-choices card" aria-label="Bonus choices">
              <div className="atlas-choices-head">
                <b>Bonus choices</b>
                {unpicked > 0 && <span className="pill warn">{unpicked} to pick</span>}
              </div>
              <p className="muted small">Pick a bonus for each node (you can switch it in game at any time).</p>
              {choiceNodes.map((n) => (
                <label key={n.id} className="field atlas-choice">
                  <span style={{ color: SUB_COLOR[n.sub] }}>{n.name}</span>
                  <select value={plan.picks?.[n.id] ?? -1} onChange={(e) => setPick(n.id, Number(e.target.value))}>
                    {plan.picks?.[n.id] === undefined && (
                      <option value={-1} disabled>
                        Pick a bonus…
                      </option>
                    )}
                    {n.choices!.map((c, i) => (
                      <option key={i} value={i}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </aside>
          )}
        </div>
        {hover && hover.node.id !== card?.node.id && (
          <AtlasTip node={hover.node} x={hover.x} y={hover.y} alloc={alloc.has(hover.node.id)} cost={preview?.size} pick={plan.picks?.[hover.node.id]} />
        )}
        {card && (
          <ChoiceCard
            node={card.node}
            x={card.x}
            y={card.y}
            alloc={alloc.has(card.node.id)}
            cost={hover?.node.id === card.node.id ? preview?.size : undefined}
            pick={plan.picks?.[card.node.id]}
            onPick={(i) => choose(card.node, i)}
            onEnter={() => {
              inCard.current = true;
              window.clearTimeout(closeTimer.current);
              closeTimer.current = undefined;
            }}
            onLeave={() => {
              inCard.current = false;
              window.clearTimeout(closeTimer.current);
              closeTimer.current = window.setTimeout(() => {
                closeTimer.current = undefined;
                setCard(null);
              }, 200);
            }}
          />
        )}
      </div>
    </div>
  );
}

function AtlasTip({ node, x, y, alloc, cost, pick }: { node: AtlasNode; x: number; y: number; alloc: boolean; cost?: number; pick?: number }) {
  const kind = node.kind === "keystone" ? "Keystone" : node.kind === "notable" ? "Notable" : node.kind === "root" ? "Starting point" : "Passive";
  const left = Math.min(x + 16, window.innerWidth - 380);
  const top = Math.min(y + 16, window.innerHeight - 220);
  return (
    <div className="node-tip atlas-tip" style={{ left, top, "--card-accent": SUB_COLOR[node.sub] } as React.CSSProperties}>
      <div className="node-tip-name">{node.name || kind}</div>
      <div className="muted small">
        {kind} · {node.sub === "Atlas" ? "Main atlas tree" : `${node.sub} tree`}
      </div>
      {node.stats.length > 0 && (
        <ul>
          {node.stats.map((s, i) => (
            <li key={i}>{s}</li>
          ))}
        </ul>
      )}
      {node.choices && (
        <ul className="atlas-tip-choices">
          {node.choices.map((c, i) => (
            <li key={i} className={pick === i ? "on" : ""}>
              <kbd>{i + 1}</kbd>
              {c}
            </li>
          ))}
        </ul>
      )}
      {node.choices && <div className="small atlas-tip-hint">Press a number to {alloc ? "pick this bonus" : "allocate with this bonus"}</div>}
      {node.kind !== "root" && (
        <div className="muted small atlas-tip-hint">
          {alloc ? "Click: remove (and what only it connects)" : cost ? `Click: allocate (${cost} point${cost > 1 ? "s" : ""})` : "Not reachable"}
        </div>
      )}
    </div>
  );
}

function ChoiceCard({
  node,
  x,
  y,
  alloc,
  cost,
  pick,
  onPick,
  onEnter,
  onLeave,
}: {
  node: AtlasNode;
  x: number;
  y: number;
  alloc: boolean;
  cost?: number;
  pick?: number;
  onPick: (i: number) => void;
  onEnter: () => void;
  onLeave: () => void;
}) {
  // Next to the node, close enough for the mouse to reach it
  const left = Math.min(x + 10, window.innerWidth - 380);
  const top = Math.max(8, Math.min(y - 20, window.innerHeight - 60 - 34 * (node.choices?.length ?? 0) - 90));
  return (
    <div className="node-tip atlas-tip atlas-card" style={{ left, top, "--card-accent": SUB_COLOR[node.sub] } as React.CSSProperties} onMouseEnter={onEnter} onMouseLeave={onLeave}>
      <div className="node-tip-name">{node.name}</div>
      <div className="muted small">{node.sub === "Atlas" ? "Main atlas tree" : `${node.sub} tree`} · pick one bonus</div>
      <div className="atlas-card-options">
        {node.choices!.map((c, i) => (
          <button key={i} className={pick === i ? "on" : ""} onClick={() => onPick(i)}>
            <kbd>{i + 1}</kbd>
            <span>{c}</span>
          </button>
        ))}
      </div>
      <div className="muted small atlas-tip-hint">
        {alloc ? (pick === undefined ? "Click a bonus to pick it" : "Click another bonus to switch") : cost ? `Click a bonus to allocate with it (${cost} point${cost > 1 ? "s" : ""})` : "Click a bonus to allocate with it"}
      </div>
    </div>
  );
}

/** Every stat of the plan added up, per sub-tree (main atlas, Breach, Ritual…). */
function AtlasStats({ tree, nodes, picks }: { tree: AtlasTree; nodes: number[]; picks?: Record<number, number> }) {
  const [open, setOpen] = useState(() => localStorage.getItem("atlas:statsOpen") !== "0");
  const [shut, setShut] = useState<Set<string>>(new Set());
  const bySub = useMemo(() => statsBySub(tree, nodes, picks), [tree, nodes, picks]);
  const toggle = () => {
    setOpen(!open);
    localStorage.setItem("atlas:statsOpen", open ? "0" : "1");
  };
  return (
    <aside className={`atlas-stats card ${open ? "" : "closed"}`} aria-label="Atlas stats">
      <button className="atlas-stats-head" onClick={toggle} aria-expanded={open}>
        <b>Atlas stats</b>
        <span className="muted small">{open ? "Hide" : "Show"}</span>
      </button>
      {open &&
        (bySub.size === 0 ? (
          <p className="muted small">Allocate atlas passives to see their stats here, by tree.</p>
        ) : (
          <div className="atlas-stats-body">
            {[...bySub.entries()].map(([sub, list]) => {
              const closed = shut.has(sub);
              return (
                <section key={sub} className="atlas-stats-sub" style={{ "--sub": SUB_COLOR[sub] } as React.CSSProperties}>
                  <button
                    className="atlas-stats-subhead"
                    aria-expanded={!closed}
                    onClick={() => setShut((s) => (s.has(sub) ? new Set([...s].filter((x) => x !== sub)) : new Set([...s, sub])))}
                  >
                    <i />
                    {sub === "Atlas" ? "Main tree" : sub}
                    <span className="muted small">{list.length}</span>
                  </button>
                  {!closed && (
                    <ul>
                      {list.map((l) => (
                        <li key={l.text}>
                          {l.text}
                          {l.count > 1 && <span className="muted small"> ×{l.count}</span>}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              );
            })}
          </div>
        ))}
    </aside>
  );
}
