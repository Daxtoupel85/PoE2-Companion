// Import and export window: bring a build in (link or code, .xml file, Path of Building's folder, and soon the
// characters of your Path of Exile account) or take the open one out (PoB code, .xml file, your builds folder).
// Opened from anywhere with openTransfer("import" | "export").
import { useEffect, useMemo, useState } from "react";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import * as api from "../api";
import { useStore } from "../store";
import { Modal } from "./ui";

type Side = "import" | "export";

export function openTransfer(side: Side) {
  window.dispatchEvent(new CustomEvent("studio:transfer", { detail: side }));
}

/** Where a pasted text comes from, to say what Import will do. */
function sourceOf(text: string): { label: string; link: boolean } | null {
  const t = text.trim();
  if (!t) return null;
  if (/^https?:\/\//i.test(t)) {
    const host = (() => {
      try {
        return new URL(t).hostname.replace(/^www\./, "");
      } catch {
        return "";
      }
    })();
    const known: [RegExp, string][] = [
      [/pobb\.in$/, "pobb.in"],
      [/poe\.ninja$/, "poe.ninja"],
      [/maxroll\.gg$/, "Maxroll"],
      [/poe2db\.tw$/, "poe2db"],
      [/pastebin\.com$/, "Pastebin"],
      [/mobalytics\.gg$/, "Mobalytics"],
    ];
    const k = known.find(([re]) => re.test(host));
    return { label: k ? `${k[1]} link` : `Link (${host || "unknown site"})`, link: true };
  }
  if (/^\s*</.test(t)) return { label: "Path of Building XML", link: false };
  if (/^[A-Za-z0-9_\-+/=]{40,}$/.test(t.replace(/\s+/g, ""))) return { label: "Path of Building code", link: false };
  return { label: "Not a build code", link: false };
}

export function BuildTransferHost() {
  const [side, setSide] = useState<Side | null>(null);
  useEffect(() => {
    const go = (e: Event) => setSide((e as CustomEvent<Side>).detail);
    window.addEventListener("studio:transfer", go);
    return () => window.removeEventListener("studio:transfer", go);
  }, []);
  if (!side) return null;
  return <BuildTransfer side={side} setSide={setSide} onClose={() => setSide(null)} />;
}

function BuildTransfer({ side, setSide, onClose }: { side: Side; setSide: (s: Side) => void; onClose: () => void }) {
  const store = useStore();
  return (
    <Modal title="Import and export" onClose={onClose} wide>
      <div className="transfer">
        <div className="seg-toggle transfer-tabs" role="tablist">
          <button role="tab" aria-selected={side === "import"} className={side === "import" ? "on" : ""} onClick={() => setSide("import")}>
            Import a build
          </button>
          <button role="tab" aria-selected={side === "export"} className={side === "export" ? "on" : ""} onClick={() => setSide("export")} disabled={!store.overview}>
            Export this build
          </button>
        </div>
        {side === "import" ? <ImportSide onDone={onClose} /> : <ExportSide />}
      </div>
    </Modal>
  );
}

function ImportSide({ onDone }: { onDone: () => void }) {
  const store = useStore();
  const [text, setText] = useState("");
  const src = useMemo(() => sourceOf(text), [text]);
  const ready = store.engine === "ready" && !store.busy;
  const valid = !!src && src.label !== "Not a build code";
  const intoNewTab = !!store.overview;

  const importText = async (t: string) => {
    onDone();
    await store.openCode(t.trim());
  };

  return (
    <div className="transfer-grid">
      <section className="transfer-card transfer-main">
        <h4>From a link or a build code</h4>
        <p className="muted small">Paste a Path of Building code, or a pobb.in, poe.ninja, Maxroll or poe2db link.</p>
        <textarea
          className="transfer-input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="eNrtfWtz2zi..."
          spellCheck={false}
          rows={4}
          autoFocus
          aria-label="Build code or link"
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || !e.shiftKey) && valid && ready) {
              e.preventDefault();
              void importText(text);
            }
          }}
        />
        <div className="transfer-row">
          {src && <span className={`tag ${valid ? "" : "neg"}`}>{src.label}</span>}
          <span className="grow" />
          <button
            className="btn ghost small"
            onClick={async () => {
              try {
                setText(await navigator.clipboard.readText());
              } catch {
                store.setError("Cannot read the clipboard: paste with Ctrl+V instead.");
              }
            }}
          >
            Paste from clipboard
          </button>
          <button className="btn primary" disabled={!valid || !ready} onClick={() => void importText(text)}>
            {src?.link ? "Download and open" : "Open"}
          </button>
        </div>
        {intoNewTab && <p className="muted small">It opens in a new tab: the build you have open stays as it is.</p>}
      </section>

      <section className="transfer-card">
        <h4>From a file</h4>
        <p className="muted small">A build saved by Path of Building or exported from here (.xml), or one from the game's build planner (.build, or a .zip of them: one loadout per stage).</p>
        <button
          className="btn"
          disabled={!ready}
          onClick={async () => {
            const p = await openDialog({ multiple: false, filters: [{ name: "Build (Path of Building .xml, game planner .build or .zip)", extensions: ["xml", "build", "zip"] }] });
            if (typeof p === "string") {
              onDone();
              await store.openFile(p);
            }
          }}
        >
          Choose a file…
        </button>
        <p className="muted small transfer-foot">
          Builds you save in Path of Building show up by themselves in the build menu (top right) and reload each time you save them there.
        </p>
      </section>

      <section className="transfer-card transfer-account">
        <h4>
          From your Path of Exile account <span className="tag faint">Soon</span>
        </h4>
        <p className="muted small">
          Sign in with your Path of Exile account to import a character as it is in game: gear, gems, passives and level. You stay signed in only on
          this computer.
        </p>
        <button className="btn" disabled title="Waiting for Grinding Gear Games to approve the app">
          Sign in with Path of Exile
        </button>
        <p className="muted small transfer-foot">Waiting for Grinding Gear Games to approve the app.</p>
      </section>
    </div>
  );
}

function ExportSide() {
  const store = useStore();
  const [code, setCode] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    let live = true;
    setCode(null);
    api.exportBuildCode().then(
      (c) => live && setCode(c),
      (e) => live && setErr(String(e)),
    );
    return () => {
      live = false;
    };
  }, [store.version]);
  const name = store.overview?.name || "Build";
  const copy = async () => {
    if (!code) return;
    await navigator.clipboard.writeText(code);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="transfer-grid">
      <section className="transfer-card transfer-main">
        <h4>Path of Building code</h4>
        <p className="muted small">Paste it in Path of Building (Import/Export Build), send it to a friend, or put it on pobb.in to get a link.</p>
        {err ? (
          <p className="neg small">{err}</p>
        ) : (
          <textarea className="transfer-input transfer-code" readOnly value={code ?? "Encoding the build…"} rows={4} onFocus={(e) => e.currentTarget.select()} aria-label="Build code" />
        )}
        <div className="transfer-row">
          {code && <span className="muted small">{code.length.toLocaleString()} characters</span>}
          <span className="grow" />
          <button className="btn ghost small" onClick={() => void openUrl("https://pobb.in")} title="Opens pobb.in in your browser: paste the code there to get a link">
            Open pobb.in
          </button>
          <button className="btn primary" disabled={!code} onClick={() => void copy()}>
            {copied ? "Copied" : "Copy code"}
          </button>
        </div>
      </section>

      <section className="transfer-card">
        <h4>As a file</h4>
        <p className="muted small">An .xml file Path of Building opens as is, anywhere you like. The open build keeps its own file.</p>
        <button
          className="btn"
          disabled={!store.overview || !!store.busy}
          onClick={async () => {
            const p = await saveDialog({ defaultPath: `${name.replace(/[\\/:*?"<>|]/g, "_")}.xml`, filters: [{ name: "Path of Building build", extensions: ["xml"] }] });
            if (!p) return;
            try {
              await api.saveBuild(p.toLowerCase().endsWith(".xml") ? p : `${p}.xml`);
              store.notify("Build exported");
            } catch (e) {
              store.setError(String(e));
            }
          }}
        >
          Export as .xml…
        </button>
      </section>

      <section className="transfer-card">
        <h4>For the game's build planner</h4>
        <p className="muted small">A .build file to import in game, one per loadout: several loadouts (a guide in stages) go in a .zip.</p>
        <button
          className="btn"
          disabled={!store.overview || !!store.busy}
          onClick={async () => {
            try {
              const out = await api.exportGameBuild();
              const many = out.files.length > 1;
              const ext = many ? "zip" : "build";
              const p = await saveDialog({
                defaultPath: `${out.name.replace(/[\\/:*?"<>|]/g, "_")}.${ext}`,
                filters: [{ name: many ? "Build planner files (.zip)" : "Build planner file", extensions: [ext] }],
              });
              if (!p) return;
              const path = p.toLowerCase().endsWith(`.${ext}`) ? p : `${p}.${ext}`;
              await api.writeGameBuild(
                path,
                out.files.map((f) => [String(f.name ?? out.name), JSON.stringify(f)]),
              );
              store.notify(many ? `${out.files.length} stages exported` : "Build exported");
            } catch (e) {
              store.setError(String(e));
            }
          }}
        >
          Export for the game…
        </button>
      </section>

      <section className="transfer-card">
        <h4>In your builds</h4>
        <p className="muted small">Keep a copy in the app's builds folder, in the folder of your choice.</p>
        <button className="btn" disabled={!store.overview || !!store.busy} onClick={() => window.dispatchEvent(new Event("studio:save-as"))}>
          Save as…
        </button>
      </section>
    </div>
  );
}
