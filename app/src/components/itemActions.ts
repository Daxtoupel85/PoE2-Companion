// Actions on an item of the build, shared by every right-click menu that shows one (doll, lists, jewels).
import * as api from "../api";
import { slotName } from "../itemTypes";
import { sendRecraft } from "../craft/handoff";
import type { MenuAction } from "./ContextMenu";
import { openItemEditor } from "./ItemEditor";
import { confirmAction } from "./ui";

type Store = {
  mutate: <T>(label: string, action: () => Promise<T>) => Promise<T | undefined>;
  notify: (msg: string) => void;
  setError: (msg: string) => void;
};

export function copyItemText(store: Store, id: number, name: string) {
  void api
    .itemTooltip(id)
    .then((r) => navigator.clipboard.writeText(r.raw))
    .then(() => store.notify(`${name} copied`), (e) => store.setError(String(e)));
}

/** Edit, equip in the picked slot, copy, recraft, unequip, delete. */
export function itemMenu(store: Store, it: { id: number; name: string; rarity: string; slot?: string | null }, equipIn?: string | null): MenuAction[] {
  const out: MenuAction[] = [{ label: "Edit…", onClick: () => openItemEditor({ mode: "edit", itemId: it.id, slot: it.slot ?? undefined, replaceId: it.id }) }];
  if (equipIn && equipIn !== it.slot)
    out.push({ label: `Equip in ${slotName(equipIn)}`, onClick: () => void store.mutate(`Equipping ${it.name}…`, () => api.equipItem(equipIn, it.id)) });
  if (it.slot) out.push({ label: "Replace with a new item…", onClick: () => openItemEditor({ mode: "create", slot: it.slot ?? undefined }) });
  out.push({ label: "Copy item text", onClick: () => copyItemText(store, it.id, it.name) });
  if (it.rarity === "MAGIC" || it.rarity === "RARE" || it.rarity === "NORMAL")
    out.push({ label: "Recraft in the simulator", onClick: () => sendRecraft({ itemId: it.id, slot: it.slot ?? undefined }) });
  if (it.slot) out.push({ label: "Unequip", separated: true, onClick: () => void store.mutate(`Unequipping ${it.name}…`, () => api.equipItem(it.slot!, 0)) });
  out.push({
    label: "Delete from the build",
    danger: true,
    separated: !it.slot,
    onClick: async () => {
      if (await confirmAction(`Delete ${it.name}?`, { body: "It is removed from the build's items.", confirm: "Delete" }))
        void store.mutate(`Deleting ${it.name}…`, async () => (await api.deleteItem(it.id), true));
    },
  });
  return out;
}
