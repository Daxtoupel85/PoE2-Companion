// Tab navigation with highlighting: the optimizer (or the Dashboard) asks "show me this passive /
// this gem / this slot", we switch tabs and the target page picks up the pending request.

export type Focus =
  | { kind: "tree"; id: number }
  | { kind: "skills"; group: number; gem?: string }
  | { kind: "items"; slot: string };

const EVENT = "studio:focus";
const pending = new Map<Focus["kind"], Focus & { key: number }>();
let key = 0;

/** Go to another tab (listened to by App). */
export function goToPage(id: string) {
  window.dispatchEvent(new CustomEvent("studio:page", { detail: id }));
}

/** Switches tab and highlights the element. */
export function focusOn(f: Focus) {
  pending.set(f.kind, { ...f, key: ++key });
  window.dispatchEvent(new Event(EVENT));
  goToPage(f.kind);
}

/** Takes (and consumes) the pending request for a page. */
export function takeFocus<K extends Focus["kind"]>(kind: K): (Extract<Focus, { kind: K }> & { key: number }) | null {
  const f = pending.get(kind);
  if (!f) return null;
  pending.delete(kind);
  return f as Extract<Focus, { kind: K }> & { key: number };
}

export const FOCUS_EVENT = EVENT;
