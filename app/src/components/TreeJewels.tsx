// Jewels socketed in the passive tree, as a row of tiles (under the equipment doll on Items and the Dashboard).
// Hover = the item and where it sits on the tree; click = what the page does with it. With `emptySockets`, the
// allocated sockets with no jewel come after, to fill them in one click.
import * as api from "../api";
import { openItemEditor } from "./ItemEditor";
import { itemMenu } from "./itemActions";
import { useContextMenu } from "./ContextMenu";
import { useStore } from "../store";
import { hoverTip } from "./hovertip";
import { ItemArt } from "./sprites";
import { TreeMiniMap, socketNode } from "./TreeMiniMap";

export function TreeJewels({
  data,
  onPick,
  emptySockets = false,
  selected,
}: {
  data: api.ItemsData;
  onPick: (s: api.ItemSlot) => void;
  emptySockets?: boolean;
  /** Slot picked on the page (shown framed) */
  selected?: string | null;
}) {
  const store = useStore();
  const ctx = useContextMenu();
  const sockets = data.slots.filter((s) => socketNode(s.name) != null);
  const filled = sockets.filter((s) => s.item);
  const empty = emptySockets ? sockets.filter((s) => !s.item) : [];
  if (filled.length === 0 && empty.length === 0) return null;
  return (
    <div className="jewel-row-wrap">
      <div className="jewel-row-head">
        <span className="muted small">Jewels in the tree</span>
        {empty.length > 0 && <span className="muted small">{empty.length} empty socket{empty.length > 1 ? "s" : ""}: click one to fill it</span>}
      </div>
      <div className="jewel-row">
        {filled.map((s) => {
          const it = s.item!;
          const node = socketNode(s.name);
          return (
            <button
              key={s.name}
              className={`eq-slot jewel-tile rarity-${it.rarity.toLowerCase()} ${selected === s.name ? "selected" : ""}`}
              onClick={() => onPick(s)}
              onContextMenu={(e) => ctx.open(e, itemMenu(store, { id: s.itemId!, name: it.name, rarity: it.rarity, slot: s.name }))}
              aria-label={`${it.name}, tree socket`}
              {...hoverTip(
                `item:${s.itemId}:${s.name}:false`,
                () => api.itemTooltip(s.itemId!, s.name, false),
                <ItemArt item={it} />,
                <TreeMiniMap node={node!} />,
              )}
            >
              <ItemArt item={it} />
            </button>
          );
        })}
        {empty.map((s) => (
            <button
              key={s.name}
              className={`eq-slot jewel-tile empty-socket ${selected === s.name ? "selected" : ""}`}
              onClick={() => onPick(s)}
              onContextMenu={(e) =>
                ctx.open(e, [
                  { label: "Pick a jewel…", onClick: () => onPick(s) },
                  { label: "Create a jewel…", onClick: () => openItemEditor({ mode: "create", slot: s.name }) },
                ])
              }
              aria-label="Empty socket: pick a jewel of the build or paste one (Ctrl+V)"
              title="Empty socket: click, then pick a jewel of the build or paste one (Ctrl+V)"
              {...hoverTip(`socket:${s.name}`, async () => ({ lines: [] }), undefined, <TreeMiniMap node={socketNode(s.name)!} />)}
            />
          ))}
      </div>
      {ctx.menu}
    </div>
  );
}
