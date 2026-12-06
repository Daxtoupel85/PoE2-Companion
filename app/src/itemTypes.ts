// Display labels for item types, slots and rarities.

/** Item types are shown as PoB names them. */
export const typeLabel = (t: string) => t;

const SLOT_LABEL: Record<string, string> = {
  "Weapon 1": "Main hand",
  "Weapon 2": "Off hand",
  "Weapon 1 Swap": "Main hand (II)",
  "Weapon 2 Swap": "Off hand (II)",
  "Ring 1": "Left ring",
  "Ring 2": "Right ring",
  "Flask 1": "Life flask",
  "Flask 2": "Mana flask",
};
/** Readable slot name. Tree jewel sockets are named "Jewel <node id>" by PoB: shown as a tree socket. */
export const slotName = (s: string) => SLOT_LABEL[s] ?? (/^Jewel \d+$/.test(s) ? "Tree socket" : s);

export const RARITY_LABEL: Record<string, string> = { NORMAL: "Normal", MAGIC: "Magic", RARE: "Rare", UNIQUE: "Unique", RELIC: "Relic" };
export const RARITY_COLOR: Record<string, string> = {
  NORMAL: "var(--normal)",
  MAGIC: "var(--magic)",
  RARE: "var(--rare)",
  UNIQUE: "var(--unique)",
  RELIC: "#82ad6a",
};

/** Does the text look like a copied item (game, trade site, PoB)? */
export const looksLikeItem = (t: string) => /^(Item Class:|Rarity:)/m.test(t) && t.split(/\r?\n/).length >= 3;

/** Kinds of pieces, for the filters of the Items tab. */
export const PIECES = ["Weapon", "Off-hand", "Helmet", "Body Armour", "Gloves", "Boots", "Amulet", "Ring", "Belt", "Jewel", "Flask", "Charm"] as const;
export type Piece = (typeof PIECES)[number] | "Other";

const OFF_HAND = new Set(["Shield", "Focus", "Quiver"]);
const ONE_HAND = new Set(["One Hand Mace", "One Hand Sword", "One Hand Axe", "Wand", "Dagger", "Claw", "Sceptre", "Flail", "Spear"]);
const WEAPON = new Set([...ONE_HAND, "Two Hand Mace", "Two Hand Sword", "Two Hand Axe", "Staff", "Bow", "Crossbow", "Talisman", "TrapTool", "Fishing Rod"]);

/** Piece of an item, from its PoB type. */
export function pieceOf(type: string): Piece {
  if (WEAPON.has(type)) return "Weapon";
  if (OFF_HAND.has(type)) return "Off-hand";
  if (type.endsWith("Flask")) return "Flask";
  if (type.endsWith("Jewel")) return "Jewel";
  return (PIECES as readonly string[]).includes(type) ? (type as Piece) : "Other";
}

/** What an off hand accepts with the weapon in the main hand, from the engine (PoB's IsItemValidForSlot). */
export interface OffHandRule {
  /** Main-hand weapon type, absent when unarmed */
  main?: string;
  mainName?: string;
  /** quiver: a bow; focus: a staff with Instruments of Power; sceptre: a talisman with Lord of the Wilds; none: a
   * two-handed weapon; normal: shields, foci, sceptres and one-handed weapons */
  kind: "quiver" | "focus" | "sceptre" | "none" | "normal";
  /** The main hand is a wand or a sceptre: no second weapon */
  noWeapon?: boolean;
  /** Giant's Blood: two-handed axes, maces and swords fit */
  giants?: boolean;
}
let offHandRules: Record<string, OffHandRule> | null = null;
export function setOffHandRules(r: Record<string, OffHandRule> | null) {
  offHandRules = r;
}
export function offHandRule(slot: string): OffHandRule | undefined {
  return offHandRules?.[slot];
}
const GIANT = new Set(["One Hand Mace", "One Hand Sword", "One Hand Axe", "Two Hand Mace", "Two Hand Sword", "Two Hand Axe"]);

/** Can an item of this type go in this slot? Off hand: what the weapon in the main hand allows (a bow takes a
 * quiver, a two-handed weapon nothing…), else off-hand pieces and one-handed weapons. */
export function fitsSlot(type: string, slot: string): boolean {
  const s = slot.replace(/ Swap$/, "");
  if (s === "Weapon 1") return WEAPON.has(type);
  if (s === "Weapon 2") {
    const r = offHandRules?.[slot];
    if (!r) return OFF_HAND.has(type) || ONE_HAND.has(type);
    if (r.kind === "quiver") return type === "Quiver";
    if (r.kind === "focus") return type === "Focus";
    if (r.kind === "sceptre") return type === "Sceptre";
    if (r.kind === "none") return false;
    return type === "Shield" || type === "Focus" || type === "Sceptre" || (ONE_HAND.has(type) && !r.noWeapon && type !== "Spear") || (!!r.giants && GIANT.has(type));
  }
  if (/^Jewel/.test(s)) return pieceOf(type) === "Jewel";
  const base = s.replace(/ \d+$/, "");
  return pieceOf(type) === base;
}

const ARMOUR_PIECES = new Set(["Helmet", "Body Armour", "Gloves", "Boots"]);
/** Finer kind for the type filter: weapon or off-hand type (Quarterstaff told apart from Staff), defence of an
 * armour piece (Armour, Evasion, Energy Shield…), else the item type. */
export function kindOf(e: { type: string; subType?: string }): string {
  const piece = pieceOf(e.type);
  if (piece === "Weapon" || piece === "Off-hand") return e.subType === "Warstaff" ? "Quarterstaff" : e.type === "TrapTool" ? "Trap tool" : e.type;
  if (ARMOUR_PIECES.has(e.type)) return e.subType ?? e.type;
  return e.type;
}
