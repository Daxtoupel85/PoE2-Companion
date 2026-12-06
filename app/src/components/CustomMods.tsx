// Config tab: stat lines typed by hand, as in Path of Building's "Custom Modifiers". Lines go in groups that can be
// switched on and off; each line is checked as you type (does PoB understand it?), the group is applied once you
// stop typing, and the engine shows what each group gives.
import { useEffect, useRef, useState } from "react";
import * as api from "../api";
import { useStore } from "../store";
import { Deltas } from "./SlotFocus";

type Draft = { title: string; enabled: boolean; text: string };
const strip = (g: Draft): Draft => ({ title: g.title, enabled: g.enabled, text: g.text });
const same = (a: Draft[], b: Draft[]) => JSON.stringify(a.map(strip)) === JSON.stringify(b.map(strip));

const APPLY_DELAY = 700;
const CHECK_DELAY = 200;

export function CustomMods() {
  const store = useStore();
  const [server, setServer] = useState<api.CustomModGroup[] | null>(null);
  const [draft, setDraft] = useState<Draft[]>([]);
  const [checked, setChecked] = useState<Record<number, api.ModLineStatus[]>>({});
  const [err, setErr] = useState<string | null>(null);
  // What was last sent to the engine: a reload that matches it keeps the text being typed
  const sent = useRef<Draft[] | null>(null);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const applyTimer = useRef(0);
  const checkTimers = useRef<Record<number, number>>({});

  useEffect(() => {
    let live = true;
    api.customMods().then(
      (r) => {
        if (!live) return;
        setServer(r.groups);
        setErr(null);
        const fromEngine = r.groups.map(strip);
        // Changed elsewhere (undo, another config set, a build loaded): show the engine's groups
        if (!sent.current || !same(fromEngine, sent.current)) {
          if (!same(fromEngine, draftRef.current)) {
            setDraft(fromEngine);
            setChecked({});
          }
          sent.current = fromEngine;
        }
      },
      (e) => live && setErr(String(e)),
    );
    return () => {
      live = false;
    };
  }, [store.version]);

  useEffect(() => () => window.clearTimeout(applyTimer.current), []);

  const apply = (next: Draft[], delay = APPLY_DELAY) => {
    window.clearTimeout(applyTimer.current);
    applyTimer.current = window.setTimeout(() => {
      if (sent.current && same(next, sent.current)) return;
      sent.current = next.map(strip);
      void store.mutate("Applying custom modifiers…", () => api.setCustomMods(next));
    }, delay);
  };
  const change = (i: number, patch: Partial<Draft>, delay?: number) => {
    const next = draft.map((g, k) => (k === i ? { ...g, ...patch } : g));
    setDraft(next);
    apply(next, delay);
    if (patch.text !== undefined) {
      window.clearTimeout(checkTimers.current[i]);
      const text = patch.text;
      checkTimers.current[i] = window.setTimeout(() => {
        api.checkModLines(text).then((r) => setChecked((c) => ({ ...c, [i]: r.lines })), () => {});
      }, CHECK_DELAY);
    }
  };
  const add = () => {
    const next = [...draft, { title: `Group ${draft.length + 1}`, enabled: true, text: "" }];
    setDraft(next);
    apply(next, 0);
  };
  const remove = (i: number) => {
    const next = draft.filter((_, k) => k !== i);
    const kept = next.length ? next : [{ title: "Default", enabled: true, text: "" }];
    setDraft(kept);
    setChecked({});
    apply(kept, 0);
  };

  if (err) return <p className="neg small">{err}</p>;
  if (!server) return <p className="muted small">Loading…</p>;

  return (
    <div className="custom-mods">
      <p className="muted small custom-mods-intro">
        Type stat lines as they read in game, one per line.
      </p>
      {draft.map((g, i) => {
        const lines = checked[i] ?? server[i]?.lines ?? [];
        const bad = lines.filter((l) => !l.ok);
        const good = lines.length - bad.length;
        const s = server[i];
        const fresh = s && s.text === g.text && s.enabled === g.enabled;
        return (
          <div key={i} className={`custom-group ${g.enabled ? "" : "off"}`}>
            <div className="custom-group-head">
              <input
                type="checkbox"
                checked={g.enabled}
                onChange={(e) => change(i, { enabled: e.target.checked }, 0)}
                aria-label={`Apply ${g.title}`}
                title={g.enabled ? "Applied: untick to try the build without these lines" : "Not applied: tick to apply these lines"}
              />
              <input className="custom-group-title" value={g.title} onChange={(e) => change(i, { title: e.target.value })} aria-label="Group name" />
              <span className="grow" />
              {fresh && s.with && s.without && (
                <span className="custom-group-gain" title={g.enabled ? "What these lines give the build" : "What these lines would give if applied"}>
                  <Deltas before={s.without} after={s.with} />
                </span>
              )}
              {(draft.length > 1 || g.text) && (
                <button className="icon-btn" onClick={() => remove(i)} title="Delete this group" aria-label={`Delete ${g.title}`}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
                    <path d="M6 6l12 12M18 6 6 18" />
                  </svg>
                </button>
              )}
            </div>
            <textarea
              className="custom-group-text"
              value={g.text}
              onChange={(e) => change(i, { text: e.target.value })}
              onBlur={() => apply(draftRef.current, 0)}
              rows={Math.min(14, Math.max(3, g.text.split("\n").length + 1))}
              spellCheck={false}
              placeholder={"20% increased Spell Damage\n+30 to maximum Life\nEnemies you Shock take 10% increased Damage"}
              aria-label={`Stat lines of ${g.title}`}
            />
            {lines.length > 0 && (
              <div className="custom-group-status small">
                {good > 0 && (
                  <span className="pos">
                    {good} line{good > 1 ? "s" : ""} understood
                  </span>
                )}
                {bad.length > 0 && (
                  <div className="custom-bad">
                    <span className="neg">Not understood, left out:</span>
                    <ul>
                      {bad.map((l, k) => (
                        <li key={k}>{l.text}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
      <button className="btn small" onClick={add}>
        Add a group
      </button>
    </div>
  );
}
