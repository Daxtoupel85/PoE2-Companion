// Items tab: what the build wears (equipment doll with sets and weapons I / II, and under it the jewels socketed in
// the tree: hover = where it sits, click = replace it from a small window) and the build's items (what is worn, in
// slot order, and what was added to try it, which can be deleted). Clicking a slot picks it: the right block then shows
// what fits that slot (the build's items, recommended uniques and bases, with the engine's gain), and clicking an item
// puts it there. The whole catalogue of uniques and bases is the Database tab. Hover = full tooltip with the engine's comparison. The blocks can
// still be moved and resized like on the other pages.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { itemMenu } from "../components/itemActions";
import { useContextMenu } from "../components/ContextMenu";
import * as api from "../api";
import { usePageData } from "../hooks";
import { hoverTip } from "../components/hovertip";
import { EquipmentDoll } from "../components/EquipmentDoll";
import { openItemEditor, setCopyItem, setPasteSlot } from "../components/ItemEditor";
import { ItemArt } from "../components/sprites";
import { fitsSlot, kindOf, pieceOf, PIECES, RARITY_COLOR, slotName, type Piece } from "../itemTypes";
import { Board } from "../components/Board";
import { KindFilter, kindsFor, matchWords, PieceFilter, useItemDb } from "../components/ItemCatalog";
import { useStore } from "../store";
import { FOCUS_EVENT, takeFocus } from "../nav";
import { SlotFocus, canRecraft } from "../components/SlotFocus";
import { sendRecraft } from "../craft/handoff";
import { TreeMiniMap, socketNode } from "../components/TreeMiniMap";
import { JewelSwap } from "../components/JewelSwap";
import { TreeJewels } from "../components/TreeJewels";
import { confirmAction } from "../components/ui";

/** Opens the editor on a slot: the equipped item, or a new item for an empty slot. */
function editSlot(s: api.ItemSlot) {
  if (s.itemId) openItemEditor({ mode: "edit", itemId: s.itemId, slot: s.name, replaceId: s.itemId });
  else openItemEditor({ mode: "create", slot: s.name });
}

type Block = "build" | "unique" | "base";
const SLOT_ORDER = [
  "Weapon 1", "Weapon 2", "Helmet", "Body Armour", "Gloves", "Boots", "Amulet", "Ring 1", "Ring 2", "Ring 3", "Belt",
  "Flask 1", "Flask 2", "Charm 1", "Charm 2", "Charm 3", "Weapon 1 Swap", "Weapon 2 Swap",
];
/** Where an item comes in the lists: its slot when worn, else its kind of piece after every worn item. */
function gearRank(i: api.ItemSummary) {
  const s = i.slot ? SLOT_ORDER.indexOf(i.slot) : -1;
  if (s >= 0) return s;
  const p = (PIECES as readonly string[]).indexOf(pieceOf(i.type));
  return 100 + (p >= 0 ? p : 50);
}

/** Piece, type, order and search, in a block's title bar. */
function BlockFilters({ children, q, setQ, placeholder }: { children: ReactNode; q: string; setQ: (v: string) => void; placeholder: string }) {
  return (
    <div className="block-filters">
      {children}
      <input className="small-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} aria-label="Search" />
    </div>
  );
}

export function ItemsPage() {
  const store = useStore();
  const { data, error } = usePageData(api.getItems);
  const { db } = useItemDb();
  const [slot, setSlot] = useState<string | null>(null);
  /** Tree socket whose jewel is being replaced (the replace window) */
  const [swap, setSwap] = useState<string | null>(null);
  const [q, setQ] = useState<Record<Block, string>>({ build: "", unique: "", base: "" });
  const [piece, setPiece] = useState<Record<Block, Piece | "">>({ build: "", unique: "", base: "" });
  const [kind, setKind] = useState<Record<Block, string>>({ build: "", unique: "", base: "" });
  // Slot asked for from another tab (Dashboard, optimizer): pick it and open it in the editor
  const [wanted, setWanted] = useState(() => takeFocus("items")?.slot ?? null);
  useEffect(() => {
    const on = () => {
      const f = takeFocus("items");
      if (f) setWanted(f.slot);
    };
    window.addEventListener(FOCUS_EVENT, on);
    return () => window.removeEventListener(FOCUS_EVENT, on);
  }, []);
  useEffect(() => {
    if (!data || !wanted) return;
    const s = data.slots.find((x) => x.name === wanted);
    if (s) {
      setSlot(s.name);
      editSlot(s);
    }
    setWanted(null);
  }, [data, wanted]);
  // Ctrl+V while a slot is picked (a doll slot, an empty tree socket): the pasted item is made for it
  useEffect(() => {
    setPasteSlot(slot);
    return () => setPasteSlot(null);
  }, [slot]);
  // Ctrl+C while a slot is picked: its item, in the game's text format
  const pickedItemId = (slot && data?.slots.find((s) => s.name === slot)?.itemId) || null;
  useEffect(() => {
    setCopyItem(pickedItemId);
    return () => setCopyItem(null);
  }, [pickedItemId]);
  // A new slot or piece: the type picked for the previous one may not exist there
  useEffect(() => setKind({ build: "", unique: "", base: "" }), [slot]);

  const items = useMemo(() => {
    const words = q.build.toLowerCase().split(/\s+/).filter(Boolean);
    return (data?.items ?? []).filter(
      (i) =>
        (slot ? fitsSlot(i.type, slot) : !piece.build || pieceOf(i.type) === piece.build) &&
        (!kind.build || kindOf(i) === kind.build) &&
        matchWords(words, `${i.name} ${i.baseName} ${i.type}`, (i.sockets ?? []).flatMap((k) => k.mods)).ok,
    );
  }, [data, q.build, piece.build, kind.build, slot]);

  const ctx = useContextMenu();
  if (error) return <div className="page-inner neg">{error}</div>;
  if (!data) return <div className="page-inner muted">Loading…</div>;

  const picked = slot ? data.slots.find((s) => s.name === slot) : undefined;
  const pick = (s: api.ItemSlot) => setSlot((cur) => (cur === s.name ? null : s.name));
  const clearSlot = () => setSlot(null);

  const lists: Record<Block, { type: string; subType?: string }[]> = { build: data.items, unique: db?.uniques ?? [], base: db?.bases ?? [] };
  const filters = (k: Block, placeholder: string) => (
    <BlockFilters q={q[k]} setQ={(v) => setQ({ ...q, [k]: v })} placeholder={placeholder}>
      <PieceFilter value={piece[k]} onChange={(p) => (setPiece({ ...piece, [k]: p }), setKind({ ...kind, [k]: "" }))} slot={slot} onClearSlot={clearSlot} />
      <KindFilter kinds={kindsFor(lists[k], slot, piece[k])} value={kind[k]} onChange={(v) => setKind({ ...kind, [k]: v })} />
    </BlockFilters>
  );

  /** `markWorn`: lists mixing worn and unworn items (a picked slot) mark the worn ones */
  const itemRow = (it: api.ItemSummary, markWorn = false) => {
    const here = slot && it.slot === slot;
    const node = socketNode(it.slot);
    return (
      <li
        key={it.id}
        className={here ? "selected" : ""}
        onClick={() =>
          slot && !here
            ? void store.mutate(`Equipping ${it.name}…`, () => api.equipItem(slot, it.id))
            : openItemEditor({ mode: "edit", itemId: it.id, slot: it.slot ?? undefined, replaceId: it.id })
        }
        title={slot && !here ? `Click: equip in ${slotName(slot)}` : undefined}
        onContextMenu={(e) =>
          ctx.open(e, [
            ...itemMenu(store, it, slot),
            ...(node != null ? [{ label: "Replace with another jewel…", onClick: () => setSwap(it.slot!) }] : []),
          ])
        }
        {...hoverTip(
          `item:${it.id}:${slot ?? it.slot ?? ""}:${!it.slot || (!!slot && !here)}`,
          () => api.itemTooltip(it.id, slot ?? it.slot, !it.slot || (!!slot && !here)),
          <ItemArt item={it} />,
          node != null && (!slot || here) ? <TreeMiniMap node={node} /> : undefined,
        )}
      >
        <span className={`thumb-box rarity-${it.rarity.toLowerCase()}`}>
          <ItemArt item={it} />
        </span>
        <span className="grow" style={{ color: RARITY_COLOR[it.rarity] }}>
          {it.name}
        </span>
        {markWorn && it.slot ? (
          // Worn: an accent mark in place of the slot ("Equipped" for a tree socket, else the slot, e.g. Left ring)
          <span className="worn-mark item-slot" title={`Currently equipped: ${slotName(it.slot)}`}>
            {socketNode(it.slot) != null ? "Equipped" : slotName(it.slot)}
          </span>
        ) : (
          <span className="muted small item-slot">{it.slot ? slotName(it.slot) : pieceOf(it.type)}</span>
        )}
        {(node != null || canRecraft(it) || !it.slot) && (
          <span className="row-hover">
            {node != null && (
              <button
                className="btn small ghost row-action"
                onClick={(e) => {
                  e.stopPropagation();
                  setSwap(it.slot!);
                }}
                title="Replace this jewel: your other jewels, then recommendations"
              >
                Replace
              </button>
            )}
            {canRecraft(it) && (
              <button
                className="btn small ghost row-action"
                onClick={(e) => {
                  e.stopPropagation();
                  sendRecraft({ itemId: it.id, slot: it.slot ?? undefined });
                }}
                title="Open this item in the Craft simulator"
              >
                Recraft
              </button>
            )}
            {!it.slot && (
              <button
                className="btn small ghost row-action danger"
                onClick={(e) => {
                  e.stopPropagation();
                  void store
                    .mutate(`Deleting ${it.name}…`, async () => (await api.deleteItem(it.id), true))
                    .then((ok) => ok && store.notify(`${it.name} deleted (Ctrl+Z to undo)`));
                }}
                title="Delete this item from the build"
              >
                Delete
              </button>
            )}
          </span>
        )}
      </li>
    );
  };
  // Worn items in the slot order of the doll (weapons, armour, jewellery, flasks, charms). The jewels in the tree are
  // under the doll, so they only come in this list when a filter or a search asks for them.
  const filtering = !!(q.build.trim() || piece.build || kind.build || slot);
  const byRank = (a: api.ItemSummary, b: api.ItemSummary) => gearRank(a) - gearRank(b) || a.name.localeCompare(b.name);
  const worn = items.filter((i) => i.slot && (filtering || socketNode(i.slot) == null)).sort(byRank);
  // Items added to try them (pasted, from the catalogue, from a craft) and not worn
  const tried = items.filter((i) => !i.slot).sort(byRank);
  const triedAll = data.items.filter((i) => !i.slot);
  const column = (title: string, list: api.ItemSummary[], empty: string, after?: ReactNode) => (
    <section className="items-col">
      <h4>
        {title} <span className="muted">{list.length}</span>
      </h4>
      <ul className="item-list with-art">
        {list.map((it) => itemRow(it))}
        {list.length === 0 && <li className="muted small">{empty}</li>}
      </ul>
      {after}
    </section>
  );

  const swapSlot = swap ? data.slots.find((s) => s.name === swap) : undefined;

  const firstRow = "min(720px, max(560px, calc(100vh - 150px)))";
  return (
    <div className="page-inner items-page">
      {ctx.menu}
      <div className="page-head">
        <h2>Items</h2>
        <div className="row-actions">
          <span className="muted small">Copy an item in game or on the trade site (Ctrl+C), then paste it here (Ctrl+V).</span>
          <button className="btn primary" onClick={() => openItemEditor({ mode: "create", slot: slot ?? undefined })}>
            {slot ? `New item for ${slotName(slot)}` : "Add item"}
          </button>
        </div>
      </div>
      <Board
        id="items8"
        minCol={600}
        maxCols={2}
        items={[
          {
            id: "doll",
            title: "Equipped",
            height: firstRow,
            body: (
              <div className="equip-layout">
                <div className="equip-card">
                  <EquipmentDoll data={data} selected={slot} onSelect={pick} />
                  <div className={`slot-bar ${picked ? "on" : ""}`}>
                    {picked ? (
                      <>
                        <span className="slot-bar-name">{slotName(picked.name)}</span>
                        <span className="grow muted small slot-bar-item" style={picked.item ? { color: RARITY_COLOR[picked.item.rarity] } : undefined}>
                          {picked.item?.name ?? "Empty"}
                        </span>
                        {picked.itemId ? (
                          <button
                            className="btn small slot-unequip"
                            title="Unequip: the item stays in your tried items"
                            aria-label={`Unequip ${picked.item?.name ?? "the item"}`}
                            onClick={() => void store.mutate(`Unequipping ${picked.item?.name ?? "the item"}…`, () => api.equipItem(picked.name, 0))}
                          >
                            −
                          </button>
                        ) : null}
                        <button className="btn small" onClick={() => editSlot(picked)}>
                          {picked.itemId ? "Edit" : "New item"}
                        </button>
                        <button className="btn small ghost" onClick={clearSlot}>
                          All slots
                        </button>
                      </>
                    ) : (
                      <span className="muted small">Click a slot to filter the lists, then click an item to equip it.</span>
                    )}
                  </div>
                </div>
                <TreeJewels
                  data={data}
                  emptySockets
                  selected={slot}
                  // A jewel: the replace window. An empty socket: picked like a doll slot (the build's jewels,
                  // recommendations, New item or Ctrl+V)
                  onPick={(s) => (s.item ? setSwap(s.name) : pick(s))}
                />
              </div>
            ),
          },
          {
            id: "list",
            title: picked ? slotName(picked.name) : `Build items (${items.length})`,
            height: firstRow,
            extra: filters("build", picked ? "Search every item for this slot" : "Filter"),
            body: picked ? (
              <SlotFocus
                slot={picked}
                db={db}
                query={q.build}
                onClose={clearSlot}
                owned={
                  <ul className="item-list with-art">
                    {items.map((it) => itemRow(it, true))}
                    {items.length === 0 && <li className="muted small">Nothing of the build fits {slotName(picked.name)}: see the recommendations, or the Database tab for every unique and base.</li>}
                  </ul>
                }
              />
            ) : (
              <div className="items-stack">
                {column("Equipped", worn, filtering ? "No worn item matches." : "Nothing worn yet: click a slot, then an item.")}
                {column(
                  "Tried",
                  tried,
                  filtering ? "No tried item matches." : "Items you add without equipping them (pasted, from the catalogue, crafted) stay here to compare or equip later.",
                  triedAll.length > 1 && !filtering && (
                    <button
                      className="btn ghost small tried-clear"
                      onClick={async () => {
                        if (!(await confirmAction(`Delete the ${triedAll.length} tried items?`, { body: "Worn items stay. Ctrl+Z brings them back.", confirm: "Delete them" }))) return;
                        await store.mutate("Deleting the tried items…", async () => {
                          for (const i of triedAll) await api.deleteItem(i.id);
                        });
                      }}
                    >
                      Delete all tried items
                    </button>
                  ),
                )}
              </div>
            ),
          },
        ]}
      />
      {swapSlot && <JewelSwap slot={swapSlot} items={data.items} db={db} onClose={() => setSwap(null)} />}
    </div>
  );
}
