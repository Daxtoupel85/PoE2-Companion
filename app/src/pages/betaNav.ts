// Beta Features navigation, kept apart from the page so the app can redirect links without loading the beta tools.
export const BETA_TABS = ["craft", "dummy", "ai"] as const;
export type BetaTab = (typeof BETA_TABS)[number];
export const BETA_KEY = "beta:tab";
export const BETA_EVENT = "studio:beta-tab";
export const isBeta = (id: string): id is BetaTab => (BETA_TABS as readonly string[]).includes(id);

/** The page id to open for `id`: a beta tool ("craft", "dummy", "ai") opens the Beta Features tab on that tool. */
export function betaAlias(id: string): string {
  if (!isBeta(id)) return id;
  localStorage.setItem(BETA_KEY, id);
  window.dispatchEvent(new Event(BETA_EVENT));
  return "beta";
}
