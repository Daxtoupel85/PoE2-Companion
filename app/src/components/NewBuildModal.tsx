// New build: name, class and ascendancy chosen up front (the ascendancy can still be changed on the tree).
import { useEffect, useState } from "react";
import * as api from "../api";
import { useStore } from "../store";
import { Modal } from "./ui";

export function NewBuildModal({ onClose }: { onClose: () => void }) {
  const store = useStore();
  const [classes, setClasses] = useState<api.ClassChoice[] | null>(null);
  const [name, setName] = useState("");
  const [classId, setClassId] = useState<number | null>(null);
  const [ascId, setAscId] = useState(0);
  useEffect(() => {
    api.classList().then(
      (list) => {
        setClasses(list);
        setClassId((c) => c ?? list[0]?.id ?? null);
      },
      () => setClasses([]),
    );
  }, []);
  const cls = classes?.find((c) => c.id === classId);
  return (
    <Modal title="New build" onClose={onClose}>
      <form
        className="save-as"
        onSubmit={async (e) => {
          e.preventDefault();
          onClose();
          await store.openBlank({ name: name.trim() || undefined, classId: classId ?? undefined, ascId });
        }}
      >
        <label className="field">
          <span>Name</span>
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="New build" />
        </label>
        <label className="field">
          <span>Class</span>
          <select
            value={classId ?? ""}
            disabled={!classes?.length}
            onChange={(e) => {
              setClassId(Number(e.target.value));
              setAscId(0);
            }}
          >
            {classes?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Ascendancy</span>
          <select value={ascId} disabled={!cls} onChange={(e) => setAscId(Number(e.target.value))}>
            <option value={0}>None</option>
            {cls?.ascendancies.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        <div className="row gap">
          <span className="grow" />
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary">
            Create build
          </button>
        </div>
      </form>
    </Modal>
  );
}
