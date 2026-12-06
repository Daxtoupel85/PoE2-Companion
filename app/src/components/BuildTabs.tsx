// Build tabs, like a browser's: one per open build, above the top bar once a second build is open. Click to switch, middle-click or × to close,
// + (Ctrl+T) for a new tab, right-click to show a build beside the open one in the split view.
import { useEffect, useRef, useState } from "react";
import { useStore, type BuildTab } from "../store";

export function BuildTabs({ splitTab, onSplitTab }: { splitTab: string | null; onSplitTab: (id: string | null) => void }) {
  const { tabs, activeTab, switchTab, closeTab, newTab, busy } = useStore();
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const strip = useRef<HTMLDivElement>(null);

  // Ctrl+T new tab, Ctrl+W close it, Ctrl+Tab / Ctrl+Shift+Tab next / previous
  const live = useRef({ tabs, activeTab, switchTab, closeTab, newTab });
  live.current = { tabs, activeTab, switchTab, closeTab, newTab };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.altKey || e.metaKey) return;
      const { tabs, activeTab, switchTab, closeTab, newTab } = live.current;
      const k = e.key.toLowerCase();
      if (k === "t" && !e.shiftKey) {
        e.preventDefault();
        void newTab();
      } else if (k === "w" && !e.shiftKey) {
        e.preventDefault();
        void closeTab(activeTab);
      } else if (e.key === "Tab" && tabs.length > 1) {
        e.preventDefault();
        const i = tabs.findIndex((t) => t.id === activeTab);
        void switchTab(tabs[(i + (e.shiftKey ? -1 : 1) + tabs.length) % tabs.length].id);
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  useEffect(() => {
    if (!menu) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== "Escape") return;
      if (e.target instanceof Element && e.target.closest(".build-tab-menu")) return;
      setMenu(null);
    };
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", close);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", close);
      window.removeEventListener("blur", close);
    };
  }, [menu]);

  // The active tab stays in view when the strip scrolls
  useEffect(() => {
    strip.current?.querySelector<HTMLElement>(".build-tab.active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeTab, tabs.length]);

  const menuTab = menu && tabs.find((t) => t.id === menu.id);
  // One build: no strip (the top bar's button opens another build in a new tab)
  if (tabs.length < 2) return null;
  return (
    <div className="build-tabs" role="tablist" aria-label="Open builds">
      <div className="build-tabs-strip" ref={strip} onWheel={(e) => strip.current && (strip.current.scrollLeft += e.deltaY)}>
        {tabs.map((t) => (
          <Tab
            key={t.id}
            tab={t}
            active={t.id === activeTab}
            beside={t.id === splitTab}
            disabled={!!busy}
            onPick={() => void switchTab(t.id)}
            onClose={() => void closeTab(t.id)}
            onMenu={(x, y) => setMenu({ id: t.id, x, y })}
          />
        ))}
        <button className="build-tab-new" onClick={() => void newTab()} disabled={!!busy} title="New tab (Ctrl+T)" aria-label="New tab">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden>
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>
      </div>
      {menu && menuTab && (
        <div className="tab-menu build-tab-menu" role="menu" style={{ left: Math.min(menu.x, window.innerWidth - 280), top: menu.y + 4 }}>
          {menuTab.id !== activeTab && !menuTab.empty && menuTab.id !== splitTab && (
            <MenuItem strong onClick={() => (setMenu(null), onSplitTab(menuTab.id))}>
              Show beside the open build
            </MenuItem>
          )}
          {menuTab.id === splitTab && <MenuItem onClick={() => (setMenu(null), onSplitTab(null))}>Stop showing it beside</MenuItem>}
          <MenuItem onClick={() => (setMenu(null), void closeTab(menuTab.id))}>Close tab</MenuItem>
          {tabs.length > 1 && (
            <MenuItem
              onClick={async () => {
                setMenu(null);
                for (const t of tabs) if (t.id !== menuTab.id) await closeTab(t.id);
              }}
            >
              Close the other tabs
            </MenuItem>
          )}
        </div>
      )}
    </div>
  );
}

function MenuItem({ children, onClick, strong }: { children: React.ReactNode; onClick: () => void; strong?: boolean }) {
  return (
    <button role="menuitem" className={`tab-menu-item ${strong ? "strong" : ""}`} onClick={onClick}>
      {children}
    </button>
  );
}

function Tab({
  tab,
  active,
  beside,
  disabled,
  onPick,
  onClose,
  onMenu,
}: {
  tab: BuildTab;
  active: boolean;
  beside: boolean;
  disabled: boolean;
  onPick: () => void;
  onClose: () => void;
  onMenu: (x: number, y: number) => void;
}) {
  const tip = [tab.title, tab.sub, tab.path, tab.dirty ? "Not saved" : "", beside ? "Shown in the split view" : ""].filter(Boolean).join("\n");
  return (
    <div
      className={`build-tab ${active ? "active" : ""} ${beside ? "beside" : ""} ${tab.empty ? "blank" : ""}`}
      role="tab"
      aria-selected={active}
      title={tip}
      onMouseDown={(e) => {
        if (e.button === 1) e.preventDefault();
      }}
      onAuxClick={(e) => {
        if (e.button === 1) onClose();
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        const r = e.currentTarget.getBoundingClientRect();
        onMenu(e.clientX, r.bottom);
      }}
    >
      <button className="build-tab-main" onClick={onPick} disabled={disabled && !active} tabIndex={active ? 0 : -1}>
        {beside && (
          <svg className="build-tab-beside" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden>
            <rect x="3" y="4" width="18" height="16" rx="2.5" />
            <path d="M12 4v16" />
          </svg>
        )}
        <span className="build-tab-title">{tab.title}</span>
      </button>
      <button className={`build-tab-close ${tab.dirty ? "dirty" : ""}`} onClick={onClose} aria-label={`Close ${tab.title}`} title={tab.dirty ? "Not saved. Close (Ctrl+W)" : "Close (Ctrl+W)"}>
        <span className="build-tab-dot" aria-hidden />
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden>
          <path d="M6 6l12 12M18 6 6 18" />
        </svg>
      </button>
    </div>
  );
}
