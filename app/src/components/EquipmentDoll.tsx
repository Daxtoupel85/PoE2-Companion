// Equipment doll (weapons, armour, jewellery, flasks, charms) with item images,
// rarity-coloured border, item sets and weapons I / II. Hover = full tooltip.
import { useEffect, useRef, useState } from "react";
import { itemMenu } from "./itemActions";
import * as api from "../api";
import { useStore } from "../store";
import { hoverTip } from "./hovertip";
import { ItemArt } from "./sprites";
import { slotName } from "../itemTypes";
import { ContextMenu, type MenuAction } from "./ContextMenu";
import { openItemEditor } from "./ItemEditor";

// Position (px) of each slot in a 420 x 420 frame
const LAYOUT: Record<string, { x: number; y: number; w: number; h: number }> = {
  "Weapon 1": { x: 4, y: 16, w: 96, h: 192 },
  Helmet: { x: 162, y: 8, w: 96, h: 96 },
  "Weapon 2": { x: 320, y: 16, w: 96, h: 192 },
  "Ring 1": { x: 106, y: 158, w: 50, h: 50 },
  "Body Armour": { x: 162, y: 110, w: 96, h: 144 },
  Amulet: { x: 264, y: 102, w: 50, h: 50 },
  "Ring 2": { x: 264, y: 158, w: 50, h: 50 },
  Gloves: { x: 58, y: 214, w: 98, h: 98 },
  Belt: { x: 162, y: 260, w: 96, h: 48 },
  Boots: { x: 264, y: 214, w: 98, h: 98 },
  "Flask 1": { x: 76, y: 318, w: 50, h: 98 },
  "Charm 1": { x: 132, y: 342, w: 48, h: 48 },
  "Charm 2": { x: 186, y: 342, w: 48, h: 48 },
  "Charm 3": { x: 240, y: 342, w: 48, h: 48 },
  "Flask 2": { x: 294, y: 318, w: 50, h: 98 },
};

export const DOLL_SLOTS = Object.keys(LAYOUT);
const DOLL_SIZE = 420;

/** Zoom that fits the 420 px doll in its panel (narrow split view, small window); never above 1. */
function useFitZoom() {
  const ref = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setZoom(Math.min(1, el.clientWidth / DOLL_SIZE)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { ref, zoom };
}

export function EquipmentDoll({
  data,
  selected,
  onSelect,
  compact,
}: {
  data: api.ItemsData;
  selected?: string | null;
  onSelect?: (slot: api.ItemSlot) => void;
  compact?: boolean;
}) {
  const store = useStore();
  const fit = useFitZoom();
  // Right-click on a slot: what can be done with its item
  const [menu, setMenu] = useState<{ slot: api.ItemSlot; x: number; y: number } | null>(null);
  const menuActions = (s: api.ItemSlot): MenuAction[] => {
    const it = s.item;
    if (!it || !s.itemId) return [{ label: "Create an item…", onClick: () => openItemEditor({ mode: "create", slot: s.name }) }];
    return itemMenu(store, { id: s.itemId, name: it.name, rarity: it.rarity, slot: s.name });
  };
  const ws = data.weaponSet ?? (data.secondWeapons ? 2 : 1);
  // A third set only with "Gain an additional Weapon Set" (PoB 1.0)
  const wsCount = Math.max(data.weaponSets ?? 2, ws);
  const bySlot = new Map(data.slots.map((s) => [s.name, s]));
  // With weapons II or III, the weapon slots shown are those of that set.
  const SUFFIX = ["", " Swap", " Set 3"];
  const shown = (name: string) => (ws > 1 && name.startsWith("Weapon") ? (bySlot.get(`${name}${SUFFIX[ws - 1]}`) ?? bySlot.get(name)) : bySlot.get(name));

  return (
    <div className={`equip-panel ${compact ? "compact" : ""}`} ref={fit.ref}>
      {!compact && data.sets.length > 0 && (
        <div className="equip-sets">
          {data.sets.map((s, i) => (
            <button
              key={s.id}
              className={s.id === data.activeSet ? "on" : ""}
              title={s.title}
              onClick={() => s.id !== data.activeSet && store.mutate("Switching item set…", () => api.setItemSet({ id: s.id }))}
            >
              Set {i + 1}
            </button>
          ))}
          <button className="add" title="New set (copy of the current set)" onClick={() => store.mutate("Creating item set…", () => api.setItemSet({ new: true }))}>
            +
          </button>
        </div>
      )}
      <div className="doll2" style={fit.zoom < 1 ? { zoom: fit.zoom } : undefined}>
        {(["Weapon 1", "Weapon 2"] as const).map((w) => (
          <div key={w} className="weapon-swap" style={{ left: LAYOUT[w].x + LAYOUT[w].w / 2 - (wsCount === 3 ? 26 : 17), top: LAYOUT[w].y - 16 }}>
            {[1, 2, 3].slice(0, wsCount).map((n) => (
              <button
                key={n}
                className={ws === n ? "on" : ""}
                onClick={() => ws !== n && store.mutate(`Weapons ${"I".repeat(n)}…`, () => api.setItemSet({ weaponSet: n, secondWeapons: n === 2 }))}
              >
                {"I".repeat(n)}
              </button>
            ))}
          </div>
        ))}
        {DOLL_SLOTS.map((name) => {
          const s = shown(name);
          const pos = LAYOUT[name];
          const item = s?.item;
          return (
            <div
              key={name}
              className={`eq-slot ${item ? `rarity-${item.rarity.toLowerCase()}` : "empty"} ${s && selected === s.name ? "selected" : ""} ${s ? "" : "missing"} ${
                s?.active === false ? "inactive" : ""
              }`}
              style={{ left: pos.x, top: pos.y, width: pos.w, height: pos.h }}
              onClick={() => s && onSelect?.(s)}
              onContextMenu={(e) => {
                if (!s) return;
                e.preventDefault();
                setMenu({ slot: s, x: e.clientX, y: e.clientY });
              }}
              {...(s && item && s.itemId ? hoverTip(`item:${s.itemId}:${s.name}`, () => api.itemTooltip(s.itemId!, s.name), <ItemArt item={item} />) : {})}
              title={item ? undefined : s ? `${slotName(s.name)} (empty)` : undefined}
            >
              <ItemArt item={item} slot={s?.name ?? name} />
              {item?.sockets && <Sockets sockets={item.sockets} />}
            </div>
          );
        })}
      </div>
      {menu && <ContextMenu x={menu.x} y={menu.y} actions={menuActions(menu.slot)} onClose={() => setMenu(null)} />}
    </div>
  );
}

/** Item sockets, shown over the image on hover (as in game). */
function Sockets({ sockets }: { sockets: NonNullable<api.ItemSummary["sockets"]> }) {
  return (
    <div className="eq-sockets" aria-label={`${sockets.length} socket(s)`}>
      {sockets.map((k, i) => (
        <span key={i} className={`eq-socket ${k.name ? "filled" : ""}`} title={k.name ? `${k.name}${k.mods.length ? ": " + k.mods.join(", ") : ""}` : "Empty socket"}>
          {k.name && <ItemArt item={{ name: k.name, baseName: k.name, rarity: "NORMAL" }} />}
        </span>
      ))}
    </div>
  );
}
