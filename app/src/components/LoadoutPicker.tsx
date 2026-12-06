// Loadouts as in PoB: a loadout groups the tree, item set, gem set and configuration
// that share the same name. Picking a loadout switches all four at once; "New loadout" copies the active loadout.
import { useState } from "react";
import * as api from "../api";
import { usePageData } from "../hooks";
import { useStore } from "../store";
import { Popover } from "./BuildPicker";
import { IconChevron } from "./icons";

/** Loadouts of the open build, shared by every user (one engine call per build change). */
export function useLoadouts() {
  return usePageData(api.getLoadouts).data;
}

export function LoadoutPicker() {
  const store = useStore();
  const data = useLoadouts();
  const [name, setName] = useState("");
  if (!data) return null;
  const active = data.active ?? data.loadouts[0] ?? "Default";
  return (
    <Popover
      className="loadout"
      button={(isOpen, toggle) => (
        <button className={`chip-btn ${isOpen ? "open" : ""}`} onClick={toggle} title="Loadout: tree, items, skills and config sets with the same name">
          <span className="chip-label">Loadout</span>
          <span className="chip-value">{active}</span>
          <IconChevron />
        </button>
      )}
    >
      {(close) => (
        <div className="loadout-menu">
          <ul className="menu-list">
            {data.loadouts.map((l) => (
              <li key={l}>
                <button
                  className={`menu-row ${l === active ? "active" : ""}`}
                  onClick={() => {
                    close();
                    if (l !== active) void store.mutate(`Switching to ${l}…`, () => api.setLoadout({ name: l }));
                  }}
                >
                  <span className="menu-row-title">{l}</span>
                </button>
              </li>
            ))}
          </ul>
          <form
            className="code-form"
            onSubmit={(e) => {
              e.preventDefault();
              const n = name.trim();
              if (!n) return;
              close();
              setName("");
              void store.mutate(`Creating ${n}…`, () => api.setLoadout({ new: n, copy: true, from: active }));
            }}
          >
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="New loadout (copy of current)" aria-label="New loadout name" />
            <button className="btn small" type="submit" disabled={!name.trim()}>
              Create
            </button>
          </form>
          <p className="muted small menu-hint">A loadout switches the tree, item set, skill set and config together. Each tab also has its own set picker.</p>
        </div>
      )}
    </Popover>
  );
}

/** Set picker for a tab (tree, gems, configuration): list + creation by copy. */
export function SetPicker({ kind, label }: { kind: "tree" | "skills" | "config"; label: string }) {
  const store = useStore();
  const data = useLoadouts();
  const [name, setName] = useState("");
  if (!data) return null;
  const list = kind === "tree" ? data.trees : kind === "skills" ? data.skills : data.configs;
  const active = list.find((s) => s.active) ?? list[0];
  return (
    <Popover
      className="set-picker"
      button={(isOpen, toggle) => (
        <button className={`chip-btn ${isOpen ? "open" : ""}`} onClick={toggle}>
          <span className="chip-label">{label}</span>
          <span className="chip-value">{active?.title ?? "Default"}</span>
          <IconChevron />
        </button>
      )}
    >
      {(close) => (
        <div className="loadout-menu">
          <ul className="menu-list">
            {list.map((s) => (
              <li key={s.id}>
                <button
                  className={`menu-row ${s.active ? "active" : ""}`}
                  onClick={() => {
                    close();
                    if (!s.active) void store.mutate(`Switching ${label.toLowerCase()}…`, () => api.setSet(kind, { id: s.id }));
                  }}
                >
                  <span className="menu-row-title">{s.title}</span>
                </button>
              </li>
            ))}
          </ul>
          <form
            className="code-form"
            onSubmit={(e) => {
              e.preventDefault();
              const n = name.trim();
              if (!n) return;
              close();
              setName("");
              void store.mutate(`Creating ${n}…`, () => api.setSet(kind, { new: n }));
            }}
          >
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder={`New ${label.toLowerCase()} (copy)`} aria-label={`New ${label} name`} />
            <button className="btn small" type="submit" disabled={!name.trim()}>
              Create
            </button>
          </form>
        </div>
      )}
    </Popover>
  );
}
