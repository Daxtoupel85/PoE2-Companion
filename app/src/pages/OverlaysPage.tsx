// Overlays: tools shown over Path of Exile 2. Settings of the price check overlay (league, keys, size, opacity…),
// its state (game found, administrator rights) and a test button. Sections are built to take more overlays later.
import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import * as api from "../api";
import { SAMPLE_ITEM } from "../overlay/item";

// Keys the game uses: a shortcut on them would get in the way.
const RESERVED = ["Ctrl+C", "Ctrl+V", "Ctrl+X", "Ctrl+A", "Ctrl+F", "Ctrl+Alt+C", "Enter", "Escape", "Alt+F4"];

export function OverlaysPage() {
  const [s, setS] = useState<api.OverlaySettings | null>(null);
  const [leagues, setLeagues] = useState<[string, string][] | null>(null);
  const [leagueError, setLeagueError] = useState<string | null>(null);
  const [status, setStatus] = useState<api.OverlayStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadLeagues = () => {
    setLeagueError(null);
    api.tradeLeagues().then(setLeagues, (e) => setLeagueError(String(e)));
  };
  useEffect(() => {
    api.overlaySettings().then(setS, (e) => setError(String(e)));
    loadLeagues();
    const poll = () => api.overlayStatus().then(setStatus, () => {});
    void poll();
    const t = setInterval(poll, 4000);
    // Changes made from the overlay's quick settings
    const un = listen<api.OverlaySettings>("overlay-settings", (e) => setS(e.payload));
    return () => {
      clearInterval(t);
      void un.then((f) => f());
    };
  }, []);

  if (error) return <div className="page-inner neg">{error}</div>;
  if (!s) return <div className="page-inner muted">Loading…</div>;

  const set = async (patch: Partial<api.OverlaySettings>) => {
    const next = { ...s, ...patch };
    setS(next);
    try {
      const failed = await api.setOverlaySettings(next);
      setStatus((st) => (st ? { ...st, failedKeys: failed } : st));
    } catch (e) {
      setError(String(e));
    }
  };
  const current = leagues?.[0];
  const adminProblem = status?.gameElevated && !status.appElevated;

  return (
    <div className="page-inner overlays">
      <div className="page-head">
        <div>
          <h1>Overlays</h1>
          <p className="muted">Play in Windowed Fullscreen to see these tools over the game.</p>
        </div>
        <div className="row gap-s">
          <button className="btn" onClick={() => void api.overlayTest(SAMPLE_ITEM, "analyze")} title="Shows what the example ring changes on the open build">
            Try the item analysis
          </button>
          <button className="btn primary" onClick={() => void api.overlayTest(SAMPLE_ITEM, "price")}>
            Try the price check
          </button>
        </div>
      </div>

      {adminProblem && (
        <div className="banner error overlay-banner" role="alert">
          <span>
            Path of Exile 2 runs as administrator and this app does not: Windows will block the copy key. Restart the app as administrator (Windows asks
            to confirm), or start Steam without administrator rights.
          </span>
          <button className="btn small" onClick={() => void api.restartAsAdmin().catch((e) => setError(String(e)))}>
            Restart as administrator
          </button>
        </div>
      )}
      {status && status.failedKeys.length > 0 && (
        <div className="banner error overlay-banner" role="alert">
          <span>
            {status.failedKeys.join(" and ")} could not be used: another app already uses {status.failedKeys.length > 1 ? "them" : "it"}. Pick another key.
          </span>
        </div>
      )}

      <div className="overlay-grid">
        <section className="card overlay-card">
          <header className="overlay-head">
            <h3>Price check</h3>
            <span className="tag">Price check and item analysis</span>
          </header>
          <p className="muted small">
            Hover an item in game and press the price check key to search it on the trade site, or the analysis key to see what it changes on your
            build.
          </p>

          <h4>League and keys</h4>
          <div className="overlay-form">
            <label className="field wide">
              <span>League</span>
              <select value={s.league} onChange={(e) => void set({ league: e.target.value })}>
                <option value="">Always the current league{current ? ` (now ${current[1]})` : ""}</option>
                {(leagues ?? []).map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
              {leagueError ? (
                <span className="small neg">
                  {leagueError}{" "}
                  <button className="link" onClick={loadLeagues}>
                    Try again
                  </button>
                </span>
              ) : (
                <span className="small muted">A new league shows up here on its launch day.</span>
              )}
            </label>
            <KeyField label="Price check key" value={s.priceKey} onChange={(v) => void set({ priceKey: v })} />
            <KeyField label="Item analysis (DPS / eHP on your build)" value={s.analyzeKey} onChange={(v) => void set({ analyzeKey: v })} />
            <label className="field">
              <span>Sellers</span>
              <select value={s.status} onChange={(e) => void set({ status: e.target.value as api.OverlaySettings["status"] })}>
                <option value="online">Online only</option>
                <option value="any">Online and offline</option>
              </select>
            </label>
          </div>

          <h4>Look</h4>
          <div className="overlay-form">
            <Slider label="Size" min={0.7} max={1.5} step={0.05} value={s.scale} show={(v) => `${Math.round(v * 100)}%`} onChange={(v) => void set({ scale: v })} />
            <Slider label="Opacity" min={0.4} max={1} step={0.02} value={s.opacity} show={(v) => `${Math.round(v * 100)}%`} onChange={(v) => void set({ opacity: v })} />
            <Slider label="Width" min={320} max={640} step={10} value={s.width} show={(v) => `${v} px`} onChange={(v) => void set({ width: v })} />
            <label className="field">
              <span>Position</span>
              <select value={s.position} onChange={(e) => void set({ position: e.target.value as api.OverlaySettings["position"] })}>
                <option value="cursor">Next to the item</option>
                <option value="left">Docked left of the game</option>
                <option value="right">Docked right of the game</option>
                <option value="saved">Where I last moved it</option>
              </select>
              <span className="small muted">Drag the overlay by its title to move it; it opens there next time. Drag its bottom-right corner to change the width.</span>
            </label>
          </div>

          <h4>Behaviour</h4>
          <div className="overlay-checks">
            <label className="check">
              <input type="checkbox" checked={s.restoreClipboard} onChange={(e) => void set({ restoreClipboard: e.target.checked })} />
              Put back what was in the clipboard after the check
            </label>
            <label className="check">
              <input type="checkbox" checked={s.closeOnLeave} onChange={(e) => void set({ closeOnLeave: e.target.checked })} />
              Close the overlay when the mouse leaves it
            </label>
            <label className="check">
              Close after
              <select value={s.closeDelay ?? 3} onChange={(e) => void set({ closeDelay: Number(e.target.value) })}>
                {[0, 1, 2, 3, 5, 10].map((n) => (
                  <option key={n} value={n}>
                    {n === 0 ? "no delay" : `${n} s`}
                  </option>
                ))}
              </select>
              when the mouse leaves it or you click back in the game
            </label>
          </div>
          <p className="muted small">Click ⚙ in the overlay's corner to change its size, opacity, position and league while you play.</p>
        </section>

        <section className="card overlay-card">
          <header className="overlay-head">
            <h3>Status</h3>
          </header>
          <ul className="overlay-status">
            <StatusRow ok={!!status?.gameRunning} label={status?.gameRunning ? "Path of Exile 2 is running" : "Path of Exile 2 is not running"} />
            <StatusRow
              ok={!adminProblem}
              label={
                status?.gameElevated
                  ? status.appElevated
                    ? "Game and app run as administrator"
                    : "The game runs as administrator, the app does not"
                  : status?.appElevated
                    ? "The app runs as administrator"
                    : "Same rights for the game and the app"
              }
            />
            <StatusRow ok={(status?.failedKeys.length ?? 0) === 0} label={`Keys ${s.priceKey} and ${s.analyzeKey} ready`} />
          </ul>
          <h4>Before you play</h4>
          <ul className="overlay-notes">
            <li>
              Use <strong>Windowed Fullscreen</strong>: an overlay cannot show over exclusive fullscreen.
            </li>
            <li>One key press does one thing: copy the hovered item. The app never reads or changes the game's memory or files.</li>
            <li>The trade site limits searches per minute: when you check many items quickly, a check can wait a few seconds.</li>
          </ul>
          <h4>Other overlays planned</h4>
          <ul className="overlay-notes muted">
            <li>Build reminders: main skill setup and next passives of the open build.</li>
            <li>Atlas plan: the next nodes of your Endgame plan.</li>
          </ul>
          <p className="muted small overlay-credit">
            Designed after the open-source tools players use: Exiled Exchange 2, Awakened PoE Trade and Sidekick. Not affiliated with or endorsed by
            Grinding Gear Games.
          </p>
        </section>
      </div>
    </div>
  );
}

function StatusRow({ ok, label }: { ok: boolean; label: string }) {
  return (
    <li className={ok ? "ok" : "bad"}>
      <span className="dot" />
      {label}
    </li>
  );
}

function Slider({ label, min, max, step, value, show, onChange }: { label: string; min: number; max: number; step: number; value: number; show: (v: number) => string; onChange: (v: number) => void }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <label className="field slider-field">
      <span>
        {label} <b>{show(v)}</b>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={v}
        onChange={(e) => setV(Number(e.target.value))}
        onPointerUp={() => onChange(v)}
        onKeyUp={() => onChange(v)}
      />
    </label>
  );
}

/** Shortcut field: click, then press the key combination. */
function KeyField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const [listening, setListening] = useState(false);
  const [warn, setWarn] = useState<string | null>(null);
  return (
    <label className="field">
      <span>{label}</span>
      <input
        readOnly
        className={`key-field ${listening ? "listening" : ""}`}
        value={listening ? "Press the keys…" : value}
        onFocus={() => setListening(true)}
        onBlur={() => setListening(false)}
        onKeyDown={(e) => {
          e.preventDefault();
          if (["Control", "Alt", "Shift", "Meta", "AltGraph"].includes(e.key)) return;
          if (e.key === "Escape") return (e.target as HTMLInputElement).blur();
          const k = e.code.startsWith("Key") ? e.code.slice(3) : e.code.startsWith("Digit") ? e.code.slice(5) : e.key.length === 1 ? e.key.toUpperCase() : e.key;
          const combo = [e.ctrlKey && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift", k].filter(Boolean).join("+");
          if (RESERVED.includes(combo)) {
            setWarn(`${combo} is used by the game: pick another key.`);
            return;
          }
          if (!e.ctrlKey && !e.altKey && !/^F\d+$/.test(k)) {
            setWarn("Use Ctrl or Alt with the key (or a function key F1 to F12), so typing in game is not caught.");
            return;
          }
          setWarn(null);
          onChange(combo);
          (e.target as HTMLInputElement).blur();
        }}
      />
      {warn && <span className="small neg">{warn}</span>}
    </label>
  );
}
