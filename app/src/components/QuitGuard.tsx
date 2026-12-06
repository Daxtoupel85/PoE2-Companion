// Closing the window with builds whose changes are not saved: save them and quit, quit without saving, or stay.
import { useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useStore } from "../store";
import { Modal } from "./ui";

export function QuitGuard() {
  const store = useStore();
  const ref = useRef(store);
  ref.current = store;
  const [asking, setAsking] = useState(false);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    const un = getCurrentWindow().onCloseRequested((e) => {
      const s = ref.current;
      if (!s.dirty && !s.tabs.some((t) => t.dirty)) return;
      e.preventDefault();
      setAsking(true);
    });
    return () => void un.then((f) => f());
  }, []);
  if (!asking) return null;

  const dirty = store.tabs.filter((t) => t.dirty || (t.id === store.activeTab && store.dirty));
  const quit = () => void getCurrentWindow().destroy();
  const saveAndQuit = async () => {
    setSaving(true);
    for (const t of dirty) {
      if (t.id !== ref.current.activeTab) {
        await ref.current.switchTab(t.id);
        // The store's functions of the new tab arrive with the next render
        await new Promise((r) => setTimeout(r, 50));
      }
      const hasFile = !!ref.current.path;
      if (!(await ref.current.save())) {
        setSaving(false);
        setAsking(false);
        // A new build has no file yet: it needs a name and a folder first. Otherwise the save failed (its error
        // shows) and the app stays open.
        if (!hasFile) {
          ref.current.setError(`${t.title || "This build"} has no file yet: give it a name with Save as…, then close the app again.`);
          window.dispatchEvent(new Event("studio:save-as"));
        }
        return;
      }
    }
    // Every save succeeded: the state read here would still be the one before the saves (it updates on the next
    // render), so the results above decide
    quit();
  };

  return (
    <Modal title="Save your changes before quitting?" onClose={() => !saving && setAsking(false)}>
      <div className="confirm">
        <div className="muted">
          {dirty.length > 1 ? "These builds have changes that are not saved:" : "This build has changes that are not saved:"}
          <ul className="quit-list">
            {dirty.map((t) => (
              <li key={t.id}>{t.title || "Untitled build"}</li>
            ))}
          </ul>
        </div>
        <div className="confirm-actions">
          <button className="btn ghost" disabled={saving} onClick={() => setAsking(false)}>
            Cancel
          </button>
          <button className="btn ghost danger" disabled={saving} onClick={quit}>
            Quit without saving
          </button>
          <button className="btn primary" autoFocus disabled={saving} onClick={() => void saveAndQuit()}>
            {saving ? "Saving…" : "Save and quit"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
