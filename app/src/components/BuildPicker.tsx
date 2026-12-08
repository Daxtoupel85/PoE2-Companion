// Build picker (app builds sorted by folder, PoB builds; importing opens the import window)
// and save menu (Save, Save as… into a folder, PoB code, the export window).
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useStore } from "../store";
import type { BuildFile } from "../api";
import { IconChevron } from "./icons";
import { Modal, confirmAction } from "./ui";
import { openTransfer } from "./BuildTransfer";
import { NewBuildModal } from "./NewBuildModal";
import { RenameBuildModal } from "./RenameBuild";

function formatDate(ms: number) {
  return new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

/** Dropdown menu anchored under a button; closes on an outside click. */
export function Popover({ button, children, className }: { button: (open: boolean, toggle: () => void) => ReactNode; children: (close: () => void) => ReactNode; className?: string }) {
  const [isOpen, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [alignLeft, setAlignLeft] = useState(false);
  // The menu opens leftwards from the button's right edge; near the left of the page (tree set menu next to the
  // stats sidebar) that would run under the sidebar, so it opens rightwards from the button's left edge instead
  useLayoutEffect(() => {
    if (!isOpen) return setAlignLeft(false);
    const el = pop.current;
    if (!el || alignLeft) return;
    const area = el.closest("main") ?? document.body;
    if (el.getBoundingClientRect().left < area.getBoundingClientRect().left + 8) setAlignLeft(true);
  }, [isOpen, alignLeft]);
  useEffect(() => {
    if (!isOpen) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [isOpen]);
  return (
    <div className={`popover-anchor ${className ?? ""}`} ref={ref}>
      {button(isOpen, () => setOpen((v) => !v))}
      {isOpen && (
        <div className={`popover${alignLeft ? " align-left" : ""}`} ref={pop}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

function BuildRow({ b, active, onOpen }: { b: BuildFile; active: boolean; onOpen: () => void }) {
  return (
    <li>
      <button className={`menu-row ${active ? "active" : ""}`} onClick={onOpen}>
        <span className="menu-row-title">{b.name}</span>
        <span className="menu-row-sub">{formatDate(b.modified)}</span>
      </button>
    </li>
  );
}

/** Builds grouped by folder (empty folders included for the app). */
function grouped(builds: BuildFile[], folders: string[] = []) {
  const m = new Map<string, BuildFile[]>();
  for (const f of ["", ...folders]) m.set(f, []);
  for (const b of builds) {
    if (!m.has(b.folder)) m.set(b.folder, []);
    m.get(b.folder)!.push(b);
  }
  return [...m.entries()].filter(([f, list]) => f === "" || list.length > 0 || folders.includes(f)).sort((a, b) => a[0].localeCompare(b[0]));
}

export function BuildPicker() {
  const store = useStore();
  const [src, setSrc] = useState<"app" | "pob">("app");
  const [newOpen, setNewOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const o = store.overview;
  const title = o ? o.name || "Untitled build" : "Open a build";
  const sub = o ? [`Level ${o.level}`, o.ascendancy || o.className].filter(Boolean).join(", ") : "No build loaded";
  const groups = useMemo(
    () => (src === "app" ? grouped(store.appBuilds, store.appFolders) : grouped(store.builds)),
    [src, store.appBuilds, store.appFolders, store.builds],
  );

  return (
    <>
    <Popover
      className="picker"
      button={(isOpen, toggle) => (
        <button className={`picker-current ${isOpen ? "open" : ""}`} onClick={toggle} disabled={store.engine !== "ready"} title={store.path ?? undefined}>
          <span className="picker-text">
            <span className="picker-title">
              {title}
              {store.dirty && <span className="dirty-dot" title="Unsaved changes" />}
            </span>
            <span className="picker-sub">{sub}</span>
          </span>
          <IconChevron />
        </button>
      )}
    >
      {(close) => (
        <div className="build-menu">
          <div className="menu-head">
            <div className="seg-toggle small">
              <button className={src === "app" ? "on" : ""} onClick={() => setSrc("app")}>
                My builds
              </button>
              <button className={src === "pob" ? "on" : ""} onClick={() => setSrc("pob")}>
                Path of Building
              </button>
            </div>
            <button className="btn ghost small" onClick={() => store.refreshBuilds()} title="Refresh">
              Refresh
            </button>
          </div>
          <div className="menu-dir" title={src === "app" ? store.appDir : store.buildsDir}>
            {src === "app" ? store.appDir : store.buildsDir}
          </div>
          <div className="menu-scroll">
            {groups.every(([, l]) => l.length === 0) && (
              <p className="muted small menu-empty">
                {src === "app" ? "No builds here yet. Use Save as… to store the current build in a folder." : "No .xml builds. Save a build in Path of Building (Ctrl+S)."}
              </p>
            )}
            {groups.map(([folder, list]) => (
              <div key={folder} className="menu-group">
                {folder && <div className="menu-folder">{folder}</div>}
                <ul>
                  {list.map((b) => (
                    <BuildRow
                      key={b.path}
                      b={b}
                      active={store.path === b.path}
                      onOpen={() => {
                        close();
                        void store.openFile(b.path);
                      }}
                    />
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <div className="menu-foot">
            <button
              className="btn small"
              onClick={async () => {
                if (store.dirty && !(await confirmAction("Start a new build?", { body: "The changes of the open build are not saved.", confirm: "New build" }))) return;
                close();
                setNewOpen(true);
              }}
            >
              New build
            </button>
            <button
              className="btn small primary"
              onClick={() => {
                close();
                openTransfer("import");
              }}
              title="A link, a build code, an .xml file (Ctrl+O)"
            >
              Import a build…
            </button>
            <button
              className="btn small"
              disabled={!store.overview}
              onClick={() => {
                close();
                setRenameOpen(true);
              }}
            >
              Rename this build…
            </button>
            <button
              className="btn small"
              disabled={!store.overview}
              onClick={() => {
                close();
                openTransfer("export");
              }}
              title="Copy its PoB code, or save it as an .xml file (Ctrl+E)"
            >
              Export this build…
            </button>
          </div>
        </div>
      )}
    </Popover>
    {newOpen && <NewBuildModal onClose={() => setNewOpen(false)} />}
    {renameOpen && <RenameBuildModal onClose={() => setRenameOpen(false)} />}
    </>
  );
}

/** Save button (open file) + menu: Save as… into an app folder, PoB code export. */
export function SaveMenu() {
  const store = useStore();
  const [asOpen, setAsOpen] = useState(false);
  const canSave = !!store.overview && !store.busy;
  // "Save as…" asked from elsewhere (the export window)
  useEffect(() => {
    const go = () => setAsOpen(true);
    window.addEventListener("studio:save-as", go);
    return () => window.removeEventListener("studio:save-as", go);
  }, []);
  return (
    <div className="split-btn">
      <button
        className="btn primary"
        disabled={!canSave || (!store.dirty && !!store.path)}
        onClick={async () => {
          if (!(await store.save())) setAsOpen(true);
        }}
        title={store.path ? `Save to ${store.path}` : "Save in your builds folder"}
      >
        {store.path && !store.dirty ? "Saved" : "Save"}
      </button>
      <Popover
        button={(_, toggle) => (
          <button className="btn primary split-caret" disabled={!canSave} onClick={toggle} aria-label="More save options">
            <IconChevron />
          </button>
        )}
      >
        {(close) => (
          <ul className="menu-list">
            <li>
              <button
                className="menu-row"
                onClick={() => {
                  close();
                  setAsOpen(true);
                }}
              >
                <span className="menu-row-title">Save as…</span>
                <span className="menu-row-sub">Choose a folder and a name</span>
              </button>
            </li>
            <li>
              <button
                className="menu-row"
                onClick={() => {
                  close();
                  void store.exportCode();
                }}
              >
                <span className="menu-row-title">Copy PoB build code</span>
                <span className="menu-row-sub">Paste it into Path of Building or pobb.in</span>
              </button>
            </li>
            <li>
              <button
                className="menu-row"
                onClick={() => {
                  close();
                  openTransfer("export");
                }}
              >
                <span className="menu-row-title">Export…</span>
                <span className="menu-row-sub">Code, .xml file anywhere, or a copy in your builds</span>
              </button>
            </li>
          </ul>
        )}
      </Popover>
      {asOpen && <SaveAsModal onClose={() => setAsOpen(false)} />}
    </div>
  );
}

function SaveAsModal({ onClose }: { onClose: () => void }) {
  const store = useStore();
  const [folder, setFolder] = useState(() => store.appBuilds.find((b) => b.path === store.path)?.folder ?? "");
  const [name, setName] = useState(store.overview?.name || "New build");
  const [newFolder, setNewFolder] = useState("");
  return (
    <Modal title="Save build as" onClose={onClose}>
      <form
        className="save-as"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!name.trim()) return;
          onClose();
          await store.saveAs(folder, name.trim());
        }}
      >
        <label className="field">
          <span>Name</span>
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="field">
          <span>Folder</span>
          <ul className="folder-list">
            {["", ...store.appFolders].map((f) => (
              <li key={f || "(root)"}>
                <button type="button" className={`menu-row ${folder === f ? "active" : ""}`} onClick={() => setFolder(f)}>
                  <span className="menu-row-title">{f || "Builds (root)"}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
        <div className="row gap">
          <input className="grow" value={newFolder} onChange={(e) => setNewFolder(e.target.value)} placeholder="New folder, e.g. 0.3 or 0.3/League start" />
          <button
            type="button"
            className="btn small"
            disabled={!newFolder.trim()}
            onClick={async () => {
              const f = newFolder.trim().replace(/\\/g, "/");
              await store.createFolder(f);
              setFolder(f);
              setNewFolder("");
            }}
          >
            Create folder
          </button>
        </div>
        <p className="muted small">Saved in {store.appDir}</p>
        <div className="row-actions end">
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={!name.trim()}>
            Save
          </button>
        </div>
      </form>
    </Modal>
  );
}
