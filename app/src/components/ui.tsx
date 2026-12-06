// Small shared components: PoB coloured text, modal window, calculation breakdown.
import { useEffect, useState, type ReactNode, useRef } from "react";
import { createPortal } from "react-dom";
import type { BreakdownSection, Seg } from "../api";

export function Segs({ segs, className }: { segs?: Seg[]; className?: string }) {
  if (!segs) return null;
  return (
    <span className={className}>
      {segs.map((s, i) => (
        <span key={i} style={s.c ? { color: s.c } : undefined}>
          {s.t}
        </span>
      ))}
    </span>
  );
}

export function segsText(segs?: Seg[]) {
  return (segs ?? []).map((s) => s.t).join("");
}

// Open modals, innermost last: Escape closes only the one on top (a gem picker over a group editor, for example).
const modalStack: object[] = [];

export function Modal({ title, onClose, children, wide }: { title: ReactNode; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const me = {};
    modalStack.push(me);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && modalStack[modalStack.length - 1] === me && close.current();
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      modalStack.splice(modalStack.indexOf(me), 1);
    };
  }, []);
  // On the body: a modal opened from inside a block is never clipped by it (or placed against it)
  return createPortal(
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? "wide" : ""}`} role="dialog">
        <header className="modal-head">
          <h3>{title}</h3>
          <button className="btn ghost small" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </header>
        <div className="modal-body">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

// ---------------------------------------------------------------------------
// Confirmation dialog in the app's style (the system one looks foreign and blocks the window).

type ConfirmReq = { title: string; body?: ReactNode; confirm: string; danger?: boolean; resolve: (ok: boolean) => void };
let showConfirm: ((r: ConfirmReq) => void) | null = null;

/** Asks before a destructive action. Resolves to true when the user confirms. */
export function confirmAction(title: string, opts: { body?: ReactNode; confirm?: string; danger?: boolean } = {}): Promise<boolean> {
  return new Promise((resolve) => {
    if (!showConfirm) return resolve(window.confirm(title));
    showConfirm({ title, body: opts.body, confirm: opts.confirm ?? "Confirm", danger: opts.danger ?? true, resolve });
  });
}

/** Mounted once (App): renders the pending confirmation. */
export function ConfirmHost() {
  const [req, setReq] = useState<ConfirmReq | null>(null);
  useEffect(() => {
    showConfirm = setReq;
    return () => {
      showConfirm = null;
    };
  }, []);
  if (!req) return null;
  const done = (ok: boolean) => {
    req.resolve(ok);
    setReq(null);
  };
  return (
    <Modal title={req.title} onClose={() => done(false)}>
      <div className="confirm">
        {req.body && <div className="muted">{req.body}</div>}
        <div className="confirm-actions">
          <button className="btn ghost" onClick={() => done(false)}>
            Cancel
          </button>
          <button className={`btn ${req.danger ? "danger" : "primary"}`} autoFocus onClick={() => done(true)}>
            {req.confirm}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** Shows a calculation breakdown as PoB produces it (calculation lines + modifier tables). */
export function Breakdown({ sections }: { sections: BreakdownSection[] }) {
  if (sections.length === 0) return <p className="muted">No breakdown available for this value.</p>;
  return (
    <div className="breakdown">
      {sections.map((s, i) =>
        s.type === "text" ? (
          <div key={i} className="bd-text">
            {s.lines.map((l, j) => (
              <div key={j}>
                <Segs segs={l} />
              </div>
            ))}
          </div>
        ) : (
          <div key={i} className="bd-table">
            {s.label && <h4>{s.label}</h4>}
            <table className="grid compact">
              <thead>
                <tr>
                  {s.cols.map((c) => (
                    <th key={c.key} className={c.right ? "num" : ""}>
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {s.rows.map((r, j) => (
                  <tr key={j}>
                    {r.map((cell, k) => (
                      <td key={k} className={s.cols[k]?.right ? "num" : ""}>
                        <Segs segs={cell} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            {s.footer && <p className="muted small pre">{s.footer}</p>}
          </div>
        ),
      )}
    </div>
  );
}

/** Window that loads and shows a calculation breakdown. */
export function BreakdownModal({ title, load, onClose }: { title: ReactNode; load: () => Promise<BreakdownSection[]>; onClose: () => void }) {
  const [data, setData] = useState<BreakdownSection[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    load().then(setData, (e) => setErr(String(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <Modal title={title} onClose={onClose} wide>
      {err ? <p className="neg">{err}</p> : data ? <Breakdown sections={data} /> : <p className="muted">Calculating…</p>}
    </Modal>
  );
}
