// Settings (gear in the top bar) and updates. One check covers the app, Path of Building (the game data: passive
// tree, gems, items, calculations, updated by Path of Building Community after each PoE 2 patch) and the atlas tree;
// one button installs everything. The PoB versions stay listed below, to go back to a stable release.
// The update banner (top of the window) shows when the app or Path of Building has a newer version.
import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";
import * as api from "../api";
import { Modal, confirmAction } from "./ui";
import { useStore } from "../store";
import { openFeedback } from "../feedback";

// ---------- Updates, checked together and shared by the banner, the gear and the settings ----------

interface Updates {
  checking: boolean;
  checked: boolean;
  app: api.AppUpdateInfo | null;
  engine: api.EngineInfo | null;
  releases: api.EngineRelease[] | null;
  atlasNew: boolean;
  error: string | null;
}
let shared: Updates = { checking: false, checked: false, app: null, engine: null, releases: null, atlasNew: false, error: null };
const subscribers = new Set<(u: Updates) => void>();
let inflight: Promise<void> | null = null;
const publish = (u: Updates) => {
  shared = u;
  subscribers.forEach((f) => f(u));
};

/** Checks the app, Path of Building and the atlas tree at once (one check at a time). */
function checkUpdates(): Promise<void> {
  if (inflight) return inflight;
  publish({ ...shared, checking: true, error: null });
  inflight = (async () => {
    const [app, engine, releases, atlas] = await Promise.allSettled([api.appUpdateCheck(), api.engineInfo(), api.engineCheck(), api.atlasCheck()]);
    const val = <T,>(r: PromiseSettledResult<T>) => (r.status === "fulfilled" ? r.value : null);
    const failed = [app, releases, atlas].find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
    let appInfo = val(app);
    // Development copy: localStorage "dev:fake-update" = a version number shows an app update (it never installs there)
    const fake = import.meta.env.DEV ? localStorage.getItem("dev:fake-update") : null;
    if (fake && appInfo) appInfo = { ...appInfo, configured: true, version: fake, notes: "Preview of the update banner." };
    publish({ checking: false, checked: true, app: appInfo, engine: val(engine), releases: val(releases), atlasNew: !!val(atlas), error: failed ? String(failed.reason) : null });
  })().finally(() => (inflight = null));
  return inflight;
}

/** PoB version to move to: the newest of the channel in use (stable releases, unless a development version is in use). */
function pobTarget(info: api.EngineInfo | null, releases: api.EngineRelease[] | null) {
  if (!info || !releases) return null;
  const dev = info.current?.kind === "dev";
  const t = releases.find((r) => r.kind === (dev ? "dev" : "release"));
  if (!t) return null;
  const inUse = info.current ? info.current.label : `v${info.version}`;
  return t.label === inUse ? null : t;
}

function useUpdates() {
  const [u, setU] = useState(shared);
  useEffect(() => {
    subscribers.add(setU);
    setU(shared);
    return () => void subscribers.delete(setU);
  }, []);
  const pob = pobTarget(u.engine, u.releases);
  const appVersion = u.app?.configured ? (u.app.version ?? null) : null;
  const names = [appVersion && `PoE 2 Companion ${appVersion}`, pob && `Path of Building ${pob.label}`, u.atlasNew && "the atlas tree"].filter(Boolean) as string[];
  return { ...u, pob, appVersion, names, any: names.length > 0 };
}
type UpdatesView = ReturnType<typeof useUpdates>;

/** Installs everything available: the atlas tree, then Path of Building, then the app; the app restarts at the end
 *  when the app or Path of Building changed (asked first). */
function useUpdateAll(u: UpdatesView) {
  const store = useStore();
  const [step, setStep] = useState<"atlas" | "pob" | "app" | "restart" | null>(null);
  const [engineProgress, setEngineProgress] = useState<api.EngineProgress | null>(null);
  const [appProgress, setAppProgress] = useState<{ done: number; total?: number | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const a = listen<api.EngineProgress>("engine-update", (e) => setEngineProgress(e.payload));
    const b = listen<{ done: number; total?: number | null }>("app-update-progress", (e) => setAppProgress(e.payload));
    return () => {
      void a.then((f) => f());
      void b.then((f) => f());
    };
  }, []);
  const run = async () => {
    const restarts = !!(u.appVersion || u.pob);
    if (
      restarts &&
      !(await confirmAction("Install the updates?", {
        body: `${u.names.join(", ")}. The app restarts at the end: save your build first, unsaved changes are lost.`,
        confirm: "Update and restart",
        danger: false,
      }))
    )
      return;
    setError(null);
    try {
      if (u.atlasNew) {
        setStep("atlas");
        await api.atlasUpdate();
        window.dispatchEvent(new Event("studio:atlas-updated"));
      }
      if (u.pob) {
        setStep("pob");
        setEngineProgress(null);
        const have = u.engine?.installed.find((m) => m.kind === u.pob!.kind && m.label === u.pob!.label);
        if (have) await api.engineSelect(have.id);
        else await api.engineInstall(u.pob);
      }
      if (u.appVersion) {
        setStep("app");
        setAppProgress(null);
        await api.appUpdateInstall();
        return;
      }
      if (u.pob) {
        setStep("restart");
        await api.restartApp();
        return;
      }
      setStep(null);
      store.notify("Atlas tree updated");
      await checkUpdates();
    } catch (e) {
      setError(String(e));
      setStep(null);
      await checkUpdates();
    }
  };
  const progress =
    step === "atlas" ? (
      <AppInstallProgress status="Updating the atlas tree…" pct={null} />
    ) : step === "pob" ? (
      <InstallProgress p={engineProgress} />
    ) : step === "app" ? (
      <AppInstallProgress
        status={appProgress ? `Downloading the app ${mb(appProgress.done)}${appProgress.total ? ` of ${mb(appProgress.total)}` : ""}…` : "Starting the download…"}
        pct={appProgress?.total ? (appProgress.done / appProgress.total) * 100 : null}
      />
    ) : step === "restart" ? (
      <AppInstallProgress status="Restarting…" pct={100} />
    ) : null;
  return { run, busy: step !== null, progress, error };
}

function AppInstallProgress({ status, pct }: { status: string; pct: number | null }) {
  return (
    <div className="install-progress">
      <span className="small">{status}</span>
      <span className={`bar-track ${pct === null ? "indeterminate" : ""}`}>
        <span className="bar-fill" style={{ width: `${pct ?? 30}%` }} />
      </span>
    </div>
  );
}

/** Thin bar at the top of the window when the app or Path of Building has a newer version: install everything now,
 *  or later (it comes back at the next start). Checked at start, then every 3 hours. */
export function UpdateBanner() {
  const u = useUpdates();
  const all = useUpdateAll(u);
  const [later, setLater] = useState(() => sessionStorage.getItem("update:later"));
  useEffect(() => {
    void checkUpdates();
    const t = window.setInterval(() => void checkUpdates(), 3 * 3600_000);
    return () => window.clearInterval(t);
  }, []);
  // The atlas tree alone does not call for the banner (the settings list it)
  const key = [u.appVersion, u.pob?.label].filter(Boolean).join(" | ");
  if (!key || (later === key && !all.busy)) return null;
  return (
    <div className="update-banner" role="status">
      <span className="update-banner-dot" aria-hidden />
      <span className="update-banner-text" title={u.app?.notes ?? undefined}>
        <strong>New update ready to install</strong>
        <span className="muted"> {u.names.join(", ")}</span>
      </span>
      {all.busy ? (
        all.progress
      ) : (
        <>
          {all.error && <span className="neg small">{all.error}</span>}
          <button className="btn primary small" onClick={() => void all.run()}>
            Update and restart
          </button>
          <button
            className="btn ghost small"
            onClick={() => {
              sessionStorage.setItem("update:later", key);
              setLater(key);
            }}
            title="Hide it until the next start (the gear keeps its dot)"
          >
            Later
          </button>
        </>
      )}
    </div>
  );
}

export function SettingsButton() {
  const [open, setOpen] = useState(false);
  const u = useUpdates();
  return (
    <>
      <button
        className={`icon-btn${u.any ? " has-update" : ""}`}
        title={u.any ? `Updates ready: ${u.names.join(", ")}. Open the settings to install them` : "Settings and updates"}
        aria-label="Settings"
        onClick={() => setOpen(true)}
      >
        <GearIcon />
      </button>
      {open && (
        <Modal title="Settings" wide onClose={() => setOpen(false)}>
          <Settings />
        </Modal>
      )}
    </>
  );
}

const day = (iso: string) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "");
const mb = (n: number) => `${(n / 1048576).toFixed(0)} MB`;

function Settings() {
  const u = useUpdates();
  // Fresh when the settings open
  useEffect(() => void checkUpdates(), []);
  return (
    <div className="settings">
      <UpdatesSection u={u} />
      <PobVersions u={u} />
      <section className="settings-sec">
        <h4>Help</h4>
        <Feedback />
        <ProblemReport />
      </section>
      <InterfaceReset />
    </div>
  );
}

function UpdatesSection({ u }: { u: UpdatesView }) {
  const all = useUpdateAll(u);
  const [atlas, setAtlas] = useState<string | null>(null);
  useEffect(() => {
    api.atlasUpdated().then(setAtlas, () => {});
  }, [u.checked, u.atlasNew]);
  const info = u.engine;
  const sourceText =
    info?.source === "downloaded" && info.current
      ? `${info.current.kind === "release" ? "release" : "development version"} ${info.current.label}, ${day(info.current.date)}`
      : info?.source === "repository"
        ? "development copy of the project"
        : "shipped with the app";
  const status = (text: string, newer: boolean) => <span className={`tag ${newer ? "update" : "faint"}`}>{text}</span>;
  const pending = !u.checked;
  return (
    <section className="settings-sec">
      <div className="settings-sec-head">
        <h4>Updates</h4>
        <button className="link" disabled={u.checking || all.busy} onClick={() => void checkUpdates()}>
          {u.checking ? "Checking…" : "Check again"}
        </button>
      </div>
      <ul className="settings-list">
        <li>
          <div className="grow">
            <div className="settings-title">PoE 2 Companion {u.app ? `v${u.app.current}` : ""}</div>
            <div className="muted small">
              {u.app && !u.app.configured ? "Development copy: the app updates by building it." : u.appVersion ? `Version ${u.appVersion}${u.app?.date ? `, published ${day(u.app.date)}` : ""}.` : "The app itself."}
            </div>
            {u.appVersion && u.app?.notes && <div className="small update-notes">{u.app.notes}</div>}
          </div>
          {pending ? null : status(u.appVersion ? "Update ready" : "Up to date", !!u.appVersion)}
        </li>
        <li>
          <div className="grow">
            <div className="settings-title">Path of Building {info ? `v${info.version}` : ""}</div>
            <div className="muted small">
              {info ? sourceText : "…"}
              {u.pob && (
                <>
                  . New: {u.pob.kind === "release" ? "release" : "development version"} {u.pob.label}, {day(u.pob.date)}.{" "}
                  <button className="link" onClick={() => void openUrl(u.pob!.url)}>
                    What changed
                  </button>
                </>
              )}
            </div>
          </div>
          {pending ? null : status(u.pob ? "Update ready" : "Up to date", !!u.pob)}
        </li>
        <li>
          <div className="grow">
            <div className="settings-title">Atlas passive tree</div>
            <div className="muted small">
              {atlas === null ? "…" : atlas === "bundled" ? "Shipped with the app" : `Downloaded ${day(new Date(Number(atlas) * 1000).toISOString())}`}, exported from the game files by
              the RePoE project.
            </div>
          </div>
          {pending ? null : status(u.atlasNew ? "Update ready" : "Up to date", u.atlasNew)}
        </li>
      </ul>
      {all.progress}
      {(all.error || u.error) && (
        <div className="banner error settings-banner" role="alert">
          <span>{all.error ?? u.error}</span>
        </div>
      )}
      <div className="settings-foot">
        <button className="btn primary" disabled={!u.any || all.busy || u.checking} onClick={() => void all.run()}>
          {all.busy ? "Updating…" : u.any ? (u.appVersion || u.pob ? "Update all and restart" : "Update all") : "Everything is up to date"}
        </button>
      </div>
    </section>
  );
}

/** Every Path of Building version: the latest release (stable) and development version, and those on this computer,
 *  to pick one by hand (back to a stable release after trying a development version). */
function PobVersions({ u }: { u: UpdatesView }) {
  const [installing, setInstalling] = useState<string | null>(null);
  const [progress, setProgress] = useState<api.EngineProgress | null>(null);
  const [restartNeeded, setRestartNeeded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const un = listen<api.EngineProgress>("engine-update", (e) => setProgress(e.payload));
    return () => void un.then((f) => f());
  }, []);
  const info = u.engine;
  const releases = u.releases;
  const install = async (r: api.EngineRelease) => {
    setInstalling(r.reference);
    setProgress(null);
    setError(null);
    try {
      await api.engineInstall(r);
      setRestartNeeded(true);
      await checkUpdates();
    } catch (e) {
      setError(String(e));
    } finally {
      setInstalling(null);
      setProgress(null);
    }
  };
  const use = async (id: string | null) => {
    try {
      await api.engineSelect(id);
      setRestartNeeded(true);
      await checkUpdates();
    } catch (e) {
      setError(String(e));
    }
  };
  const remove = async (m: api.EngineMeta) => {
    if (!(await confirmAction(`Delete PoB ${m.label}?`, { body: "It is removed from this computer. You can download it again later.", confirm: "Delete" }))) return;
    try {
      await api.engineRemove(m.id);
      await checkUpdates();
    } catch (e) {
      setError(String(e));
    }
  };
  const inUse = info?.current?.id;
  const installedRef = (r: api.EngineRelease) => info?.installed.find((m) => m.kind === r.kind && m.label === r.label);

  return (
    <section className="settings-sec">
      <details className="settings-details">
        <summary>
          <h4>Path of Building versions</h4>
          <span className="muted small">Pick a version by hand: back to a stable release, or try a development version.</span>
        </summary>
        {restartNeeded && (
          <div className="banner ok settings-banner" role="status">
            <span>The new game data is ready. Restart the app to use it (save your build first).</span>
            <button className="btn primary small" onClick={() => void api.restartApp()}>
              Restart now
            </button>
          </div>
        )}
        {error && (
          <div className="banner error settings-banner" role="alert">
            <span>{error}</span>
          </div>
        )}
        {releases && (
          <ul className="settings-list">
            {releases.map((r) => {
              const have = installedRef(r);
              const busy = installing === r.reference;
              return (
                <li key={r.kind}>
                  <div className="grow">
                    <div className="settings-title">
                      {r.kind === "release" ? `Latest release ${r.label}` : `Development version ${r.label}`}
                      <span className="muted small">, {day(r.date)}</span>
                    </div>
                    <div className="muted small">
                      {r.kind === "release" ? "Tested by the PoB team. Recommended." : "Gets patch changes first (sometimes the same day), may have bugs."}{" "}
                      <button className="link" onClick={() => void openUrl(r.url)}>
                        What changed
                      </button>
                    </div>
                    {busy && <InstallProgress p={progress} />}
                  </div>
                  {(have && have.id === inUse) || (!have && r.kind === "release" && info?.source !== "downloaded" && `v${info?.version}` === r.label) ? (
                    <span className="tag">In use</span>
                  ) : have ? (
                    <button className="btn small" onClick={() => void use(have.id)}>
                      Use this one
                    </button>
                  ) : (
                    <button className="btn small" disabled={!!installing} onClick={() => void install(r)}>
                      {busy ? "Installing…" : "Install"}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {info && info.installed.length > 0 && (
          <>
            <h5>On this computer</h5>
            <ul className="settings-list">
              {info.installed.map((m) => (
                <li key={m.id}>
                  <div className="grow">
                    <div className="settings-title">
                      PoB v{m.version} <span className="muted small">({m.kind === "release" ? "release" : "development"} {m.label}, {day(m.date)})</span>
                    </div>
                  </div>
                  {m.id === inUse ? (
                    <span className="tag">In use</span>
                  ) : (
                    <>
                      <button className="btn ghost small" onClick={() => void use(m.id)}>
                        Use this one
                      </button>
                      <button className="btn ghost small danger-text" onClick={() => void remove(m)}>
                        Delete
                      </button>
                    </>
                  )}
                </li>
              ))}
              {info.source === "downloaded" && (
                <li>
                  <div className="grow">
                    <div className="settings-title">Version shipped with the app</div>
                  </div>
                  <button className="btn ghost small" onClick={() => void use(null)}>
                    Use this one
                  </button>
                </li>
              )}
            </ul>
          </>
        )}
      </details>
    </section>
  );
}

// Interface layout kept on this computer (not the builds, plans or prices): panel order and sizes, tab order,
// split view, folded sections, editor layout.
const UI_KEYS = ["tabs:order", "split:page", "split:last", "split:ratio", "sidebar:folded", "calcs:open", "notes:mode", "notes:colour", "bestStats:kind", "bestStats:upgrades", "bestStats:tab", "sidebar:all", "atlas:statsOpen", "craftView"];
const UI_PREFIXES = ["board:"];

/** Puts every panel, tab and layout back as it was when the app was installed. */
function InterfaceReset() {
  const reset = async () => {
    const ok = await confirmAction("Reset the interface?", {
      body: "Panels go back to their default place and size, tabs to their default order, and the split view closes. Builds, notes, atlas plans and prices stay as they are.",
      confirm: "Reset the interface",
    });
    if (!ok) return;
    for (const k of Object.keys(localStorage)) if (UI_KEYS.includes(k) || UI_PREFIXES.some((p) => k.startsWith(p))) localStorage.removeItem(k);
    window.location.reload();
  };
  return (
    <section className="settings-sec">
      <h4>Interface</h4>
      <div className="settings-row">
        <div>
          <div className="settings-title">Layout</div>
          <div className="muted small">Move and resize panels freely: the layout saves as you go.</div>
        </div>
        <button className="btn" onClick={reset}>
          Reset the interface
        </button>
      </div>
    </section>
  );
}

/** Bug reports, ideas and questions go to the public repository (issue forms with the versions filled in). */
function Feedback() {
  return (
    <div className="settings-row">
      <div>
        <div className="settings-title">Send feedback</div>
        <div className="muted small">Opens a form on GitHub with your app version filled in. You read it before posting.</div>
      </div>
      <div className="settings-actions">
        <button className="link" onClick={() => void openFeedback("discuss")}>
          Ask a question
        </button>
        <button className="btn" onClick={() => void openFeedback("idea")}>
          Suggest an idea
        </button>
        <button className="btn" onClick={() => void openFeedback("bug")}>
          Report a bug
        </button>
      </div>
    </div>
  );
}

/** Copies versions and the last log lines, to paste in a message when something goes wrong. */
function ProblemReport() {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(await api.logReport());
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };
  return (
    <div className="settings-row">
      <div>
        <div className="settings-title">Report a problem</div>
        <div className="muted small">Copy the versions and recent errors (no builds, no account) and paste them in your message.</div>
      </div>
      <div className="settings-actions">
        <button className="link" onClick={() => void api.logFolder()}>
          Open log folder
        </button>
        <button className="btn" onClick={() => void copy()}>
          {copied ? "Copied" : "Copy report"}
        </button>
      </div>
    </div>
  );
}

function InstallProgress({ p }: { p: api.EngineProgress | null }) {
  const label = !p
    ? "Starting the download…"
    : p.phase === "download"
      ? `Downloading ${mb(p.done)}${p.total ? ` of ${mb(p.total)}` : ""}…`
      : p.phase === "extract"
        ? "Unpacking…"
        : p.phase === "check"
          ? "Checking that it loads and calculates…"
          : "Done";
  const pct = p?.phase === "download" && p.total ? (p.done / p.total) * 100 : p && p.phase !== "download" ? 100 : null;
  return (
    <div className="install-progress">
      <span className="small">{label}</span>
      <span className={`bar-track ${pct === null ? "indeterminate" : ""}`}>
        <span className="bar-fill" style={{ width: `${pct ?? 30}%` }} />
      </span>
    </div>
  );
}

function GearIcon() {
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
    </svg>
  );
}
