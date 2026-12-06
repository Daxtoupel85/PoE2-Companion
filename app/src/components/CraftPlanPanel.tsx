// Cost to craft: for the wanted affixes, plays each crafting method thousands of times (in a worker) and prices the
// orbs and omens it takes with poe.ninja. Odds come from estimated affix weights, so costs are an order of magnitude.
import { useEffect, useMemo, useRef, useState } from "react";
import * as api from "../api";
import { fmt } from "../hooks";
import { costOf, impossible, newPlanner, runOnce, MAX_ACTIONS, type MethodResult, type Target } from "../craft/plan";
import type { Action, SimItem } from "../craft/sim";
import { buildGuide } from "../craft/guide";

const OVERRIDES_KEY = "craftPriceOverrides";
const loadOverrides = (): Record<string, number> => {
  try {
    return JSON.parse(localStorage.getItem(OVERRIDES_KEY) ?? "{}");
  } catch {
    return {};
  }
};

// Last prices and results, kept while the app runs
let pricesCache: api.CraftPrices | null = null;
let lastResults: { key: string; results: MethodResult[] } | null = null;

const LEAGUE_KEY = "craftLeague";
let leaguesCache: Promise<{ name: string; hardcore: boolean; indexed: boolean }[]> | null = null;

/** poe.ninja prices for the chosen league (none chosen: the current trade league). */
export function usePrices() {
  const [prices, setPrices] = useState<api.CraftPrices | null>(pricesCache);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [league, setLeagueState] = useState<string | null>(() => localStorage.getItem(LEAGUE_KEY));
  const [leagues, setLeagues] = useState<{ name: string; hardcore: boolean; indexed: boolean }[]>([]);
  useEffect(() => {
    (leaguesCache ??= api.craftLeagues().catch((e) => {
      leaguesCache = null;
      throw e;
    })).then(setLeagues, () => {});
  }, []);
  const load = async (refresh: boolean, lg: string | null = league) => {
    setBusy(true);
    try {
      const p = await api.craftPrices(refresh, lg ?? undefined);
      pricesCache = p;
      setPrices(p);
      setErr(null);
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (!pricesCache || (league && pricesCache.league !== league)) void load(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const setLeague = (lg: string | null) => {
    setLeagueState(lg);
    if (lg) localStorage.setItem(LEAGUE_KEY, lg);
    else localStorage.removeItem(LEAGUE_KEY);
    void load(false, lg);
  };
  return { prices, err, busy, refresh: () => load(true), league, setLeague, leagues };
}
export type Pricing = ReturnType<typeof usePrices>;

/** Colour of a currency or omen by what it adds: essences (crafted), bones and their omens (desecrated), fracturing */
export function sourceOfName(n: string): string {
  if (/Essence/.test(n)) return "src-essence";
  if (/(Jawbone|Rib|Collarbone|Cranium|Vertebrae)$|Necromancy|Sovereign|Liege|Blackblooded|Abyssal Echoes|Omen of Light/.test(n)) return "src-desecrated";
  if (/Fractur/.test(n)) return "src-fractured";
  return "";
}

type Log = { action: Action; before: SimItem; after: SimItem; note: string }[];

export function CraftPlanPanel({
  pool,
  ilvl,
  targets,
  setTargets,
  pricing,
  onShowRun,
  runSignal = 0,
  from,
}: {
  pool: api.CraftPool;
  ilvl: number;
  targets: Target[];
  setTargets: (t: Target[]) => void;
  pricing: Pricing;
  onShowRun: (log: Log) => void;
  /** Changes when the estimate should run by itself (affixes sent by the best craft) */
  runSignal?: number;
  from?: string | null;
}) {
  const { prices, err: pricesErr, busy: pricesBusy, refresh: refreshPrices } = pricing;
  const [overrides, setOverrides] = useState<Record<string, number>>(loadOverrides);
  const [baseCost, setBaseCost] = useState(0);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  // Prices are applied when shown: changing one does not need a new simulation
  const key = JSON.stringify([pool.base, ilvl, targets]);
  const [results, setResults] = useState<MethodResult[] | null>(lastResults?.key === key ? lastResults.results : null);
  const worker = useRef<Worker | null>(null);
  const reqId = useRef(0);
  useEffect(() => () => worker.current?.terminate(), []);
  // Results are for the targets and prices they were run with
  useEffect(() => {
    if (lastResults?.key !== key) setResults(null);
  }, [key]);

  const famInfo = useMemo(() => {
    const m = new Map<string, api.PoolMod[]>();
    for (const x of pool.mods) {
      if (!m.has(x.fam)) m.set(x.fam, []);
      m.get(x.fam)!.push(x);
    }
    return m;
  }, [pool]);

  // Prices in Exalted Orbs: poe.ninja, then the player's own
  const exPrices = useMemo(() => {
    const out: Record<string, number> = {};
    if (prices) for (const [k, v] of Object.entries(prices.divine)) out[k] = v * prices.exaltedPerDivine;
    return { ...out, ...overrides };
  }, [prices, overrides]);
  const setOverride = (name: string, v: number | null) => {
    const next = { ...overrides };
    if (v === null || Number.isNaN(v)) delete next[name];
    else next[name] = v;
    setOverrides(next);
    localStorage.setItem(OVERRIDES_KEY, JSON.stringify(next));
  };

  const blocked = targets.length ? impossible(pool, ilvl, targets) : "Pick the affixes you want with ☆ in the affix list.";
  // Step by step: which currency adds each wanted affix, chance per try, tries
  const guide = useMemo(() => (blocked ? null : buildGuide(pool, ilvl, targets, exPrices)), [blocked, pool, ilvl, targets, exPrices]);
  const icon = (name: string) => prices?.images[name] && <img src={prices.images[name]} alt="" />;
  const times = (n: number) => (n < 1.05 ? "1" : n < 10 ? n.toFixed(1) : Math.round(n).toLocaleString("en-US"));
  const run = () => {
    if (blocked) return;
    worker.current?.terminate();
    const w = new Worker(new URL("../craft/worker.ts", import.meta.url), { type: "module" });
    worker.current = w;
    const id = ++reqId.current;
    setBusy(true);
    setErr(null);
    setProgress(0);
    w.onmessage = (e: MessageEvent<{ id: number; progress?: number; results?: MethodResult[]; error?: string }>) => {
      if (e.data.id !== id) return;
      if (e.data.progress !== undefined) return setProgress(e.data.progress);
      setBusy(false);
      w.terminate();
      if (e.data.error) return setErr(e.data.error);
      lastResults = { key, results: e.data.results! };
      setResults(e.data.results!);
    };
    w.postMessage({ id, input: { pool, ilvl, targets, runs: 1000, baseCost, prices: exPrices, budgetMs: 1500 } });
  };

  // After "drop the last one": run again once the new targets are in
  const [autoAfterDrop, setAutoAfterDrop] = useState(false);
  useEffect(() => {
    if (autoAfterDrop) {
      setAutoAfterDrop(false);
      run();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targets]);
  const lastSignal = useRef(runSignal);
  useEffect(() => {
    if (runSignal !== lastSignal.current) {
      lastSignal.current = runSignal;
      run();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runSignal, targets]);

  const showRun = (r: MethodResult) => {
    const p = newPlanner({ pool, ilvl, targets, runs: 1, baseCost, prices: exPrices });
    for (let i = 0; i < 200; i++) {
      const one = runOnce(p, r.id, true);
      if (one.ok) return onShowRun(one.log);
    }
    setErr("No run of this method finished in 200 tries.");
  };

  // Costs with the prices as they are now
  const priced = useMemo(
    () =>
      (results ?? []).map((r) => {
        const avgCost = costOf(r.avgUses, r.avgBases, exPrices, baseCost);
        const costs = r.wins.map((w) => costOf(w.uses, w.bases, exPrices, baseCost)).sort((a, b) => a - b);
        const unpriced = Object.keys(r.avgUses).filter((k) => exPrices[k] === undefined);
        // Shopping list: what to buy, most expensive part first; "safe" is enough in 9 runs out of 10
        const p90 = (vals: number[]) => {
          const v = vals.slice().sort((a, b) => a - b);
          return v.length ? v[Math.min(v.length - 1, Math.floor(v.length * 0.9))] : 0;
        };
        const list = Object.entries(r.avgUses)
          .map(([name, avg]) => ({ name, avg, safe: Math.max(avg, p90(r.wins.map((w) => w.uses[name] ?? 0))), total: (exPrices[name] ?? 0) * avg }))
          .filter((u) => u.avg >= 0.05)
          // Without a price the cost cannot rank it: shown first, it is often the key piece (an essence)
          .sort((a, b) => Number(exPrices[b.name] === undefined) - Number(exPrices[a.name] === undefined) || b.total - a.total || b.avg - a.avg);
        const safeBases = p90(r.wins.map((w) => w.bases));
        return { ...r, avgCost, costs, unpriced, list, safeBases };
      }),
    [results, exPrices, baseCost],
  );
  const finished = priced.filter((r) => r.successes > 0);
  const cheapest = finished.length ? finished.reduce((a, b) => (b.avgCost < a.avgCost ? b : a)) : null;
  const fewest = finished.length ? finished.reduce((a, b) => (b.avgActions < a.avgActions ? b : a)) : null;
  const div = prices?.exaltedPerDivine ?? 0;
  const count = (n: number) => (n < 1 ? fmt(n, 1) : fmt(Math.ceil(n - 0.05), 0));
  const shortName = (n: string) => n.replace(/^Orb of /, "").replace(/ Orb$/, "").replace(/^Omen of /, "Omen: ");
  const money = (ex: number) => (div > 0 && ex >= div ? `${fmt(ex / div, ex / div < 10 ? 1 : 0)} div` : `${fmt(ex, ex < 10 ? 1 : 0)} ex`);

  return (
    <section className="card craft-plan">
      <div className="craft-plan-head">
        <div>
          <h3>Craft guide</h3>
          <p className="small muted">
            Pick affixes on the left, then set the lowest tier you accept for each.
          </p>
        </div>
        <div className="craft-plan-prices small">
          <label className="craft-league">
            <span className="muted">Prices</span>
            <select value={pricing.league ?? ""} onChange={(e) => pricing.setLeague(e.target.value || null)} aria-label="League for prices">
              <option value="">Current league</option>
              {pricing.leagues.map((l) => (
                <option key={l.name} value={l.name} disabled={!l.indexed}>
                  {l.name}
                  {l.indexed ? "" : " (no prices)"}
                </option>
              ))}
            </select>
          </label>
          {prices ? (
            <>
              <span className={prices.stale ? "warn" : "muted"}>
                {prices.league}
                {prices.stale ? " (could not refresh, last kept)" : ""}, 1 div = {fmt(prices.exaltedPerDivine, 0)} ex
              </span>
              <button className="btn ghost small" disabled={pricesBusy} onClick={refreshPrices}>
                {pricesBusy ? "Refreshing…" : "Refresh"}
              </button>
            </>
          ) : pricesErr ? (
            <span className="warn">
              No prices: {pricesErr}{" "}
              <button className="btn ghost small" onClick={refreshPrices}>
                Try again
              </button>
            </span>
          ) : (
            <span className="muted">Loading prices…</span>
          )}
        </div>
      </div>

      {from && targets.length > 0 && <p className="small craft-from">Wanted affixes from the {from}, each at its tier or better.</p>}
      <div className="craft-targets">
        {targets.map((t) => {
          const mods = famInfo.get(t.fam) ?? [];
          const open = mods.filter((m) => m.level <= ilvl);
          return (
            <div key={t.fam} className="craft-target">
              <span className={`tag ${mods[0]?.type === "Prefix" ? "prefix" : "suffix"}`}>{mods[0]?.type === "Prefix" ? "P" : "S"}</span>
              <span className="craft-target-label">{mods[0]?.label ?? t.fam}</span>
              <select value={t.maxTier} onChange={(e) => setTargets(targets.map((x) => (x.fam === t.fam ? { ...x, maxTier: Number(e.target.value) } : x)))} aria-label="Tiers accepted">
                {open.map((m) => (
                  <option key={m.tier} value={m.tier}>
                    {m.tier === 1 ? "T1 only" : m.tier === open[open.length - 1].tier ? "Any tier" : `T${m.tier} or better`}
                  </option>
                ))}
              </select>
              <button className="btn ghost small" onClick={() => setTargets(targets.filter((x) => x.fam !== t.fam))} aria-label="Remove">
                Remove
              </button>
            </div>
          );
        })}
      </div>

      {guide && (
        <div className="craft-guide">
          <h4>How to craft it</h4>
          <ol className="craft-guide-steps">
            {guide.steps.map((st, i) => (
              <li key={i} className="craft-guide-step">
                <div className="craft-guide-head">
                  <b>{st.title}</b>
                  <span className="craft-guide-odds">
                    {st.chance >= 0.999 ? (
                      <span className="pos">Guaranteed</span>
                    ) : (
                      <>
                        <b>{(st.chance * 100).toFixed(st.chance < 0.01 ? 2 : 1)}%</b> per try, about <b>{times(st.tries)}</b> tries
                      </>
                    )}
                  </span>
                </div>
                <div className="craft-guide-use">
                  {st.perTry.map((n, j) => (
                    <span key={n} className={`craft-shop-chip ${sourceOfName(n)}`}>
                      {j > 0 && <span className="muted">+</span>}
                      {icon(n)}
                      {n}
                    </span>
                  ))}
                  {st.tries > 1.05 && <span className="small muted">× {times(st.tries)}</span>}
                </div>
                {st.note && <p className="small muted">{st.note}</p>}
                {st.miss && <p className="small">{st.miss}</p>}
              </li>
            ))}
          </ol>
          {guide.warnings.map((w) => (
            <p key={w} className="small warn">
              {w}
            </p>
          ))}
          <div className="craft-guide-total">
            <span className="muted small">In all, about</span>
            {guide.total
              .filter((u) => u.count >= 0.5)
              .map((u) => (
                <span key={u.name} className={`craft-shop-chip ${sourceOfName(u.name)}`}>
                  {icon(u.name)}
                  <b>{times(u.count)}</b> {u.name}
                </span>
              ))}
          </div>
          {guide.tips.length > 0 && (
            <div className="craft-guide-tips">
              <h4>Advanced options</h4>
              <ul>
                {guide.tips.map((t) => (
                  <li key={t} className="small">
                    {t}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="small muted">
            Patch 0.5 rules, estimated affix weights, every step assumed to work: run the simulation below to include the risks.
          </p>
        </div>
      )}

      <h4 className="craft-sim-title">Compare whole methods (simulation)</h4>
      <div className="row gap craft-plan-run">
        <label className="field narrow">
          <span>Base price (ex)</span>
          <input type="number" min={0} step={0.1} value={baseCost} onChange={(e) => setBaseCost(Math.max(0, Number(e.target.value) || 0))} />
        </label>
        <button className="btn primary" disabled={!!blocked || busy} onClick={run}>
          {busy ? `Simulating… ${fmt(progress, 0)} crafts` : "Simulate the methods"}
        </button>
        {blocked && <span className="small muted">{blocked}</span>}
      </div>
      {err && <div className="banner warn">{err}</div>}

      {results && results.length === 0 && <p className="small muted">The simulation does not play desecration yet: follow the guide above for it.</p>}
      {results && results.length > 0 && finished.length === 0 && targets.length > 1 && (
        <div className="banner warn">
          <span>
            No method made an item with all {targets.length} wanted affixes: that many chosen affixes are out of reach by random crafting. Drop the least
            useful one{from ? " (that list is in order of gain, the last one adds the least)" : ""}, or accept lower tiers.
          </span>
          <button
            className="btn small"
            onClick={() => {
              setTargets(targets.slice(0, -1));
              setAutoAfterDrop(true);
            }}
          >
            Drop the last one and estimate again
          </button>
        </div>
      )}
      {results && (
        <div className="craft-methods">
          {priced
            .slice()
            .sort((a, b) => (a.successes ? a.avgCost : Infinity) - (b.successes ? b.avgCost : Infinity))
            .map((r) => {
              const median = r.costs[Math.floor(r.costs.length / 2)];
              const unlucky = r.costs[Math.floor(r.costs.length * 0.9)];
              return (
                <details key={r.id} className={`craft-method ${r === cheapest ? "best" : ""}`} open={r === cheapest}>
                  <summary>
                    <span className="craft-method-name">
                      {r.name}
                      {r === cheapest && <span className="tag">Cheapest</span>}
                      {r === fewest && r !== cheapest && <span className="tag">Fewest orbs</span>}
                    </span>
                    {r.successes === 0 ? (
                      <span className="muted">No run finished within {fmt(MAX_ACTIONS, 0)} orbs</span>
                    ) : (
                      <span className="craft-method-cost small">≈ {money(r.avgCost)}</span>
                    )}
                    {r.successes > 0 && (
                      <span className="craft-shop-line">
                        {r.list.slice(0, 6).map((u) => (
                          <span key={u.name} className="craft-shop-chip" title={`${u.name}: ${fmt(u.avg, u.avg < 10 ? 1 : 0)} on average`}>
                            {prices?.images[u.name] && <img src={prices.images[u.name]} alt="" />}
                            <b>{count(u.avg)}</b> {shortName(u.name)}
                          </span>
                        ))}
                        {r.list.length > 6 && <span className="small muted">+{r.list.length - 6} more</span>}
                      </span>
                    )}
                  </summary>
                  <div className="craft-method-body">
                    <ol>
                      {r.steps.map((s) => (
                        <li key={s}>{s}</li>
                      ))}
                    </ol>
                    {r.successes > 0 && (
                      <>
                        <table className="craft-uses">
                          <thead>
                            <tr>
                              <th>To buy</th>
                              <th title="Average over the runs, unlucky ones included">On average</th>
                              <th title="Enough in 9 runs out of 10">To be safe</th>
                              <th>Unit price (ex)</th>
                              <th>Total</th>
                            </tr>
                          </thead>
                          <tbody>
                            {r.list.map((u) => (
                              <tr key={u.name}>
                                <td>
                                  {prices?.images[u.name] && <img src={prices.images[u.name]} alt="" />}
                                  {u.name}
                                </td>
                                <td>{count(u.avg)}</td>
                                <td>{count(u.safe)}</td>
                                <td>
                                  <input
                                    type="number"
                                    min={0}
                                    step="any"
                                    className={u.name in overrides ? "own" : ""}
                                    placeholder="no price"
                                    value={exPrices[u.name] !== undefined ? +exPrices[u.name].toPrecision(3) : ""}
                                    onChange={(e) => setOverride(u.name, e.target.value === "" ? null : Number(e.target.value))}
                                    title={u.name in overrides ? "Your price (empty the field to go back to poe.ninja)" : "poe.ninja price: type to use your own"}
                                  />
                                </td>
                                <td>{exPrices[u.name] !== undefined ? money(exPrices[u.name] * u.avg) : "–"}</td>
                              </tr>
                            ))}
                            {r.avgBases > 1.05 && (
                              <tr>
                                <td>Fresh bases ({pool.base})</td>
                                <td>{count(r.avgBases)}</td>
                                <td>{count(r.safeBases)}</td>
                                <td className="small muted">{baseCost > 0 ? fmt(baseCost, 1) : "set above"}</td>
                                <td>{baseCost > 0 ? money(baseCost * r.avgBases) : "–"}</td>
                              </tr>
                            )}
                          </tbody>
                        </table>
                        <p className="small muted">
                          {r.successes} of {r.runs} runs finished{r.successes < 20 ? " (few: the numbers are rough)" : ""}. Half of them cost under {money(median)}; one
                          in ten over {money(unlucky ?? median)}.
                        </p>
                        {r.unpriced.length > 0 && <p className="small warn">No price for {r.unpriced.join(", ")}: counted as free. Type a price to include it.</p>}
                        <button className="btn ghost small" onClick={() => showRun(r)}>
                          Play one run in the simulator
                        </button>
                      </>
                    )}
                  </div>
                </details>
              );
            })}
        </div>
      )}
    </section>
  );
}
