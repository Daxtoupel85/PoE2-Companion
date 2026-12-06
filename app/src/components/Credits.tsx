// Footer and credits window: who made the engine and the data the app uses, under which licence, and the
// trademark notice. The engine's licence (engine/LICENSE.md) asks for the credit; it stays one click away.
import { useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { openFeedback } from "../feedback";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Modal } from "./ui";

const SOURCES: { name: string; url: string; role: string; licence?: string }[] =
  [
    {
      name: "Path of Building Community (PoE2)",
      url: "https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2",
      role: "The calculation engine: every number in the app (damage, defences, the tree, items, gems) comes from it, unchanged.",
      licence:
        "MIT licence, © David Gowor and contributors. It ships with third-party libraries (Lua, libcurl and others, one under the LGPL), each under its own licence.",
    },
    {
      name: "poe2db.tw",
      url: "https://poe2db.tw",
      role: "Item images and atlas bonus choices.",
    },
    {
      name: "RePoE",
      url: "https://repoe-fork.github.io",
      role: "Atlas passive tree data.",
    },
    {
      name: "poe.ninja",
      url: "https://poe.ninja/poe2",
      role: "Item and currency prices.",
    },
  ];

export function Footer() {
  const [open, setOpen] = useState(false);
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    getVersion().then(setVersion, () => {});
  }, []);
  return (
    <>
      <footer className="footer">
        <span className="footer-credit">
          Calculations by{" "}
          <button
            className="footer-link strong"
            onClick={() => void openUrl(SOURCES[0].url)}
            title="Open the Path of Building Community project"
          >
            Path of Building Community
          </button>
        </span>
        <span className="grow" />
        {version && <span className="footer-version">v{version}</span>}
        <button className="footer-link" onClick={() => void openFeedback("bug")} title="Report a bug or an odd number on GitHub (your version is filled in)">
          Send feedback
        </button>
        <button className="footer-link" onClick={() => setOpen(true)}>
          Credits and licences
        </button>
      </footer>
      {open && (
        <CreditsWindow version={version} onClose={() => setOpen(false)} />
      )}
    </>
  );
}

function CreditsWindow({
  version,
  onClose,
}: {
  version: string | null;
  onClose: () => void;
}) {
  return (
    <Modal title="Credits and licences" onClose={onClose}>
      <div className="credits">
        <p className="muted">
          PoE 2 Companion{version ? ` ${version}` : ""} is a private tool built
          on the work of these projects.
        </p>
        <ul className="credits-list">
          {SOURCES.map((s) => (
            <li key={s.name}>
              <button
                className="credits-name"
                onClick={() => void openUrl(s.url)}
                title={s.url}
              >
                {s.name}
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden
                >
                  <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
                </svg>
              </button>
              <span>{s.role}</span>
              {s.licence && <span className="muted small">{s.licence}</span>}
            </li>
          ))}
        </ul>
        <p className="muted small credits-legal">
          Path of Exile and Path of Exile 2 are trademarks of Grinding Gear
          Games. This product isn't affiliated with or endorsed by Grinding Gear
          Games in any way. Game images and data belong to their owners.
        </p>
      </div>
    </Modal>
  );
}
