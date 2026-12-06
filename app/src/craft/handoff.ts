// Best craft (Droptimizer) -> Craft tab: the chosen base, item level and affixes become the wanted affixes of the cost estimate.
// Items tab -> Craft tab: an equipped item is loaded in the simulator to try currencies on it.
// Kept apart from the Craft page so the other tabs do not load the whole page to send it.
export interface CraftHandoff {
  base: string;
  ilvl: number;
  /** Affix ids chosen by the best craft: each is wanted at its tier or better */
  ids: string[];
  /** Shown above the estimate ("Best craft for Full DPS") */
  from: string;
  /** Slot to compare with and add to (a tree jewel socket from the Items tab) */
  slot?: string;
}

/** A build item to recraft: the Craft page reads it from the engine (craftSimFrom). */
export interface RecraftHandoff {
  itemId: number;
  slot?: string;
}

let pending: CraftHandoff | null = null;
let pendingRecraft: RecraftHandoff | null = null;

export function sendToCraft(h: CraftHandoff) {
  pending = h;
  window.dispatchEvent(new CustomEvent("studio:page", { detail: "craft" }));
  window.dispatchEvent(new Event("studio:craft-handoff"));
}

export function takeHandoff(): CraftHandoff | null {
  const p = pending;
  pending = null;
  return p;
}

export function sendRecraft(h: RecraftHandoff) {
  pendingRecraft = h;
  window.dispatchEvent(new CustomEvent("studio:page", { detail: "craft" }));
  window.dispatchEvent(new Event("studio:craft-handoff"));
}

export function takeRecraft(): RecraftHandoff | null {
  const p = pendingRecraft;
  pendingRecraft = null;
  return p;
}
