// Right-click menu: a list of actions at the pointer, closed by a click elsewhere, Escape or leaving the window.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export interface MenuAction {
  label: string;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
  /** Draws a separator above this action */
  separated?: boolean;
}

export function ContextMenu({ x, y, actions, onClose }: { x: number; y: number; actions: MenuAction[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });
  // Kept inside the window
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({ left: Math.max(8, Math.min(x, window.innerWidth - r.width - 8)), top: Math.max(8, Math.min(y, window.innerHeight - r.height - 8)) });
    el.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, [x, y]);
  useEffect(() => {
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== "Escape") return;
      if (e.target instanceof Node && ref.current?.contains(e.target) && !(e instanceof KeyboardEvent)) return;
      onClose();
    };
    window.addEventListener("pointerdown", close, true);
    window.addEventListener("keydown", close);
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("pointerdown", close, true);
      window.removeEventListener("keydown", close);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
    };
  }, [onClose]);
  return createPortal(
    <div ref={ref} className="tab-menu context-menu" role="menu" style={pos} onContextMenu={(e) => e.preventDefault()}>
      {actions.map((a) => (
        <button
          key={a.label}
          role="menuitem"
          className={`tab-menu-item ${a.danger ? "danger" : ""} ${a.separated ? "separated" : ""}`}
          disabled={a.disabled}
          onClick={() => {
            onClose();
            a.onClick();
          }}
        >
          {a.label}
        </button>
      ))}
    </div>,
    document.body,
  );
}
