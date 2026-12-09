// The in-game overlay window, two modes (one key each): price check (trade site search with the item's lines,
// each one can be ticked and its minimum changed) and item analysis (what the item changes on the open build,
// computed by the engine). Quick settings (size, opacity, position). Escape, the close button or a click back in the game hides it and gives the focus back to the game.
import { useEffect, useRef, useState } from "react";
import { listen, emit } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { openUrl } from "@tauri-apps/plugin-opener";
import * as api from "../api";
import { parseCopiedItem, toPlainCopy, type CopiedItem } from "./item";
import { buildQuery, filtersFor, indexStats, type SearchOptions, type StatFilter } from "./trade";

const RARITY_COLOR: Record<string, string> = { Normal: "#c8c8c8", Magic: "#8888ff", Rare: "#ffff77", Unique: "#af6025", Currency: "#aa9e82", Gem: "#1ba29b" };

export function OverlayApp() {
  const [settings, setSettings] = useState<api.OverlaySettings | null>(null);
  const [item, setItem] = useState<api.OverlayItemEvent | null>(null);
  const [leagues, setLeagues] = useState<[string, string][]>([]);
  const [quick, setQuick] = useState(false);
  const shownAt = useRef(0);
  const root = useRef<HTMLDivElement>(null);
  /** Mouse over the overlay: it never closes under the cursor */
  const hovered = useRef(false);
  const closeTimer = useRef(0);
  const cancelClose = () => window.clearTimeout(closeTimer.current);
  /** Closes the overlay after the delay of the settings (a mouse coming back or a new item cancels it) */
  const closeSoon = useRef(() => {});
  closeSoon.current = () => {
    cancelClose();
    const ms = Math.max(0, (settings?.closeDelay ?? 3) * 1000);
    closeTimer.current = window.setTimeout(() => {
      if (hovered.current) return;
      // Still focused: give the focus back to the game. Otherwise the user clicked elsewhere: only hide.
      if (document.hasFocus()) void api.overlayHide();
      else void getCurrentWindow().hide();
    }, ms);
  };

  useEffect(() => {
    api.overlaySettings().then(setSettings, () => {});
    api.overlayLast().then((e) => e && setItem(e), () => {});
    api.tradeLeagues().then(setLeagues, () => {});
    const subs = [
      listen<api.OverlayItemEvent>("overlay-item", (e) => {
        shownAt.current = Date.now();
        cancelClose();
        setQuick(false);
        setItem(e.payload);
      }),
      listen<api.OverlaySettings>("overlay-settings", (e) => setSettings(e.payload)),
    ];
    // A click back in the game (the overlay loses the focus) closes it, after the delay of the settings. The window's
    // own focus event is not used: on Windows it also says "lost" when a click inside moves the focus from the window
    // to its web view, which closed the overlay on the first click. The page's blur is checked again a moment later.
    let timer = 0;
    const blur = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!document.hasFocus() && Date.now() - shownAt.current > 300 && !hovered.current) closeSoon.current();
      }, 200);
    };
    const focus = () => cancelClose();
    window.addEventListener("blur", blur);
    window.addEventListener("focus", focus);
    const key = (e: KeyboardEvent) => e.key === "Escape" && void api.overlayHide();
    window.addEventListener("keydown", key);
    return () => {
      subs.forEach((p) => void p.then((f) => f()));
      window.clearTimeout(timer);
      window.removeEventListener("blur", blur);
      window.removeEventListener("focus", focus);
      window.removeEventListener("keydown", key);
      cancelClose();
    };
  }, []);

  // The window takes the height of its content (no scrolling), up to the game window's height
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    let last = 0;
    const measure = () => {
      const body = el.querySelector<HTMLElement>(".ov-body");
      const r = el.getBoundingClientRect();
      // The body scrolls only when capped; its hidden part counts, scaled like the rest (CSS zoom)
      const hidden = body && body.clientHeight ? (body.scrollHeight - body.clientHeight) * (body.getBoundingClientRect().height / body.clientHeight) : 0;
      const h = Math.ceil(r.height + hidden);
      if (Math.abs(h - last) > 1) {
        last = h;
        void api.overlayFit(h);
      }
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    el.querySelectorAll(".ov-body > *").forEach((c) => ro.observe(c));
    const mo = new MutationObserver(() => {
      el.querySelectorAll(".ov-body > *").forEach((c) => ro.observe(c));
      measure();
    });
    mo.observe(el, { childList: true, subtree: true });
    return () => {
      ro.disconnect();
      mo.disconnect();
    };
  }, [settings !== null]);

  if (!settings) return null;
  const save = (patch: Partial<api.OverlaySettings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    void api.setOverlaySettings(next);
  };
  const league = settings.league || leagues[0]?.[0] || "current league";
  const parsed = item?.text ? parseCopiedItem(item.text) : null;

  return (
    <div
      ref={root}
      className="ov"
      style={{ "--ov-alpha": settings.opacity, zoom: settings.scale } as React.CSSProperties}
      onMouseEnter={() => {
        hovered.current = true;
        cancelClose();
      }}
      onMouseLeave={() => {
        hovered.current = false;
        // Leaving it closes it with the option on, or when the game already has the focus back
        if (settings.closeOnLeave || !document.hasFocus()) closeSoon.current();
      }}
    >
      <header className="ov-head" data-tauri-drag-region>
        <span className="ov-title" data-tauri-drag-region title="Drag to move the overlay">
          {item?.mode === "analyze" ? "Item analysis" : "Price check"}
        </span>
        <span className="ov-league" data-tauri-drag-region title="Trade league (change it in the settings)">
          {league}
        </span>
        <button className={`ov-icon ${quick ? "on" : ""}`} title="Quick settings" aria-label="Quick settings" onClick={() => setQuick((v) => !v)}>
          ⚙
        </button>
        <button className="ov-icon" title="Close (Esc)" aria-label="Close" onClick={() => void api.overlayHide()}>
          ✕
        </button>
      </header>

      {quick && (
        <div className="ov-quick">
          <label>
            <span>Size</span>
            <input type="range" min={0.7} max={1.5} step={0.05} value={settings.scale} onChange={(e) => save({ scale: Number(e.target.value) })} />
            <b>{Math.round(settings.scale * 100)}%</b>
          </label>
          <label>
            <span>Opacity</span>
            <input type="range" min={0.4} max={1} step={0.02} value={settings.opacity} onChange={(e) => save({ opacity: Number(e.target.value) })} />
            <b>{Math.round(settings.opacity * 100)}%</b>
          </label>
          <label>
            <span>Position</span>
            <select value={settings.position} onChange={(e) => save({ position: e.target.value as api.OverlaySettings["position"] })}>
              <option value="cursor">Next to the item</option>
              <option value="left">Left of the game</option>
              <option value="right">Right of the game</option>
              <option value="saved">Where I last moved it</option>
            </select>
          </label>
          <label>
            <span>League</span>
            <select value={settings.league} onChange={(e) => save({ league: e.target.value })}>
              <option value="">Current league{leagues[0] ? ` (${leagues[0][1]})` : ""}</option>
              {leagues.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <button className="ov-link" onClick={() => void emit("studio:open-page", "overlays")}>
            All settings in the app
          </button>
        </div>
      )}

      <div className="ov-body">
        {item?.problem === "admin" ? (
          <div className="ov-problem">
            <strong>Path of Exile 2 runs as administrator</strong>
            <p>Windows blocks the copy key sent by an app with fewer rights. Restart PoE 2 Companion as administrator, or start Steam without administrator rights.</p>
            <button className="ov-btn" onClick={() => void api.restartAsAdmin()}>
              Restart the app as administrator
            </button>
          </div>
        ) : item?.problem === "nothing" ? (
          <div className="ov-problem">
            <strong>No item copied</strong>
            <p>Hover an item in your inventory, stash or a shop, then press {settings.priceKey}.</p>
          </div>
        ) : parsed ? (
          <>
            <div className="ov-item">
              <div className="ov-name" style={{ color: RARITY_COLOR[parsed.rarity] ?? "#ddd" }}>
                {parsed.name}
              </div>
              <div className="ov-meta">
                {parsed.base !== parsed.name && <b>{parsed.base} · </b>}
                {parsed.itemClass}
                {parsed.ilvl ? ` · item level ${parsed.ilvl}` : ""}
                {parsed.corrupted ? " · corrupted" : ""}
                {item?.test ? " · example item" : ""}
              </div>
            </div>
            {item?.mode === "analyze" ? (
              isCurrency(parsed) || isGem(parsed) ? (
                <p className="ov-muted">Only equipment can be analysed: currency and gems are not worn.</p>
              ) : (
                <Analysis key={item.text ?? ""} raw={item.text ?? ""} />
              )
            ) : isCurrency(parsed) ? (
              <CurrencyPrice key={item?.text ?? ""} item={parsed} league={settings.league || leagues[0]?.[0] || ""} />
            ) : (
              <PriceCheck key={item?.text ?? ""} item={parsed} league={settings.league || leagues[0]?.[0] || ""} status={settings.status} />
            )}
          </>
        ) : item?.text ? (
          <div className="ov-problem">
            <strong>Not an item</strong>
            <p>The clipboard held something else. Hover an item and try again.</p>
          </div>
        ) : (
          <div className="ov-problem">
            <p>
              Hover an item in game and press {settings.priceKey} for its price, or {settings.analyzeKey} for what it changes on your build.
            </p>
          </div>
        )}
      </div>
      {/* Width grip: the height follows the content */}
      <div
        className="ov-grip"
        title="Drag to change the width"
        onMouseDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          void getCurrentWindow().startResizeDragging("East");
        }}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Price check

let statsLoad: Promise<void> | null = null;
const loadStats = () => (statsLoad ??= api.tradeStats().then((d) => indexStats(d.result)));

// Names and pictures of the currencies prices are given in (trade site data, cached by the app)
let currencyLoad: Promise<Record<string, { text: string; image: string | null }>> | null = null;
const loadCurrencies = () => (currencyLoad ??= api.tradeCurrencies().catch(() => ({})));

function Currency({ id }: { id: string }) {
  const [list, setList] = useState<Record<string, { text: string; image: string | null }> | null>(null);
  useEffect(() => {
    void loadCurrencies().then(setList);
  }, []);
  const c = list?.[id];
  return c?.image ? <img className="ov-cur" src={c.image} alt={c.text} title={c.text} /> : <span className="ov-cur-name">{c?.text ?? id}</span>;
}

function ago(iso: string) {
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  return m < 60 ? `${m} min` : m < 48 * 60 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`;
}

const isCurrency = (i: CopiedItem) => /Currency/i.test(i.itemClass) || i.rarity === "Currency";
const isGem = (i: CopiedItem) => /Gem/i.test(i.itemClass) || i.rarity === "Gem";

// Currency is traded on the currency exchange, not listed like items: an item search returns barter listings
// (waystones…). Show the poe.ninja rate the Craft tab already uses, and a link to the exchange.
function CurrencyPrice({ item, league }: { item: CopiedItem; league: string }) {
  const [prices, setPrices] = useState<api.CraftPrices | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api.craftPrices().then(setPrices, (e) => setErr(String(e)));
  }, []);
  const div = prices?.divine[item.name];
  const ex = div !== undefined && prices ? div * prices.exaltedPerDivine : undefined;
  const fmtN = (v: number) => (v >= 100 ? Math.round(v).toLocaleString("en") : v >= 1 ? v.toFixed(1) : v.toPrecision(2));
  return (
    <div className="ov-price">
      {err && <p className="ov-error">{err}</p>}
      {!prices && !err && <p className="ov-muted">Reading prices…</p>}
      {prices &&
        (div === undefined ? (
          <p className="ov-muted">No poe.ninja price for {item.name}.</p>
        ) : (
          <p>
            1 {item.name} ≈ <strong>{fmtN(ex!)} exalted</strong> ({fmtN(div)} divine), poe.ninja, {prices.league}
            {prices.stale ? " (old prices: no connection)" : ""}
          </p>
        ))}
      {league && (
        <button className="ov-link" onClick={() => void openUrl(`https://www.pathofexile.com/trade2/exchange/poe2/${encodeURIComponent(league)}`)}>
          Open the currency exchange
        </button>
      )}
    </div>
  );
}

function PriceCheck({ item, league, status }: { item: CopiedItem; league: string; status: "online" | "any" }) {
  const [filters, setFilters] = useState<StatFilter[] | null>(null);
  const [opts, setOpts] = useState<SearchOptions>({ baseType: item.rarity !== "Magic", ilvl: false, corrupted: item.corrupted, status });
  const [result, setResult] = useState<api.TradeResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [changed, setChanged] = useState(false);
  const unique = item.rarity === "Unique";

  const search = async (fs: StatFilter[], o: SearchOptions) => {
    if (!league) return setErr("No trade league yet: check the connection, or pick one in the settings.");
    setBusy(true);
    setErr(null);
    setChanged(false);
    try {
      setResult(await api.tradeSearch(league, buildQuery(item, fs, o)));
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy(false);
    }
  };
  // The key press is the action: read the lines, then search once with the defaults
  useEffect(() => {
    void loadStats()
      .catch(() => {})
      .then(() => {
        const fs = filtersFor(item);
        setFilters(fs);
        void search(fs, opts);
      });
    void loadCurrencies();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const set = (i: number, patch: Partial<StatFilter>) => {
    setFilters((fs) => fs!.map((f, j) => (j === i ? { ...f, ...patch } : f)));
    setChanged(true);
  };
  const setOpt = (patch: Partial<SearchOptions>) => {
    setOpts((o) => ({ ...o, ...patch }));
    setChanged(true);
  };
  const round = (v: number) => (Math.abs(v) >= 10 ? Math.floor(v) : Math.floor(v * 10) / 10);
  if (!filters) return <p className="ov-muted">Reading the item…</p>;
  return (
    <div className="ov-price">
      {filters.length > 0 && (
        <ul className="ov-filters">
          {filters.map((f, i) => (
            <li key={i} className={f.id ? (f.on ? "on" : "") : "off"} title={f.id ? "" : "The trade site has no filter for this line"}>
              <input type="checkbox" checked={f.on} disabled={!f.id} aria-label={`Search on: ${f.line}`} onChange={(e) => set(i, { on: e.target.checked })} />
              {f.tier !== undefined ? (
                <button
                  className={`ov-tier t${Math.min(f.tier, 5)}`}
                  disabled={!f.id || f.tierMin === undefined}
                  title={
                    f.tierMin !== undefined
                      ? `${f.slot ?? "Affix"} tier ${f.tier}: rolls ${round(f.tierMin)} to ${round(f.tierMax!)}. Click to search this tier (minimum ${round(f.tierMin)})`
                      : `${f.slot ?? "Affix"} tier ${f.tier}`
                  }
                  onClick={() => set(i, { on: true, min: round(f.tierMin!) })}
                >
                  T{f.tier}
                </button>
              ) : (
                <span className="ov-tier none">{f.kind === "implicit" ? "imp" : f.kind === "rune" ? "rune" : ""}</span>
              )}
              <span className="ov-line" onClick={() => f.id && set(i, { on: !f.on })}>
                {f.line}
              </span>
              {f.id && f.min !== undefined && (
                <input
                  className="ov-min"
                  type="number"
                  value={f.min}
                  aria-label="Minimum"
                  title="Minimum value searched"
                  onChange={(e) => set(i, { min: e.target.value === "" ? undefined : Number(e.target.value), on: true })}
                />
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="ov-opts">
        {!unique && item.rarity !== "Magic" && (
          <label>
            <input type="checkbox" checked={opts.baseType} onChange={(e) => setOpt({ baseType: e.target.checked })} /> Same base
          </label>
        )}
        {item.ilvl && !unique && (
          <label>
            <input type="checkbox" checked={opts.ilvl} onChange={(e) => setOpt({ ilvl: e.target.checked })} /> ilvl {item.ilvl}+
          </label>
        )}
        <label>
          <input type="checkbox" checked={opts.corrupted} onChange={(e) => setOpt({ corrupted: e.target.checked })} /> Corrupted
        </label>
        <button className={`ov-btn ${changed ? "" : "quiet"}`} disabled={busy} onClick={() => void search(filters, opts)}>
          {busy ? "Searching…" : "Search"}
        </button>
      </div>
      {err && <p className="ov-error">{err}</p>}
      {result && (
        <div className="ov-results">
          <div className="ov-price-title">
            <span>{result.total ? `${result.total.toLocaleString("en-GB")} listed` : "Nothing listed"}</span>
            {result.id && (
              <button className="ov-link" onClick={() => void openUrl(result.url)}>
                Open on the trade site
              </button>
            )}
          </div>
          {result.listings.length > 0 && (
            <ol className="ov-listings">
              {result.listings.map((l, i) => (
                <li key={i} title={`${l.account.replace(/#\d+$/, "")}, listed ${ago(l.indexed)} ago`}>
                  <b>{l.amount}</b>
                  <Currency id={l.currency} />
                  <span className="ov-muted">{ago(l.indexed)}</span>
                </li>
              ))}
            </ol>
          )}
          {result.total === 0 && <p className="ov-error ov-small">No item found with these stats: untick a line or lower a minimum.</p>}
          {result.total > 0 && result.total < 5 && <p className="ov-muted ov-small">Few listings: untick a line or lower a minimum to compare.</p>}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Item analysis

const fmtStat = (key: string, v: number) =>
  /Resist$/.test(key)
    ? `${Math.round(v)}%`
    : key === "EffectiveMovementSpeedMod"
      ? `${Math.round(v * 100)}%`
      : Math.abs(v) >= 1000
        ? Math.round(v).toLocaleString("en-GB")
        : `${Math.round(v * 10) / 10}`;

type CompareSlot = api.ItemCompare["slots"][number];
const pctOf = (s: CompareSlot, key: string) => {
  const t = s.stats.find((x) => x.key === key);
  if (!t) return 0;
  return t.before ? ((t.after - t.before) / Math.abs(t.before)) * 100 : t.after > 0 ? 100 : 0;
};
/** Better / Worse / Trade-off from the damage and eHP changes; Careful first when the item breaks a limit. */
function verdictOf(s: CompareSlot) {
  const dps = s.stats.some((t) => t.key === "fullDps") ? pctOf(s, "fullDps") : pctOf(s, "mainDps");
  const ehp = pctOf(s, "ehp");
  const base = { dps, ehp, score: dps + ehp };
  if (s.warnings?.length) return { ...base, label: "Careful", cls: "warn", score: base.score - 1000 };
  const up = dps > 0.5 || ehp > 0.5;
  const down = dps < -0.5 || ehp < -0.5;
  if (up && !down) return { ...base, label: "Better", cls: "pos" };
  if (down && !up) return { ...base, label: "Worse", cls: "neg" };
  if (up && down) return { ...base, label: "Trade-off", cls: "mixed" };
  return { ...base, label: "About the same", cls: "same" };
}
const warnText = (w: api.HardWarning) =>
  w.kind === "resist"
    ? `${w.stat} drops by ${w.short}%, to ${Math.round(w.value)}% (under its cap)`
    : w.kind === "attribute"
      ? `${Math.ceil(w.short)} ${w.stat} short of a requirement`
      : `Reservations exceed your Spirit by ${Math.ceil(w.short)}`;
const signed = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)}%`;

function Analysis({ raw }: { raw: string }) {
  const [res, setRes] = useState<api.ItemCompare | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [equipped, setEquipped] = useState<string | null>(null);
  useEffect(() => {
    api.itemCompare(toPlainCopy(raw)).then(setRes, (e) => setErr(/no build|nil value/i.test(String(e)) ? "Open a build in the app first: the item is compared with it." : String(e)));
  }, [raw]);
  if (err) return <p className="ov-error">{err}</p>;
  if (!res) return <p className="ov-muted">The engine compares it with your build…</p>;
  if (!res.slots.length) return <p className="ov-muted">This item does not fit any slot of the open build.</p>;
  // Best slot first (a ring is tried in both ring slots)
  const slots = res.slots.map((s) => ({ s, v: verdictOf(s) })).sort((a, b) => b.v.score - a.v.score);
  const top = slots[0];
  const equip = (slot: string) => {
    void emit("studio:equip", { raw: toPlainCopy(raw), slot });
    setEquipped(slot);
  };
  return (
    <div className="ov-analysis">
      <div className={`ov-verdict ${top.v.cls}`}>
        <strong>{top.v.label}</strong>
        <span>
          {slots.length > 1 ? `Best in ${top.s.slot}. ` : ""}
          {top.s.stats.some((t) => t.key === "fullDps" || t.key === "mainDps") ? `DPS ${signed(top.v.dps)}, ` : ""}eHP {signed(top.v.ehp)}
        </span>
      </div>
      {slots.map(({ s, v }) => (
        <div key={s.slot} className="ov-slot">
          <div className="ov-price-title">
            In {s.slot}
            <span className={`ov-chip ${v.cls}`}>{v.label}</span>
            <span className="ov-muted">{s.current ? `instead of ${s.current}` : "empty slot"}</span>
          </div>
          {s.warnings?.length > 0 && (
            <ul className="ov-warnings">
              {s.warnings.map((w) => (
                <li key={w.stat}>{warnText(w)}</li>
              ))}
            </ul>
          )}
          {s.stats.length === 0 ? (
            <p className="ov-muted">No change on the main stats.</p>
          ) : (
            <table className="ov-deltas">
              <tbody>
                {s.stats.map((t) => {
                  const d = t.after - t.before;
                  const pct = t.before ? (d / Math.abs(t.before)) * 100 : 0;
                  const big = ["fullDps", "mainDps", "ehp"].includes(t.key);
                  return (
                    <tr key={t.key} className={big ? "big" : ""}>
                      <th>{t.label}</th>
                      <td className={d > 0 ? "pos" : "neg"}>
                        {d > 0 ? "+" : "−"}
                        {fmtStat(t.key, Math.abs(d))}
                        {big && t.before ? ` (${pct > 0 ? "+" : "−"}${Math.abs(pct).toFixed(1)}%)` : ""}
                      </td>
                      <td className="ov-muted">{fmtStat(t.key, t.after)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          <button className="ov-btn ov-equip" disabled={equipped === s.slot} onClick={() => equip(s.slot)} title="Put this item in that slot of the build open in the app (Ctrl+Z there undoes it)">
            {equipped === s.slot ? "Equipped in your build" : `Equip in ${s.slot}`}
          </button>
        </div>
      ))}
      <p className="ov-muted ov-small">With this item in place of the one in that slot.</p>
    </div>
  );
}
