import { useCallback, useEffect, useState } from "react";
import { useStore } from "./store";
import * as api from "./api";

// Page data is shared between pages and kept until the build changes (store.version): switching tabs shows the
// data at once, and two pages asking for the same thing at the same time make a single engine call.
type Entry = { version: number; promise: Promise<unknown>; value?: unknown; done: boolean };
const shared = new Map<unknown, Entry>();

function sharedFetch<T>(key: unknown, version: number, fetcher: () => Promise<T>): Entry {
  const hit = shared.get(key);
  if (hit && hit.version === version) return hit;
  const entry: Entry = { version, promise: Promise.resolve(), done: false };
  entry.promise = fetcher().then(
    (v) => {
      entry.value = v;
      entry.done = true;
      return v;
    },
    (e) => {
      shared.delete(key);
      throw e;
    },
  );
  shared.set(key, entry);
  return entry;
}

/** Replaces the shared value of `key` for this build version (after a change made without a recalculation). */
export function setShared<T>(key: unknown, version: number, value: T) {
  shared.set(key, { version, promise: Promise.resolve(value), value, done: true });
  window.dispatchEvent(new CustomEvent("studio:shared", { detail: key }));
}

/**
 * Loads a page's data from the engine and reloads it on every build change (store.version).
 * Without `deps`, the fetcher itself is the cache key (use the api function directly, e.g. `api.getItems`).
 */
export function usePageData<T>(fetcher: () => Promise<T>, deps?: unknown[]) {
  const { version, overview } = useStore();
  const cacheable = deps === undefined;
  const cachedNow = () => {
    const hit = cacheable ? shared.get(fetcher) : undefined;
    return hit && hit.version === version && hit.done ? (hit.value as T) : null;
  };
  const [data, setData] = useState<T | null>(cachedNow);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    if (!overview) return;
    setLoading(true);
    try {
      const v = cacheable ? ((await sharedFetch(fetcher, version, fetcher).promise) as T) : await fetcher();
      setData(v);
      setError(null);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overview, version, ...(deps ?? [])]);

  useEffect(() => {
    void load();
  }, [load]);

  // Value replaced by setShared (another page changed it)
  useEffect(() => {
    if (!cacheable) return;
    const on = (e: Event) => {
      if ((e as CustomEvent).detail !== fetcher) return;
      const hit = shared.get(fetcher);
      if (hit?.done) setData(hit.value as T);
    };
    window.addEventListener("studio:shared", on);
    return () => window.removeEventListener("studio:shared", on);
  }, [fetcher, cacheable]);

  // After a change made outside `mutate` (same build version): forget the shared value and ask the engine again
  const reload = useCallback(() => {
    if (cacheable) shared.delete(fetcher);
    return load();
  }, [cacheable, fetcher, load]);

  return { data, error, loading, reload };
}

// ---------------------------------------------------------------------------
// DPS of each skill group, asked group by group so the engine stays free for other calls in between.
// Results arrive progressively and are kept until the build changes.

type DpsRow = { index: number; dps?: number; full?: number };
// `stale`: the previous build version's numbers, shown until the new ones arrive (a change of weapon set, a gem
// level… must not make every DPS bar vanish and the cards shrink for a moment).
let dpsState: { version: number; rows: DpsRow[]; stale: DpsRow[]; done: boolean; listeners: Set<() => void> } | null = null;

function startSkillDps(version: number) {
  const prev = dpsState ? (dpsState.done ? dpsState.rows : merged(dpsState)) : [];
  const st = { version, rows: [] as DpsRow[], stale: prev, done: false, listeners: dpsState?.listeners ?? new Set<() => void>() };
  dpsState = st;
  void (async () => {
    try {
      const skills = (await sharedFetch(api.getSkills, version, api.getSkills).promise) as Awaited<ReturnType<typeof api.getSkills>>;
      // Main group first: it is the one people look at.
      const order = skills.groups.map((g) => g.index).sort((a, b) => (a === skills.main.group ? -1 : b === skills.main.group ? 1 : a - b));
      for (const index of order) {
        if (dpsState !== st) return;
        const r = await api.skillDps(index);
        if (dpsState !== st) return;
        st.rows = [...st.rows, ...r];
        st.listeners.forEach((l) => l());
      }
    } catch {
      /* engine error: keep what we have */
    }
    st.done = true;
    st.listeners.forEach((l) => l());
  })();
}

/** Rows known so far, completed with the previous version's numbers for the groups not measured yet. */
function merged(st: NonNullable<typeof dpsState>): DpsRow[] {
  if (st.done || !st.stale.length) return st.rows;
  const have = new Set(st.rows.map((r) => r.index));
  return [...st.rows, ...st.stale.filter((r) => !have.has(r.index))];
}

/** DPS of every skill group (engine numbers), filled in group by group. `null` until the first group is known
 * (after a build change, the previous numbers stand in until the new ones arrive). */
export function useSkillDps(): DpsRow[] | null {
  const { version, overview } = useStore();
  const [, tick] = useState(0);
  useEffect(() => {
    if (!overview) return;
    if (!dpsState || dpsState.version !== version) startSkillDps(version);
    const l = () => tick((n) => n + 1);
    dpsState!.listeners.add(l);
    return () => {
      dpsState?.listeners.delete(l);
    };
  }, [version, overview]);
  if (!dpsState) return null;
  // Version bumped but the effect has not run yet: the numbers in hand still stand in
  if (dpsState.version !== version) return dpsState.done ? dpsState.rows : merged(dpsState).length ? merged(dpsState) : null;
  const rows = merged(dpsState);
  return rows.length || dpsState.done ? rows : null;
}

/** Formats a number for display. */
export function fmt(v: number, digits = 0): string {
  return v.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: digits });
}
