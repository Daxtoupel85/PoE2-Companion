// Beta Features: the tools still being finished (Craft, Dummy, Droptimizer), together in one tab at the right end.
// Links to one of them ("Open in Craft"…) land here on the right sub-tab.
import { useEffect, useState } from "react";
import { CraftPage } from "./CraftPage";
import { DummyPage } from "./DummyPage";
import { OptimizerPage } from "./OptimizerPage";
import { BETA_EVENT as EVENT, BETA_KEY as KEY, isBeta, type BetaTab } from "./betaNav";

const TABS = [
  { id: "craft", label: "Craft", Comp: CraftPage },
  { id: "dummy", label: "Dummy", Comp: DummyPage },
  { id: "ai", label: "Droptimizer", Comp: OptimizerPage },
] as const;

export function BetaPage() {
  const read = (): BetaTab => {
    const v = localStorage.getItem(KEY) ?? "";
    return isBeta(v) ? v : "craft";
  };
  const [tab, setTab] = useState<BetaTab>(read);
  useEffect(() => {
    const on = () => setTab(read());
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  const pick = (id: BetaTab) => {
    localStorage.setItem(KEY, id);
    setTab(id);
  };
  const Current = TABS.find((t) => t.id === tab)!.Comp;
  return (
    <div className="beta-page">
      <div className="beta-head">
        <nav className="beta-tabs" role="tablist" aria-label="Beta features">
          {TABS.map((t) => (
            <button key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? "on" : ""} onClick={() => pick(t.id)}>
              {t.label}
            </button>
          ))}
        </nav>
        <span className="muted small">Still being finished: results may change.</span>
      </div>
      <Current />
    </div>
  );
}
