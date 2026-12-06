// Dashboard block: the current atlas plan (Endgame tab) as a map, like the passive tree block.
// Hover = the node's stats; click = open the Endgame tab.
import { useEffect, useMemo, useState } from "react";
import { activeSet, loadAtlas, loadPlans, pointsBySub, type AtlasNode, type AtlasTree } from "../atlas";
import { goToPage } from "../nav";
import { AtlasCanvas } from "./AtlasCanvas";

export function AtlasSummary() {
  const [tree, setTree] = useState<AtlasTree | null>(null);
  const [plans, setPlans] = useState(loadPlans);
  const [hover, setHover] = useState<{ node: AtlasNode; x: number; y: number } | null>(null);
  const [fitKey, setFitKey] = useState(0);
  useEffect(() => {
    void loadAtlas().then(setTree, () => {});
    const reload = () => setPlans(loadPlans());
    window.addEventListener("studio:atlas-plans", reload);
    return () => window.removeEventListener("studio:atlas-plans", reload);
  }, []);
  const plan = plans.list[plans.current];
  const view = useMemo(() => ({ alloc: tree ? activeSet(tree, plan.nodes) : new Set<number>() }), [tree, plan.nodes]);
  if (!tree) return <p className="muted">Loading the atlas tree…</p>;
  const total = [...pointsBySub(tree, plan.nodes).values()].reduce((a, b) => a + b, 0);
  if (total === 0)
    return (
      <div className="atlas-summary-empty">
        <p className="muted">No atlas plan yet. Plan your atlas passives and mechanic sub-trees in the Endgame tab.</p>
        <button className="btn small" onClick={() => goToPage("endgame")}>
          Plan my atlas
        </button>
      </div>
    );
  return (
    <div className="mini-tree">
      <AtlasCanvas
        tree={tree}
        view={view}
        fitKey={fitKey}
        onHover={(n, x, y) => setHover(n ? { node: n, x, y } : null)}
        onClick={() => goToPage("endgame")}
      />
      <div className="mini-tree-bar">
        <span className="muted small">
          {plan.name}, {total} points. Scroll to zoom, drag to pan, click to open the atlas
        </span>
        <button className="btn ghost small" onClick={() => setFitKey((k) => k + 1)}>
          Recenter
        </button>
      </div>
      {hover && (
        <div className="mini-tip" style={{ left: hover.x + 14, top: hover.y + 14 }}>
          <strong>{hover.node.name}</strong>
          {hover.node.stats.map((s, i) => (
            <div key={i} className="small">
              {s}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
