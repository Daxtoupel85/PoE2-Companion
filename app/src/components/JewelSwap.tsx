// Items tab: replace the jewel of a tree socket (or fill an empty one). The window shows where the socket sits on
// the tree, then the build's jewels kept aside (measured by the engine in that socket), then recommendations
// (uniques measured the same way, bases to craft a rare on).
import { useEffect, useState } from "react";
import * as api from "../api";
import { useStore } from "../store";
import { hoverTip } from "./hovertip";
import { ItemArt } from "./sprites";
import { Modal } from "./ui";
import { Deltas, Recommended, canRecraft } from "./SlotFocus";
import { TreeMiniMap, socketNode } from "./TreeMiniMap";
import { sendRecraft } from "../craft/handoff";
import { fitsSlot, RARITY_COLOR } from "../itemTypes";

type Db = { uniques: api.DbEntry[]; bases: api.DbEntry[] };

export function JewelSwap({ slot, items, db, onClose }: { slot: api.ItemSlot; items: api.ItemSummary[]; db: Db | null; onClose: () => void }) {
  const store = useStore();
  const node = socketNode(slot.name);
  const cur = slot.item;
  // Jewels of the build that sit in no slot and fit this one
  const spare = items.filter((i) => !i.slot && fitsSlot(i.type, slot.name));
  const [before, setBefore] = useState<api.SlotSample | null>(null);
  const [measured, setMeasured] = useState<Map<string, { after?: api.SlotSample; failed?: boolean }>>(new Map());
  const spareKey = spare.map((i) => i.id).join(",");
  useEffect(() => {
    let live = true;
    setMeasured(new Map());
    api.slotCompare(slot.name, spare.map((i) => ({ kind: "build" as const, key: String(i.id) })), true).then(
      (r) => {
        if (!live) return;
        setBefore(r.before ?? null);
        setMeasured(new Map(r.items.map((x) => [x.key, { after: x.after, failed: !x.after }])));
      },
      () => live && setMeasured(new Map(spare.map((i) => [String(i.id), { failed: true }]))),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slot.name, spareKey, store.version]);

  const equip = (it: api.ItemSummary) => {
    onClose();
    void store.mutate(`Socketing ${it.name}…`, () => api.equipItem(slot.name, it.id));
  };
  // Most damage first (or most eHP for a build without damage), unmeasured last
  const gain = (id: number) => {
    const a = measured.get(String(id))?.after;
    if (!a || !before) return -Infinity;
    return before.dps > 0 ? a.dps - before.dps : a.ehp - before.ehp;
  };
  const rows = [...spare].sort((a, b) => gain(b.id) - gain(a.id));

  return (
    <Modal title={cur ? `Replace ${cur.name}` : "Socket a jewel"} onClose={onClose} wide>
      <div className="jewel-swap">
        <div className="jewel-swap-head">
          {node != null && <TreeMiniMap node={node} size={150} />}
          <div className="jewel-swap-cur">
            <span className="muted small">{slot.nodeName && slot.nodeName !== "Jewel Socket" ? `Tree socket, ${slot.nodeName}` : "Tree socket"}</span>
            {cur ? (
              <span className="jewel-swap-name">
                <span className={`thumb-box rarity-${cur.rarity.toLowerCase()}`}>
                  <ItemArt item={cur} slot={slot.name} />
                </span>
                <span style={{ color: RARITY_COLOR[cur.rarity] }}>{cur.name}</span>
              </span>
            ) : (
              <span className="muted">Empty socket</span>
            )}
            {cur && slot.itemId && canRecraft(cur) && (
              <button
                className="btn small"
                onClick={() => {
                  onClose();
                  sendRecraft({ itemId: slot.itemId!, slot: slot.name });
                }}
                title="Open this jewel in the Craft simulator"
              >
                Recraft this jewel
              </button>
            )}
          </div>
        </div>

        <details className="jewel-swap-sec" open>
          <summary>
            Your jewels not socketed <span className="muted">{spare.length}</span>
          </summary>
          {spare.length === 0 ? (
            <p className="muted small">Every jewel of the build is socketed. Paste one (Ctrl+V) or pick a recommendation below.</p>
          ) : (
            <ul className="reco-list">
              {rows.map((it) => {
                const m = measured.get(String(it.id));
                return (
                  <li
                    key={it.id}
                    onClick={() => equip(it)}
                    title="Click: socket it here"
                    {...hoverTip(`item:${it.id}:${slot.name}:true`, () => api.itemTooltip(it.id, slot.name, true), <ItemArt item={it} />)}
                  >
                    <span className={`thumb-box rarity-${it.rarity.toLowerCase()}`}>
                      <ItemArt item={it} />
                    </span>
                    <span className="reco-main">
                      <span style={{ color: RARITY_COLOR[it.rarity] }}>{it.name}</span>
                      <span className="muted small">{it.baseName}</span>
                    </span>
                    <Deltas before={before} after={m?.after} failed={m?.failed} />
                  </li>
                );
              })}
            </ul>
          )}
        </details>

        <details className="jewel-swap-sec" open>
          <summary>Recommended</summary>
          <Recommended slot={slot} db={db} onPicked={onClose} />
        </details>
      </div>
    </Modal>
  );
}
