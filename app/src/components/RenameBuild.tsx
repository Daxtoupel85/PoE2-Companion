// Rename the open build: a small dialog, opened from the Dashboard title or the build menu.
import { useState } from "react";
import * as api from "../api";
import { useStore } from "../store";
import { Modal } from "./ui";

export function RenameBuildModal({ onClose }: { onClose: () => void }) {
  const store = useStore();
  const [name, setName] = useState(store.overview?.name ?? "");
  return (
    <Modal title="Rename build" onClose={onClose}>
      <form
        className="save-as"
        onSubmit={async (e) => {
          e.preventDefault();
          const n = name.trim();
          if (!n) return;
          onClose();
          if (n !== store.overview?.name) await store.mutate("Renaming the build…", () => api.setBuildName(n));
        }}
      >
        <label className="field">
          <span>Name</span>
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} onFocus={(e) => e.currentTarget.select()} />
        </label>
        <div className="row gap">
          <span className="grow" />
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={!name.trim()}>
            Rename
          </button>
        </div>
      </form>
    </Modal>
  );
}
