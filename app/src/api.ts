import { mergeEssenceFamilies } from "./craft/sim";
import { setOffHandRules, type OffHandRule } from "./itemTypes";
// Access to the PoB engine (Tauri commands). All calculation logic lives in the engine:
// the front end only displays results and sends actions.
import { invoke as tauriInvoke } from "@tauri-apps/api/core";

/** Engine this window's pages talk to: 0, the app's; 1 in the split view's second pane when it shows another build
 * (that pane is the app itself in a frame, opened with ?engine=1). */
export const ENGINE_ID = Number(new URLSearchParams(window.location.search).get("engine") ?? 0) || 0;
/** Every command carries the engine id; the commands that do not use an engine ignore it. */
const invoke = <T>(cmd: string, args?: Record<string, unknown>) => tauriInvoke<T>(cmd, { ...(args ?? {}), engineId: ENGINE_ID });
/** For pages that call a command directly: it goes to this window's engine. */
export const engineInvoke = invoke;

import type { Sprite } from "./components/sprites";

/** Calls a function of the page API (src-tauri/src/lua/studio.lua). */
export function studio<T>(func: string, args?: unknown): Promise<T> {
  const t0 = performance.now();
  const p = invoke<T>("studio", { func, args: args ?? null }).catch((e) => {
    throw cleanLuaError(e);
  });
  // Development only: engine call timings, read by the performance scripts (window.__calls)
  if (import.meta.env.DEV) {
    const w = window as unknown as { __calls?: [string, number][] };
    void p.finally(() => (w.__calls ??= []).push([func, Math.round(performance.now() - t0)])).catch(() => {});
  }
  return p;
}

/** Strips the technical wrapping from Lua errors ("runtime error: [string "studio.lua"]:123: … stack traceback …"). */
/** A request made once and shared (lists that do not change while the app runs); retried after a failure. */
function once<T>(f: () => Promise<T>): () => Promise<T> {
  let p: Promise<T> | null = null;
  return () =>
    (p ??= f().catch((e) => {
      p = null;
      throw e;
    }));
}

export function cleanLuaError(e: unknown): string {
  const s = String(e);
  return s
    .replace(/\s*stack traceback:[\s\S]*$/, "")
    .replace(/^(runtime error:\s*)?(\[string "[^"]*"\]:\d+:\s*)+/, "")
    .trim();
}

export const engineReady = () => invoke<void>("engine_ready");
/** Second engine (split view with two builds): started on demand, stopped when that pane closes. */
export const engineOpen = () => tauriInvoke<void>("engine_open");
export const engineClose = () => tauriInvoke<void>("engine_close");
/** Loads a build given as PoB XML in an engine (0 or 1). */
export const loadBuildXml = (engineId: number, xml: string, name: string) => tauriInvoke<LegacySummary>("load_build_xml", { engineId, xml, name });

// Build tabs (studio.lua): the open build is put aside under its tab's id while another tab is shown
export const tabPark = (id: string) => studio<{ ok: boolean }>("tabPark", { id });
export const tabActivate = (id: string) => studio<History>("tabActivate", { id });
export const tabDrop = (id: string) => studio<{ ok: boolean }>("tabDrop", { id });
export const tabXml = (id: string) => studio<{ xml: string; name: string }>("tabXml", { id });
export const tabPut = (id: string, xml: string) => studio<{ ok: boolean }>("tabPut", { id, xml });
/** The build loaded in another engine (the split view's second build), as PoB XML. */
export const buildXmlOf = (engineId: number) =>
  tauriInvoke<{ xml: string; name: string }>("studio", { engineId, func: "buildXml", args: null }).catch((e) => {
    throw cleanLuaError(e);
  });
export const saveBuild = (path: string) => invoke<void>("save_build", { path });

export interface BuildFile {
  name: string;
  folder: string;
  path: string;
  modified: number;
}
export interface BuildLists {
  dir: string;
  builds: BuildFile[];
  appDir: string;
  appBuilds: BuildFile[];
  appFolders: string[];
}
export const listBuilds = () => invoke<BuildLists>("list_builds");
export const createBuildFolder = (folder: string) => invoke<string>("create_build_folder", { folder });
export const saveBuildAs = (folder: string, name: string) => invoke<string>("save_build_as", { folder, name });
export const exportBuildCode = () => invoke<string>("export_build_code");

export interface LegacySummary {
  name: string;
}
export const loadBuildFile = (path: string) => invoke<LegacySummary>("load_build_file", { path });
export const loadBuildCode = (code: string) => invoke<LegacySummary>("load_build_code", { code });
/** Files of a build from the game's build planner: one .build, or every .build of a zip */
export const readGameBuild = (path: string) => invoke<{ name: string; text: string }[]>("read_game_build", { path });
export interface GameImportReport {
  stages: { name: string; level: number; passives: number; gems: number; items: number }[];
  missingNodes: number;
  /** Passives that did not link up in PoB's tree (moved ids) and were reached by PoB's shortest path */
  reroutedNodes?: number;
  missingGems: string[];
  missingItems: string[];
}
export const importGameBuild = (name: string, stages: { name: string; data: unknown }[]) =>
  studio<GameImportReport>("importGameBuild", { name, stages });
/** One build planner file per loadout of the open build (tables, written as JSON by writeGameBuild) */
export const exportGameBuild = () => studio<{ name: string; files: Record<string, unknown>[] }>("exportGameBuild");
export const writeGameBuild = (path: string, files: [string, string][]) => invoke<void>("write_game_build", { path, files });
export const loadDemo = () => studio<{ ok: boolean }>("demoBuild");
export interface NewBuildOptions {
  name?: string;
  classId?: number;
  ascId?: number;
}
export const setBuildName = (name: string) => studio<{ ok: boolean }>("setBuildName", { name });
export const newBlankBuild = (opts?: NewBuildOptions) => studio<{ ok: boolean }>("blankBuild", opts ?? {});
export interface ClassChoice {
  id: number;
  name: string;
  ascendancies: { id: number; name: string }[];
}
export const classList = () => studio<ClassChoice[]>("classList");

/** Coloured text segment (PoB colours converted to CSS). */
export interface Seg {
  t: string;
  c?: string;
}

// ---------- Overview (stat bar on the right) ----------

export interface DisplayStat {
  index?: number;
  label?: string;
  value?: string;
  color?: string;
  valueColor?: string;
  /** A calculation breakdown is available (click). */
  breakdown?: boolean;
  header?: boolean;
  sep?: boolean;
}

export interface Points {
  used: number;
  max: number;
  ascUsed: number;
  ascMax: number;
  ws1: number;
  ws2: number;
  /** Third weapon set (PoB 1.0, "Gain an additional Weapon Set"); older engines leave it out */
  ws3?: number;
  /** Weapon sets the build has: 2, or 3 with "Gain an additional Weapon Set" */
  weaponSets?: number;
  wsMax: number;
}

export interface Overview {
  name: string;
  level: number;
  autoLevel: boolean;
  className: string;
  ascendancy: string | null;
  mainSkill: string | null;
  points: Points;
  stats: DisplayStat[];
  warnings: string[];
  /** Weapon set used for the numbers (1 to 3, PoB's Weapons I / II / III) */
  weaponSet?: 1 | 2 | 3;
}
export const getOverview = () => studio<Overview>("overview");

// ---------- Calculation breakdowns ----------

export type BreakdownSection =
  | { type: "text"; lines: Seg[][] }
  | { type: "table"; label?: string; footer?: string; cols: { label: string; key: string; right?: boolean }[]; rows: Seg[][][] };

export const statBreakdown = (index: number) => studio<BreakdownSection[]>("statBreakdown", { index });
export const calcBreakdown = (ref: string) => studio<BreakdownSection[]>("calcBreakdown", { ref });

// ---------- Tree ----------

export interface TreeState {
  alloc: number[];
  ws1: number[];
  ws2: number[];
  ws3?: number[];
  overrides: { id: number; name: string; stats: string[] }[];
  granted: number[];
  /** Jewels socketed in the tree: socket node id and the item */
  jewels: { node: number; id: number; name: string; baseName: string; rarity: string }[];
  /** Radius rings of the socketed jewels (tree units), as PoB draws them. */
  rings?: JewelRing[];
  /** Intuitive Leap-like rings on allocated keystones (ascendancy nodes). */
  leapRings?: { node: number; outer: number }[];
  /** Every jewel radius, for the preview on a hovered socket. */
  radii?: JewelRadius[];
  classId: number;
  className: string;
  ascId: number;
  ascName: string | null;
  ascInternal: string | null;
  points: Points;
  version: string;
  /** Current passive tree version: `version` differs on a build made on an older tree. */
  latestVersion?: string;
}

export interface JewelRing {
  /** Socket node. */
  node: number;
  outer: number;
  inner: number;
  /** The socket is allocated: the ring is drawn. */
  active: boolean;
  /** Thread of Hope-like jewel (annulus). */
  variable?: boolean;
  /** Radius raised by a Time-Lost radius upgrade. */
  increased?: boolean;
  /** From Nothing: the ring is drawn on these keystones instead. */
  keystones?: number[];
  /** Timeless jewel conqueror (tints the ring). */
  conqueror?: string;
}

export interface JewelRadius {
  outer: number;
  inner: number;
  label: string;
  col: string;
  increased?: boolean;
}

export interface CompareLine {
  text: string;
  color?: string;
}

export interface NodeInfo {
  id: number;
  name: string;
  type: string;
  stats: string[];
  alloc: boolean;
  granted: boolean;
  reachable: boolean;
  /** In the radius of From Nothing or another Intuitive Leap-like effect: allocated alone, without a path. */
  leap?: boolean;
  path: number[];
  removes: number[];
  single: CompareLine[];
  whole?: CompareLine[];
  /** Jewel set in this socket (its tooltip) */
  jewel?: { lines: TooltipLine[] };
}

export const treeState = () => studio<TreeState>("treeState");
export const nodeInfo = (id: number) => studio<NodeInfo>("nodeInfo", { id });
/** `weaponSet`: 1 or 2 to allocate the node to weapon set 1 or 2 (PoE2 weapon set points). */
export const allocNode = (id: number, attr?: number, weaponSet?: number) => studio("allocNode", { id, attr, weaponSet: weaponSet || undefined });
export const deallocNode = (id: number) => studio("deallocNode", { id });
export const setAttribute = (id: number, attr: number) => studio("setAttribute", { id, attr });
export const setClass = (classId: number, ascId?: number, reset = false) =>
  studio<{ ok?: boolean; needsReset?: boolean }>("setClass", { classId, ascId, reset });
export const resetTree = () => studio("resetTree");
/** Adds a copy of the active tree converted to the current passive tree version and makes it active (PoB's "Convert"); the old tree stays in the tree list. */
export const convertTree = () => studio<{ ok: boolean; before?: number; after?: number }>("convertTree", {});
export const setLevel = (level: number | null) => studio("setLevel", level === null ? { auto: true } : { level });

// ---------- Configuration ----------

export interface ConfigOption {
  index: number;
  var: string;
  type: "check" | "count" | "countAllowZero" | "integer" | "float" | "list" | "text";
  label: string;
  labelColor?: string;
  list?: { val: string | number; label: string }[];
  value?: boolean | number | string;
  placeholder?: number | string;
  default?: boolean | number | string;
  tooltip?: string;
  shown: boolean;
}
export interface ConfigData {
  sections: { name: string; col: number; options: ConfigOption[] }[];
  hidden: number;
  sets: { id: number; title: string }[];
  activeSet: number;
}
export const getConfig = (all: boolean) => studio<ConfigData>("config", { all });
export const setConfig = (v: string, value: unknown) => studio("setConfig", { var: v, value: value ?? null });

/** A line typed in the custom modifiers, and whether Path of Building understands it. */
export interface ModLineStatus {
  text: string;
  ok: boolean;
}
/** A group of custom modifiers (PoB's "Custom Modifiers"): typed stat lines that apply to the build. */
export interface CustomModGroup {
  title: string;
  enabled: boolean;
  text: string;
  lines?: ModLineStatus[];
  /** The engine's numbers with and without the group (only when it has a line PoB understands) */
  with?: SlotSample;
  without?: SlotSample;
}
export const customMods = () => studio<{ groups: CustomModGroup[]; full: boolean }>("customMods");
export const setCustomMods = (groups: { title: string; enabled: boolean; text: string }[]) => studio("setCustomMods", { groups });
export const checkModLines = (text: string) => studio<{ lines: ModLineStatus[] }>("checkModLines", { text });

// ---------- Calculations ----------

export interface CalcCell {
  segs: Seg[];
  ref?: string;
}
export interface CalcSection {
  id: string;
  group: number;
  colour?: string;
  subs: { label: string; extra?: string; collapsed: boolean; rows: { label?: string; color?: string; cells: CalcCell[] }[] }[];
}
export interface CalcsData {
  sections: CalcSection[];
  skills: { index: number; label: string }[];
  skill: number;
  buffMode: string;
  showMinion: boolean;
  hasMinion: boolean;
}
export const getCalcs = () => studio<CalcsData>("calcs");
export const setCalcsInput = (key: string, value: unknown) => studio("setCalcsInput", { key, value });

export interface DamageType {
  type: "Physical" | "Lightning" | "Cold" | "Fire" | "Chaos";
  min: number;
  max: number;
  hit: number;
  dot: number;
  reduction?: number;
  maxHit?: number;
}
export interface Summary {
  out: Record<string, number | undefined>;
  types: DamageType[];
  skillDps: { name: string; dps: number; count: number; part?: string; source?: string; trigger?: string }[];
  isAttack: boolean;
  isSpell: boolean;
  /** Enemy resistance against the main skill, before and after its penetration (never below 0). */
  enemyRes?: { type: string; resist: number; pen: number; effective: number; wasted: number }[];
  /** Set when the main skill cannot shock: what forbids it (e.g. a support gem). */
  shockBlock?: string;
}
export const getSummary = () => studio<Summary>("summary");

// ---------- Items ----------

export interface ItemSummary {
  id: number;
  name: string;
  title?: string;
  baseName: string;
  rarity: string;
  type: string;
  color?: string;
  slot?: string;
  /** Sockets (runes, soul cores, talismans): name of what is socketed and its effect. */
  sockets?: { name?: string; mods: string[] }[];
}
export interface ItemSlot {
  name: string;
  label: string;
  itemId?: number;
  nodeId?: number;
  nodeName?: string;
  weaponSet?: number;
  active?: boolean;
  parent?: string;
  inactive?: boolean;
  item?: ItemSummary;
}
export interface TooltipLine {
  segs?: Seg[];
  size?: number;
  center?: boolean;
  sep?: boolean;
  /** Item line source: drawn in the game's colours */
  src?: "fractured" | "desecrated" | "crafted";
}
export interface ItemsData {
  slots: ItemSlot[];
  items: ItemSummary[];
  sets: { id: number; title: string }[];
  activeSet: number;
  secondWeapons: boolean;
  /** Active weapon set (1 to 3) and how many the build has (2, or 3 with "Gain an additional Weapon Set") */
  weaponSet?: number;
  weaponSets?: number;
  /** What each off-hand slot accepts with the weapon in the main hand (PoB's rules). */
  offHand?: Record<string, OffHandRule>;
}
/** Items of the build. Also tells the slot filters what the off hands accept now (a bow: quivers only…). */
export const getItems = () =>
  studio<ItemsData>("items").then((d) => {
    setOffHandRules(d.offHand ?? null);
    return d;
  });
export const setItemSet = (args: { id?: number; new?: boolean; secondWeapons?: boolean; weaponSet?: number }) => studio("setItemSet", args);
export const itemTooltip = (id: number, slot?: string, compare = false) =>
  studio<{ lines: TooltipLine[]; raw: string }>("itemTooltip", { id, slot, compare });
export const equipItem = (slot: string, id: number) => studio("equipItem", { slot, id });
export const addItem = (raw: string, slot?: string, replaceId?: number) => studio<{ id: number }>("addItem", { raw, slot, replaceId });
export const deleteItem = (id: number) => studio("deleteItem", { id });

// ---------- Skills ----------

export interface Gem {
  name: string;
  icon?: Sprite;
  tags?: string;
  gemType?: string;
  level: number;
  quality: number;
  count: number;
  enabled: boolean;
  support: boolean;
  color?: string;
  err?: string;
  maxLevel?: number;
  reqLevel?: number;
  gemId?: string;
  fixed?: boolean;
  lineage?: boolean;
}
export interface SkillGroup {
  index: number;
  label: string;
  displayLabel: string;
  enabled: boolean;
  fullDPS: boolean;
  source?: string;
  slot?: string;
  mainActive: number;
  gems: Gem[];
  activeSkills: string[];
  /** Weapon sets the group is used in (PoB's Set 1 / Set 2) */
  weaponSets?: {
    set1: boolean; set2: boolean; set3?: boolean; locked: boolean; forcedBoth: boolean;
    valid1: boolean; valid2: boolean; valid3?: boolean;
    /** Weapon sets the build has (3 with "Gain an additional Weapon Set") */
    count?: number;
  };
}
export interface MainSkill {
  group: number;
  skill?: number;
  statSets?: { index: number; label: string }[];
  statSet?: number;
  parts?: { index: number; label: string }[];
  part?: number;
  stages?: number;
  minions?: { id: string; name: string }[];
  minion?: string;
  minionSkills?: { index: number; label: string }[];
  minionSkill?: number;
}
export interface GemListEntry {
  id: string;
  icon?: Sprite;
  gemType?: string;
  name: string;
  support: boolean;
  color?: number;
  tags?: string;
  maxLevel?: number;
  /** Weapons the skill needs, PoB's names ("Spear", "One Hand Mace", "Staff" = quarterstaff…) */
  weapons?: string[];
  /** Gem tier: the level of the uncut gem (gemcutter) it is cut from */
  tier?: number;
  /** Lineage support (unique supports named after a character) */
  lineage?: boolean;
}
export const getSkills = () => studio<{ groups: SkillGroup[]; main: MainSkill }>("skills");
/** `dps`: what the group deals on its own. `full` (groups ticked for Full DPS): its share of PoB's Full DPS, without
 * the ignite / bleed / poison PoB counts once for the whole build (its "Best …" lines) */
export const skillDps = (index?: number) => studio<{ index: number; dps?: number; full?: number }[]>("skillDps", index ? { index } : {});
export const setMainSkill = (args: Partial<{ group: number; skill: number; statSet: number; part: number; stages: number; minion: string; minionSkill: number }>) =>
  studio("setMainSkill", args);
export const setGroup = (index: number, args: Partial<{ enabled: boolean; fullDPS: boolean; label: string; set1: boolean; set2: boolean; set3: boolean }>) => studio("setGroup", { index, ...args });
export const addGroup = (text?: string) => studio<{ index: number }>("addGroup", { text });
export const deleteGroup = (index: number) => studio("deleteGroup", { index });
export const addGem = (group: number, gemId: string) => studio("addGem", { group, gemId });
export const setGem = (group: number, gem: number, args: Partial<{ level: number; quality: number; enabled: boolean; count: number }>) =>
  studio("setGem", { group, gem, ...args });
export const removeGem = (group: number, gem: number) => studio("removeGem", { group, gem });
export const gemList = once(() => studio<GemListEntry[]>("gemList"));
/** Gain from a gem change, computed by the engine without modifying the build (no `gem` = add). */
export const gemPreview = (group: number, gemId: string, gem?: number) =>
  studio<{ lines: CompareLine[]; dpsBefore: number; dpsAfter: number }>("gemPreview", { group, gemId, gem });
/** Dummy: a damaging skill of the build (group, skill in it) and its variants (Fire-Infused…) */
export interface DummySkill {
  group: number;
  skill: number;
  name: string;
  groupLabel: string;
  statSets: { index: number; label: string }[];
  triggered: boolean;
  fullDPS: boolean;
  /** Variants used when an infusion is consumed: they replace the base use (Cold-Infused Spark…) */
  infused?: { index: number; label: string }[];
  /** Infusion the engine reads as a Configuration option of this skill (Arc's "Lightning Infused?") */
  infusionOption?: { var: string; label: string };
  /** The build reads a Combo count */
  combo?: boolean;
}
/** Dummy: engine numbers of one use of a skill variant */
export interface DummyStep {
  damage: number;
  time?: number;
  hitDps: number;
  minionDps?: number;
  cooldown?: number;
  ignite?: number;
  bleed?: number;
  poison?: number;
  dot?: number;
}
export const dummySkills = () => studio<DummySkill[]>("dummySkills");
/** `config`: Configuration of this measure only (infused or not, Combo count), put back right after */
export const dummyStep = (group: number, skill: number, statSet: number, config?: Record<string, boolean | number>) =>
  studio<DummyStep>("dummyStep", { group, skill, statSet, config });
/** Gem ids worth measuring for the group: supports that fit one of its skills, and active gems */
export const gemCandidates = (group: number) => studio<string[]>("gemCandidates", { group });
export const replaceGem = (group: number, gem: number, gemId: string) => studio("replaceGem", { group, gem, gemId });

// ---------- Loadouts (tree + items + gems + configuration sharing a name, as in PoB) ----------

export interface SetRef {
  id: number;
  title: string;
  active: boolean;
}
export interface Loadouts {
  loadouts: string[];
  active?: string;
  trees: SetRef[];
  items: SetRef[];
  skills: SetRef[];
  configs: SetRef[];
}
/** Undo / redo of build changes (studio.lua): how many steps each way and what they were. */
export interface History {
  undo: number;
  redo: number;
  undoLabel?: string;
  redoLabel?: string;
}
export const snapshot = (label: string) => studio<History>("snapshot", { label });
export const snapshotDrop = () => studio<History>("snapshotDrop");
export const undo = () => studio<History>("undo");
export const redo = () => studio<History>("redo");
export const historyReset = () => studio<History>("historyReset");

/** Build notes: raw text with PoB colour codes (^7, ^xRRGGBB) and the same text cut into coloured pieces. */
export interface Notes {
  text: string;
  segs: { t: string; c?: string }[];
}
export const getNotes = () => studio<Notes>("notes");
export const setNotes = (text: string) => studio<{ ok: boolean }>("setNotes", { text });
export const getLoadouts = () => studio<Loadouts>("loadouts");
export const setLoadout = (args: { name?: string; new?: string; copy?: boolean; from?: string }) => studio("setLoadout", args);
export const setSet = (kind: "tree" | "skills" | "config", args: { id?: number; new?: string }) => studio("setSet", { kind, ...args });
export const gemTooltip = (args: { group: number; gem: number } | { gemId: string; level?: number }) =>
  studio<{ lines: TooltipLine[]; support: boolean; color?: number }>("gemTooltip", args);

// ---------- Item database (PoB uniques and bases) ----------

export interface DbEntry {
  key: string;
  name: string;
  base?: string;
  type: string;
  subType?: string;
  slot?: string;
  level: number;
  str: number;
  dex: number;
  int: number;
  league?: string;
  source?: string;
  mods: string[];
  variants?: number;
  stats?: Record<string, number>;
  /** A base with a Runeforged twin (Verisium): the item editor and the simulator offer it as a yes / no choice */
  runeforged?: boolean;
}
export type DbKind = "unique" | "base";
// The item database never changes while the app runs: keep it once it is fully loaded.
let itemDbCache: Promise<{ uniques: DbEntry[]; bases: DbEntry[]; loading?: boolean }> | null = null;
export const itemDb = () => {
  if (itemDbCache) return itemDbCache;
  const p = studio<{ uniques: DbEntry[]; bases: DbEntry[]; loading?: boolean }>("itemDb");
  p.then((d) => {
    if (!d.loading) itemDbCache = p;
  }, () => {});
  return p;
};
export const dbTooltip = (kind: DbKind, key: string) => studio<{ lines: TooltipLine[]; raw: string }>("dbTooltip", { kind, key });
export interface SlotSample {
  dps: number;
  life: number;
  es: number;
  ehp: number;
}
/** Items tab: the slot's item mods (`current`), then the engine's numbers with each database item in the slot. */
export const slotCompare = (slot: string, items: { kind: DbKind | "build"; key: string }[], current = false) =>
  studio<{ full: boolean; before?: SlotSample; mods?: string[]; items: { kind: DbKind | "build"; key: string; after?: SlotSample; invalid?: boolean; error?: string }[] }>("slotCompare", {
    slot,
    items,
    current,
  });
export const dbAdd = (kind: DbKind, key: string, slot?: string, equip = true) =>
  studio<{ id: number; slot?: string }>("dbAdd", { kind, key, slot, equip });

// ---------- Item workshop (create, adjust, paste) ----------

export interface CraftMod {
  id: string;
  level: number;
  affix: string;
  text: string;
  /** 1 = best tier */
  tier: number;
}
export interface CraftFamily {
  label: string;
  mods: CraftMod[];
}
export interface CraftAffix {
  index: number;
  modId?: string;
  range: number;
  label?: string;
  tier?: number;
  /** Tiers of the family, weakest to strongest */
  mods?: CraftMod[];
}
export interface FixedLine {
  section: string;
  index: number;
  text: string;
  values: number[];
  tiers: { tier: number; level: number; min: number[]; max: number[] }[];
  affixType?: "Prefix" | "Suffix";
  crafted?: boolean;
  fractured?: boolean;
  desecrated?: boolean;
}
export interface CraftState {
  empty?: boolean;
  name: string;
  baseName: string;
  type: string;
  rarity: string;
  crafted: boolean;
  quality?: number;
  hasQuality: boolean;
  prefixes: CraftAffix[];
  suffixes: CraftAffix[];
  ranges: { section: string; index: number; text: string; range: number; value: string }[];
  /** Fixed-value lines (an item copied from the game): their numbers, and the tiers of the affix family each comes
   * from (weakest first) when PoB has it */
  values?: FixedLine[];
  variants?: string[];
  variant?: number;
  /** Unique bases (Verisium, patch 0.5): regular, Runeforged or Runemastered */
  baseVariants?: string[];
  baseVariant?: number;
  /** Regular (false) or Runeforged (true) base; absent when the base has no Runeforged version */
  runeforged?: boolean;
  slots: string[];
  slot?: string;
  primarySlot?: string;
  level: number;
  lines: TooltipLine[];
  raw: string;
  /** Existing item whose modifiers do not all match PoB's affix list: only values can be changed */
  affixesLocked?: boolean;
  /** Sockets and what is in them (runes, soul cores, talismans) */
  sockets?: { name?: string; mods: string[] }[];
  /** How many rune sockets the item can have (0: none): the base's limit, one more when corrupted */
  socketLimit?: number;
  corrupted?: boolean;
}
export interface CraftBases {
  /** `runeforged`: the base has a Runeforged twin (Verisium), offered as a yes / no choice instead of a second base */
  types: { type: string; bases: { name: string; label: string; level: number; implicit?: string; runeforged?: boolean }[] }[];
}
export const craftBases = once(() => studio<CraftBases>("craftBases"));

/** Best craft (studio.lua S.aiCraft): best prefixes and suffixes of a base for this build, numbers from the engine. */
export type AiMetric = "fullDps" | "mainDps" | "ehp" | "life";
export interface AiCraftMod {
  id: string;
  type: "Prefix" | "Suffix";
  text: string;
  level: number;
  affix?: string;
  /** Value with this affix alone, minus the bare base */
  alone: number;
  /** What it added on top of the affixes chosen before it */
  gain?: number;
  /** Tier used (1 = best the item level allows) and how many tiers the family has */
  tier: number;
  tiers: number;
}
/** common: tier 3, average rolls; good: tier 2, average rolls; mirror: tier 1, best rolls */
export type AiQuality = "common" | "good" | "mirror";
export interface AiCraftResult {
  base: string;
  slot: string;
  metric: AiMetric;
  metricLabel: string;
  ilvl: number;
  roll: number;
  quality: AiQuality;
  current: number;
  empty: number;
  after: number;
  chosen: AiCraftMod[];
  singles: AiCraftMod[];
  freePrefixes: number;
  freeSuffixes: number;
  candidates: number;
  evaluations: number;
  seconds: number;
  raw: string;
  lines: { text: string; color?: string }[];
  /** Problems the goal number does not show (Spirit, attribute requirements) */
  warnings: string[];
}
export const aiCraft = (a: { base: string; metric: AiMetric; ilvl: number; quality: AiQuality; slot?: string }) => studio<AiCraftResult>("aiCraft", a);
/** An affix a base can roll (craft simulator). `weight` is an estimate: PoE2's real weights are not published. */
export interface PoolMod {
  id: string;
  fam: string;
  label: string;
  type: "Prefix" | "Suffix";
  group: string;
  level: number;
  affix?: string;
  lines: string[];
  tags: string[];
  /** 1 = best tier of its family */
  tier: number;
  tiers: number;
  weight: number;
  /** Only essences give it (never rolls) */
  essenceOnly?: boolean;
  /** Only bones give it (Well of Souls), with the Abyss lord it belongs to */
  desecratedOnly?: boolean;
  lord?: string;
}
/** An essence usable on the base and the affix it adds */
export interface PoolEssence {
  name: string;
  kind: string;
  level: number;
  modId: string;
  /** Perfect (or corrupted) essence: used on a rare item, takes an affix away and adds its own */
  rare: boolean;
}
export interface CraftPool {
  base: string;
  type: string;
  level: number;
  implicit?: string;
  prefixLimit: number;
  suffixLimit: number;
  slot?: string;
  mods: PoolMod[];
  essences: PoolEssence[];
}
/** poe.ninja prices (Divine Orbs) of currencies and omens, for craft costs. */
export interface CraftPrices {
  league: string;
  exaltedPerDivine: number;
  divine: Record<string, number>;
  images: Record<string, string>;
  fetched: number;
  stale: boolean;
}
export const craftLeagues = () => invoke<{ name: string; hardcore: boolean; indexed: boolean }[]>("craft_leagues");
export const craftPrices = (refresh = false, league?: string) => invoke<CraftPrices>("craft_prices", { refresh, league: league ?? null });
// Essence-only affixes join their rolled twin's family (see mergeEssenceFamilies)
export const craftPool = (base: string) => studio<CraftPool>("craftPool", { base }).then(mergeEssenceFamilies);
export const craftSimEval = (a: {
  base: string;
  rarity: string;
  name?: string;
  mods: { id: string; range: number; fractured?: boolean; desecrated?: boolean }[];
  corrupted?: boolean;
  slot?: string;
  /** Build item being recrafted: its quality and runes are kept */
  fromId?: number;
}) =>
  studio<CraftState>("craftSimEval", a);
/** A build item read for the Craft simulator: base, rarity, item level and its affixes (ids of the base's pool). */
export interface CraftSimSource {
  base: string;
  /** The base's list in the Craft base picker ("Helmet: Energy Shield") */
  listType?: string;
  baseLevel?: number;
  rarity: "NORMAL" | "MAGIC" | "RARE";
  ilvl?: number;
  corrupted?: boolean;
  name: string;
  slot?: string;
  mods: { id: string; range: number; fractured?: boolean; desecrated?: boolean; crafted?: boolean }[];
  /** Lines no affix of the base explains: left out of the simulator */
  unknown: string[];
}
export const craftSimFrom = (id: number) => studio<CraftSimSource>("craftSimFrom", { id });
export interface RuneOption {
  name: string;
  kind?: string;
  lines: string[];
  level: number;
}
export const craftRunes = () => studio<RuneOption[]>("craftRunes");
export const craftSetSockets = (count: number) => studio<CraftState>("craftSetSockets", { count });
/** Switches the edited item to its Runeforged base or back (Runic Ward; less Armour, Evasion and Energy Shield) */
export const craftSetRuneforged = (on: boolean) => studio<CraftState>("craftSetRuneforged", { on });
/** Corrupts the edited item (Vaal Orb: one socket beyond the base's maximum allowed) or takes it back */
export const craftSetCorrupted = (on: boolean) => studio<CraftState>("craftSetCorrupted", { on });
export const craftSetRune = (index: number, name: string | null) => studio<CraftState>("craftSetRune", { index, name: name ?? "" });
export const craftNew = (base: string, rarity: string, slot?: string, name?: string) => studio<CraftState>("craftNew", { base, rarity, slot, name });
export const craftFrom = (args: { kind: "unique"; key: string; slot?: string } | { kind: "item"; id: number; slot?: string } | { kind: "raw"; raw: string; slot?: string }) =>
  studio<CraftState>("craftFrom", args);
export const craftSet = (
  args: Partial<{
    slot: string;
    name: string;
    rarity: string;
    quality: number;
    variant: number;
    baseVariant: number;
    affix: { kind: "prefix" | "suffix"; index: number; modId?: string; range?: number };
    line: { section: string; index: number; range: number };
    lineValues: { section: string; index: number; values: number[] };
  }>,
) => studio<CraftState>("craftSet", args);
export const craftOptions = (kind: "prefix" | "suffix", index: number) => studio<CraftFamily[]>("craftOptions", { kind, index });
export const craftCommit = (slot?: string, replaceId?: number) => studio<{ id: number }>("craftCommit", { slot, replaceId });

// ---------------------------------------------------------------------------
// Game data updates (src-tauri/src/updater.rs)

export interface EngineMeta {
  id: string;
  kind: "release" | "dev";
  label: string;
  date: string;
  version: string;
}
export interface EngineInfo {
  path: string;
  version: string;
  source: "downloaded" | "bundled" | "repository";
  current: EngineMeta | null;
  installed: EngineMeta[];
}
export interface EngineRelease {
  kind: "release" | "dev";
  label: string;
  reference: string;
  date: string;
  title: string;
  url: string;
}
export interface EngineProgress {
  phase: "download" | "extract" | "check" | "done";
  done: number;
  total: number | null;
}
export const engineInfo = () => invoke<EngineInfo>("engine_info");
export const engineCheck = () => invoke<EngineRelease[]>("engine_check");
export const engineInstall = (target: EngineRelease) => invoke<EngineMeta>("engine_install", { target });
export const engineSelect = (id: string | null) => invoke<void>("engine_select", { id });
export const engineRemove = (id: string) => invoke<void>("engine_remove", { id });
export const restartApp = () => invoke<void>("restart_app");

// Error log (src-tauri/src/applog.rs)
export const logError = (source: string, message: string) => invoke<void>("log_error", { source, message }).catch(() => {});
export const logReport = () => invoke<string>("log_report");
export const logFolder = () => invoke<void>("log_folder");

/** Atlas passive tree: raw export (RePoE) and when it was downloaded ("bundled": shipped with the app). */
export const atlasData = () => invoke<{ json: string; updated: string }>("atlas_data");
export const atlasUpdated = () => invoke<string>("atlas_updated");
export const atlasUpdate = () => invoke<string>("atlas_update");
/** Whether the published atlas tree is newer than the one in use. */
export const atlasCheck = () => invoke<boolean>("atlas_check");

// ---------------------------------------------------------------------------
// Overlay (src-tauri/src/overlay.rs)

export interface OverlaySettings {
  priceKey: string;
  /** Item analysis: what the item changes on the open build */
  analyzeKey: string;
  /** Trade league id, "" = current challenge league */
  league: string;
  scale: number;
  opacity: number;
  width: number;
  /** "saved": where the user last dragged it (savedSpot) */
  position: "cursor" | "left" | "right" | "saved";
  /** Top-left corner as a share of the free room in the game window (0 = left / top edge, 1 = right / bottom) */
  savedSpot?: { x: number; y: number } | null;
  status: "online" | "any";
  restoreClipboard: boolean;
  closeOnLeave: boolean;
  /** Seconds the overlay stays open after the mouse leaves it or the game takes the focus back */
  closeDelay: number;
}
export interface OverlayItemEvent {
  text: string | null;
  mode: "price" | "analyze";
  problem: "admin" | "nothing" | null;
  test: boolean;
}
export interface OverlayStatus {
  gameRunning: boolean;
  gameElevated: boolean;
  appElevated: boolean;
  failedKeys: string[];
}
export const overlaySettings = () => invoke<OverlaySettings>("overlay_settings_get");
export const setOverlaySettings = (settings: OverlaySettings) => invoke<string[]>("overlay_settings_set", { settings });
export const overlayStatus = () => invoke<OverlayStatus>("overlay_status");
export const overlayTest = (text: string, mode: "price" | "analyze" = "price") => invoke<void>("overlay_test", { text, mode });
export const overlayHide = () => invoke<void>("overlay_hide");
/** The overlay content is this tall (CSS pixels): fit the window to it */
export const overlayFit = (height: number) => invoke<void>("overlay_fit", { height });
export const overlayLast = () => invoke<OverlayItemEvent | null>("overlay_last");
/** [id, name] of the current trade leagues; the first one is the current challenge league. */
export const tradeLeagues = () => invoke<[string, string][]>("trade_leagues");
export const restartAsAdmin = () => invoke<void>("restart_as_admin");

// Official trade site (src-tauri/src/trade.rs)
export interface TradeStatEntry {
  id: string;
  text: string;
  type: string;
}
export const tradeStats = () => invoke<{ result: { id: string; label: string; entries: TradeStatEntry[] }[] }>("trade_stats");
/** Trade id of a currency ("exalted") -> its name and picture */
export const tradeCurrencies = () => invoke<Record<string, { text: string; image: string | null }>>("trade_currencies");
export interface TradeListing {
  amount: number;
  currency: string;
  account: string;
  indexed: string;
  online: boolean;
}
export interface TradeResult {
  id: string;
  total: number;
  url: string;
  listings: TradeListing[];
}
export const tradeSearch = (league: string, query: unknown) => invoke<TradeResult>("trade_search", { league, query });

/** What an item changes on the open build, per slot it fits (engine calculation) */
/** A limit the build breaks: a resistance under its cap, an attribute short of a requirement, Spirit over-reserved.
 * short: how much is missing; value: the stat after the change. */
export interface HardWarning {
  kind: "resist" | "attribute" | "spirit";
  stat: string;
  short: number;
  value: number;
}
export interface ItemCompare {
  name: string;
  baseName: string;
  rarity: string;
  slots: { slot: string; current?: string; stats: { key: string; label: string; before: number; after: number }[]; warnings: HardWarning[] }[];
}
export const itemCompare = (raw: string) => studio<ItemCompare>("itemCompare", { raw });

/** Items tab, "To buy": what a replacement for the worn item must keep (the limits broken with the slot empty) and
 * every affix of its base (best tier, middle roll) with the engine's DPS and eHP change, in %. */
export interface SlotShopping {
  slot: string;
  item: string;
  base: string;
  rarity: string;
  keep: HardWarning[];
  mods: { mod: string; kind: string; level: number; dps: number; ehp: number }[];
  hasDps: boolean;
}
export const slotShopping = (slot: string) => studio<SlotShopping>("slotShopping", { slot });

// ---------- App updates (src-tauri/src/appupdate.rs) ----------
export interface AppUpdateInfo {
  /** False on a copy built without update access (development) */
  configured: boolean;
  current: string;
  /** Newer published version, if any */
  version?: string | null;
  notes?: string | null;
  date?: string | null;
}
export const appUpdateCheck = () => invoke<AppUpdateInfo>("app_update_check");
/** Downloads and installs the newer version, then the app restarts (progress: "app-update-progress" events). */
export const appUpdateInstall = () => invoke<void>("app_update_install");
