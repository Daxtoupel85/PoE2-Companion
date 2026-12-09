// Global state: loaded build, overview, and a "version number" that changes on
// every build change so that pages reload their data.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { listen } from "@tauri-apps/api/event";
import * as api from "./api";
import { readGameStages } from "./gameBuild";
import { confirmAction } from "./components/ui";

export type EngineStatus = "loading" | "ready" | "error";

/** A build tab, like a browser tab. Only the active tab's build is loaded in the engine; the others are put aside
 * in it (studio.lua tabPark) and loaded back when picked. An empty tab shows the welcome screen. */
export interface BuildTab {
  id: string;
  title: string;
  sub: string;
  path: string | null;
  dirty: boolean;
  empty: boolean;
  /** The file changed on disk while the tab was put aside (and had nothing unsaved): reloaded when picked. */
  stale?: boolean;
}

let tabSeq = 0;
const newTabId = () => `t${Date.now().toString(36)}${(tabSeq++).toString(36)}`;
const emptyTab = (): BuildTab => ({ id: newTabId(), title: "New tab", sub: "", path: null, dirty: false, empty: true });

interface Store {
  engine: EngineStatus;
  engineError: string | null;
  /** Displayed .xml file (null: build pasted from a code, or demo build). */
  path: string | null;
  overview: api.Overview | null;
  /** Incremented on every build change: pages use it to refresh. */
  version: number;
  busy: string | null;
  error: string | null;
  /** Short confirmation message (saved, copied…). */
  notice: string | null;
  dirty: boolean;
  /** PoB builds and builds from the app folder. */
  builds: api.BuildFile[];
  buildsDir: string;
  appBuilds: api.BuildFile[];
  appDir: string;
  appFolders: string[];
  openFile: (path: string) => Promise<void>;
  openCode: (code: string) => Promise<void>;
  /** Loads the demo build (Stormweaver Sorceress). */
  openDemo: () => Promise<void>;
  /** Blank build (level 1, nothing allocated or equipped) */
  openBlank: (opts?: api.NewBuildOptions) => Promise<void>;
  /** Runs a build change, then refreshes everything. */
  mutate: <T>(label: string, action: () => Promise<T>) => Promise<T | undefined>;
  /** The build changed in a way that needs no recalculation (notes): only marks it unsaved. */
  markDirty: () => void;
  /** Undo / redo history of the open build */
  history: api.History;
  undo: () => Promise<void>;
  redo: () => Promise<void>;
  /** Saves to the open file; returns false if there is none ("Save as" is needed). */
  save: () => Promise<boolean>;
  saveAs: (folder: string, name: string) => Promise<void>;
  createFolder: (folder: string) => Promise<void>;
  exportCode: () => Promise<void>;
  refreshBuilds: () => Promise<void>;
  /** Build tabs (the main window only: the split view's second build has none). */
  tabs: BuildTab[];
  activeTab: string;
  switchTab: (id: string) => Promise<void>;
  closeTab: (id: string) => Promise<void>;
  newTab: () => Promise<void>;
  /** A tab's build changed outside the store (edited in the split view): marks it unsaved. */
  markTabDirty: (id: string) => void;
  clearError: () => void;
  setError: (msg: string) => void;
  notify: (msg: string) => void;
}

declare global {
  interface Window {
    /** Set by the split view while it shows another tab's build: it hands that build back before tabs change. */
    __beforeTabSwitch?: (from: string, to: string) => Promise<void>;
    __beforeTabClose?: (id: string) => Promise<void>;
  }
}

const Ctx = createContext<Store | null>(null);

export function useStore(): Store {
  const s = useContext(Ctx);
  if (!s) throw new Error("StoreProvider missing");
  return s;
}

function samePath(a: string, b: string) {
  return a.replace(/\//g, "\\").toLowerCase() === b.replace(/\//g, "\\").toLowerCase();
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [engine, setEngine] = useState<EngineStatus>("loading");
  const [engineError, setEngineError] = useState<string | null>(null);
  const [path, setPath] = useState<string | null>(null);
  const [overview, setOverview] = useState<api.Overview | null>(null);
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [history, setHistory] = useState<api.History>({ undo: 0, redo: 0 });
  const [lists, setLists] = useState<api.BuildLists>({ dir: "", builds: [], appDir: "", appBuilds: [], appFolders: [] });
  const [tabs, setTabsState] = useState<BuildTab[]>(() => [emptyTab()]);
  const [activeTab, setActiveState] = useState(() => tabs[0].id);
  const tabsRef = useRef(tabs);
  const activeRef = useRef(activeTab);
  const setTabs = (f: (t: BuildTab[]) => BuildTab[]) => {
    tabsRef.current = f(tabsRef.current);
    setTabsState(tabsRef.current);
  };
  const setActive = (id: string) => {
    activeRef.current = id;
    setActiveState(id);
  };
  const patchTab = (id: string, patch: Partial<BuildTab>) => setTabs((ts) => ts.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  const pathRef = useRef<string | null>(null);
  const dirtyRef = useRef(false);
  const noticeTimer = useRef(0);
  /** Ignores the file event caused by our own save. */
  const savedAt = useRef(0);

  const notify = useCallback((msg: string) => {
    setNotice(msg);
    window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(null), 2600);
  }, []);

  const refreshOverview = useCallback(async () => {
    const o = await api.getOverview();
    setOverview(o);
    setVersion((v) => v + 1);
    patchTab(activeRef.current, {
      title: o.name || "Unnamed build",
      sub: `Level ${o.level} ${o.ascendancy ?? o.className}`,
      empty: false,
    });
  }, []);

  const guarded = useCallback(async <T,>(label: string, action: () => Promise<T>) => {
    setBusy(label);
    setError(null);
    try {
      return await action();
    } catch (e) {
      setError(String(e));
      return undefined;
    } finally {
      setBusy(null);
    }
  }, []);

  const setClean = (p: string | null, isDirty: boolean) => {
    pathRef.current = p;
    setPath(p);
    dirtyRef.current = isDirty;
    setDirty(isDirty);
    patchTab(activeRef.current, { path: p, dirty: isDirty, stale: false });
  };

  /** The open build, put aside in the engine under the active tab's id (nothing to do for an empty tab). */
  const parkActive = async () => {
    const cur = tabsRef.current.find((t) => t.id === activeRef.current);
    if (cur && !cur.empty) {
      await api.tabPark(cur.id);
      patchTab(cur.id, { dirty: dirtyRef.current, path: pathRef.current });
    }
  };

  /** Where a build being opened goes: the active tab if it is empty (or `inPlace`), else a new tab after it. Runs
   * `load`; if it fails, the tab that was showing comes back. */
  const intoTab = async (load: () => Promise<void>, inPlace = false) => {
    const cur = tabsRef.current.find((t) => t.id === activeRef.current);
    if (inPlace || !cur || cur.empty) return load();
    await window.__beforeTabSwitch?.(cur.id, "");
    await parkActive();
    const t = emptyTab();
    setTabs((ts) => {
      const i = ts.findIndex((x) => x.id === cur.id);
      return [...ts.slice(0, i + 1), t, ...ts.slice(i + 1)];
    });
    setActive(t.id);
    try {
      await load();
    } catch (e) {
      setTabs((ts) => ts.filter((x) => x.id !== t.id));
      setActive(cur.id);
      setHistory(await api.tabActivate(cur.id));
      pathRef.current = cur.path;
      setPath(cur.path);
      dirtyRef.current = cur.dirty;
      setDirty(cur.dirty);
      await refreshOverview();
      throw e;
    }
  };

  /** A tab already showing this file, if any. */
  const tabOf = (p: string) => tabsRef.current.find((t) => t.path && samePath(t.path, p));

  const openFile = useCallback(
    async (p: string, inPlace = false) => {
      // A build from the game's build planner (.build, or a zip of them: one loadout per stage)
      if (/.(build|zip)$/i.test(p)) {
        await guarded("Importing the game build…", () =>
          intoTab(async () => {
            const { name, stages } = await readGameStages(p);
            await api.importGameBuild(name, stages);
            setClean(null, true);
            setHistory(await api.historyReset());
            await refreshOverview();
          }, inPlace),
        );
        return;
      }
      const open = !inPlace && tabOf(p);
      if (open) {
        if (open.id !== activeRef.current) await switchTabRef.current(open.id);
        return;
      }
      await guarded("Loading build…", () =>
        intoTab(async () => {
          await api.loadBuildFile(p);
          setClean(p, false);
          setHistory(await api.historyReset());
          await refreshOverview();
        }, inPlace),
      );
    },
    [guarded, refreshOverview],
  );

  const openCode = useCallback(
    async (code: string) => {
      await guarded(/^https?:\/\//.test(code.trim()) ? "Downloading the build…" : "Importing build code…", () =>
        intoTab(async () => {
          await api.loadBuildCode(code);
          setClean(null, true);
          setHistory(await api.historyReset());
          await refreshOverview();
        }),
      );
    },
    [guarded, refreshOverview],
  );

  const openBlank = useCallback(async (opts?: api.NewBuildOptions) => {
    await guarded("Creating a new build…", () =>
      intoTab(async () => {
        await api.newBlankBuild(opts);
        setClean(null, false);
        setHistory(await api.historyReset());
        await refreshOverview();
      }),
    );
  }, [guarded, refreshOverview]);

  const openDemo = useCallback(async () => {
    await guarded("Creating the demo build…", () =>
      intoTab(async () => {
        await api.loadDemo();
        setClean(null, false);
        setHistory(await api.historyReset());
        await refreshOverview();
      }),
    );
  }, [guarded, refreshOverview]);

  /** The build changed: unsaved here, on its tab, and (split view's second build) in the main window. */
  const setDirtyEverywhere = () => {
    dirtyRef.current = true;
    setDirty(true);
    patchTab(activeRef.current, { dirty: true });
    if (api.ENGINE_ID) window.parent.postMessage({ type: "pane-dirty" }, "*");
  };

  const mutate = useCallback(
    async <T,>(label: string, action: () => Promise<T>) =>
      guarded(label, async () => {
        // Copy of the build before the change, for Ctrl+Z
        const h = await api.snapshot(label.replace(/…$/, ""));
        let r: T;
        try {
          r = await action();
        } catch (e) {
          setHistory(await api.snapshotDrop().catch(() => ({ undo: 0, redo: 0 })));
          throw e;
        }
        setHistory(h);
        setDirtyEverywhere();
        await refreshOverview();
        return r;
      }),
    [guarded, refreshOverview],
  );

  const step = useCallback(
    async (dir: "undo" | "redo") =>
      guarded(dir === "undo" ? "Undoing…" : "Redoing…", async () => {
        setHistory(await (dir === "undo" ? api.undo() : api.redo()));
        setDirtyEverywhere();
        await refreshOverview();
      }),
    [guarded, refreshOverview],
  );
  const undo = useCallback(async () => {
    if (history.undo > 0) await step("undo");
  }, [history.undo, step]);
  const redo = useCallback(async () => {
    if (history.redo > 0) await step("redo");
  }, [history.redo, step]);

  const markDirty = useCallback(() => setDirtyEverywhere(), []);

  const refreshBuilds = useCallback(async () => {
    setLists(await api.listBuilds());
  }, []);

  const save = useCallback(async () => {
    const p = pathRef.current;
    if (!p) return false;
    // True only once the file is written (a failed save shows its error and returns false)
    let ok = false;
    await guarded("Saving…", async () => {
      savedAt.current = Date.now();
      await api.saveBuild(p);
      dirtyRef.current = false;
      setDirty(false);
      patchTab(activeRef.current, { dirty: false });
      notify("Build saved");
      ok = true;
    });
    return ok;
  }, [guarded, notify]);

  const saveAs = useCallback(
    async (folder: string, name: string) => {
      await guarded("Saving…", async () => {
        savedAt.current = Date.now();
        const p = await api.saveBuildAs(folder, name);
        setClean(p, false);
        await refreshBuilds();
        notify(`Saved to ${folder ? folder + "/" : ""}${name}`);
      });
    },
    [guarded, refreshBuilds, notify],
  );

  const createFolder = useCallback(
    async (folder: string) => {
      await guarded("Creating folder…", async () => {
        await api.createBuildFolder(folder);
        await refreshBuilds();
      });
    },
    [guarded, refreshBuilds],
  );

  const exportCode = useCallback(async () => {
    await guarded("Exporting…", async () => {
      const code = await api.exportBuildCode();
      await navigator.clipboard.writeText(code);
      notify("PoB build code copied to the clipboard");
    });
  }, [guarded, notify]);

  /** Shows another tab: the open build is put aside, the tab's build loaded back (or its file reread if it changed on
   * disk while put aside). */
  const switchTab = useCallback(
    async (id: string) => {
      const to = tabsRef.current.find((t) => t.id === id);
      if (!to || id === activeRef.current) return;
      await guarded("Switching build…", async () => {
        await window.__beforeTabSwitch?.(activeRef.current, id);
        await parkActive();
        setActive(id);
        if (to.empty) {
          pathRef.current = null;
          setPath(null);
          dirtyRef.current = false;
          setDirty(false);
          setHistory({ undo: 0, redo: 0 });
          setOverview(null);
          setVersion((v) => v + 1);
          return;
        }
        if (to.stale && !to.dirty && to.path) {
          await api.tabDrop(id);
          await api.loadBuildFile(to.path);
          setHistory(await api.historyReset());
        } else setHistory(await api.tabActivate(id));
        pathRef.current = to.path;
        setPath(to.path);
        dirtyRef.current = to.dirty;
        setDirty(to.dirty);
        patchTab(id, { stale: false });
        await refreshOverview();
      });
    },
    [guarded, refreshOverview],
  );
  const switchTabRef = useRef(switchTab);
  switchTabRef.current = switchTab;

  const newTab = useCallback(async () => {
    const cur = tabsRef.current.find((t) => t.id === activeRef.current);
    if (cur?.empty) return;
    const t = emptyTab();
    setTabs((ts) => {
      const i = ts.findIndex((x) => x.id === activeRef.current);
      return [...ts.slice(0, i + 1), t, ...ts.slice(i + 1)];
    });
    await switchTabRef.current(t.id);
  }, []);

  const closeTab = useCallback(async (id: string) => {
    const t = tabsRef.current.find((x) => x.id === id);
    if (!t) return;
    if (t.dirty) {
      const ok = await confirmAction(`Close ${t.title}?`, {
        body: "Its changes are not saved. Save them first (Ctrl+S) to keep them.",
        confirm: "Close without saving",
        danger: true,
      });
      if (!ok) return;
    }
    await window.__beforeTabClose?.(id);
    const list = tabsRef.current;
    const i = list.findIndex((x) => x.id === id);
    if (id !== activeRef.current) {
      if (!t.empty) await api.tabDrop(id).catch(() => {});
      setTabs((ts) => ts.filter((x) => x.id !== id));
      return;
    }
    // The active tab: show its neighbour (the one on the right, like a browser), or a new empty tab. The closed
    // tab's build is not put aside: it is simply replaced.
    const next = list[i + 1] ?? list[i - 1] ?? null;
    const repl = next ? null : emptyTab();
    setTabs((ts) => [...ts.map((x) => (x.id === id ? { ...x, empty: true, dirty: false } : x)), ...(repl ? [repl] : [])]);
    await switchTabRef.current((next ?? repl)!.id);
    setTabs((ts) => ts.filter((x) => x.id !== id));
  }, []);

  const markTabDirty = useCallback((id: string) => patchTab(id, { dirty: true }), []);

  useEffect(() => {
    api
      .engineReady()
      .then(() => setEngine("ready"))
      .catch((e) => {
        setEngine("error");
        setEngineError(String(e));
      });
    refreshBuilds().catch((e) => setError(String(e)));
    // The split view's second build: already loaded in its engine, with a fresh undo history
    if (api.ENGINE_ID)
      api
        .historyReset()
        .then(setHistory)
        .then(refreshOverview)
        .catch((e) => setError(String(e)));
    // The split view's second build follows the main window's tabs: it has no file watcher of its own
    const un = api.ENGINE_ID
      ? Promise.resolve(() => {})
      : listen<string[]>("builds-changed", async (ev) => {
          await refreshBuilds();
          if (Date.now() - savedAt.current < 3000) return; // our own save
          const changed = (p: string | null) => !!p && ev.payload.some((x) => samePath(x, p));
          // Tabs put aside: reread when picked, unless they have unsaved changes
          setTabs((ts) => ts.map((t) => (t.id !== activeRef.current && !t.dirty && changed(t.path) ? { ...t, stale: true } : t)));
          const p = pathRef.current;
          if (!changed(p)) return;
          if (dirtyRef.current) {
            setError("The file was changed in Path of Building, but you have unsaved changes here: it was not reloaded.");
            return;
          }
          await openFile(p!, true);
        });
    return () => {
      void un.then((f) => f());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshBuilds, openFile]);

  const value = useMemo<Store>(
    () => ({
      engine,
      engineError,
      path,
      overview,
      version,
      busy,
      error,
      notice,
      dirty,
      builds: lists.builds,
      buildsDir: lists.dir,
      appBuilds: lists.appBuilds,
      appDir: lists.appDir,
      appFolders: lists.appFolders,
      openFile,
      openCode,
      openDemo,
      openBlank,
      mutate,
      markDirty,
      history,
      undo,
      redo,
      save,
      saveAs,
      createFolder,
      exportCode,
      refreshBuilds,
      tabs,
      activeTab,
      switchTab,
      closeTab,
      newTab,
      markTabDirty,
      clearError: () => setError(null),
      setError,
      notify,
    }),
    [engine, engineError, path, overview, version, busy, error, notice, dirty, lists, openFile, openCode, openDemo, openBlank, mutate, markDirty, history, undo, redo, save, saveAs, createFolder, exportCode, refreshBuilds, notify, tabs, activeTab, switchTab, closeTab, newTab, markTabDirty],
  );

  // Development only: lets the performance scripts run a build change from any tab
  if (import.meta.env.DEV) (window as unknown as { __store?: Store }).__store = value;
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
