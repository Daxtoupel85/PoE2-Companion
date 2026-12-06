import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { getCurrentWindow } from "@tauri-apps/api/window";
// Bundled font (works offline): Inter, plain and very readable for numbers.
import "./fonts.css";
import "./styles.css";

// The same page serves the main window and the in-game overlay window (see src-tauri/src/overlay.rs).
const isOverlay = getCurrentWindow().label === "overlay";
if (isOverlay) document.documentElement.classList.add("overlay-root");

// Interface errors go to the app's log (Settings > Report a problem).
void import("./api").then(({ logError }) => {
  const where = isOverlay ? "overlay" : "main";
  window.addEventListener("error", (e) => void logError(where, `${e.message} (${e.filename}:${e.lineno})`));
  window.addEventListener("unhandledrejection", (e) => void logError(where, `unhandled: ${e.reason instanceof Error ? e.reason.stack ?? e.reason.message : String(e.reason)}`));
});

// Each window loads only its own code: the overlay stays small and quick to show.
const root = createRoot(document.getElementById("root")!);
if (isOverlay) {
  void import("./overlay/OverlayApp").then(({ OverlayApp }) =>
    root.render(
      <StrictMode>
        <OverlayApp />
      </StrictMode>,
    ),
  );
} else {
  // ?engine=1: the split view's right pane showing another build (see BuildFrame in App.tsx)
  const pane = new URLSearchParams(window.location.search).get("engine") === "1";
  if (pane) document.documentElement.classList.add("pane-root");
  void Promise.all([import("./store"), import("./App")]).then(([{ StoreProvider }, { App, PaneApp }]) =>
    root.render(
      <StrictMode>
        <StoreProvider>{pane ? <PaneApp /> : <App />}</StoreProvider>
      </StrictMode>,
    ),
  );
}
