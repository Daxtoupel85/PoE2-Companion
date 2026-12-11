// Game images shipped with PoB (tree, gem icons), decoded by the app (treeart protocol),
// and item images (cdn.poe2db.tw, table built by scripts/fetch-item-art.mjs).
import { useEffect, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import itemArt from "../data/item-art.json";

export interface Sprite {
  file: string;
  /** Layer of the texture array (1 = first). */
  layer: number;
  /** Rectangle within the layer (x, y, width, height), otherwise the whole layer. */
  rect?: [number, number, number, number];
}

const ATLAS_COLS = 16;
const ATLAS_MAX = 256;

export interface Sheet {
  img: HTMLImageElement;
  ready: boolean;
  /** Darkened version, created on demand. */
  dim?: HTMLCanvasElement;
  dimQueued?: boolean;
}
const sheets = new Map<string, Sheet>();
export const sheetListeners = new Set<() => void>();

function layerDims(file: string) {
  const m = file.match(/_(\d+)_(\d+)_/);
  return m ? { w: Number(m[1]), h: Number(m[2]) } : { w: 0, h: 0 };
}

/** URL of a file served by the app: `root` = tree version, "skills" or "assets". */
export function engineUrl(root: string, path: string) {
  return convertFileSrc(`${root}/${path}`, "treeart");
}

/** Image sheet and source rectangle of a sprite (null while the image loads). */
export function sheetFor(root: string, sp: Sprite): { sheet: Sheet; sx: number; sy: number; sw: number; sh: number } | null {
  const { w, h } = layerDims(sp.file);
  const atlas = w > 0 && w <= ATLAS_MAX && h <= ATLAS_MAX;
  // .webp sheets (trees from 1.0 on) are served as they are, the rectangle in image pixels
  const url = /\.webp$/i.test(sp.file) ? engineUrl(root, sp.file) : engineUrl(root, `${sp.file}/${atlas ? "atlas" : sp.layer}.png`);
  let sheet = sheets.get(url);
  if (!sheet) {
    const img = new Image();
    const s: Sheet = { img, ready: false };
    // Decoded off the main thread before its first use: a large sheet drawn undecoded stalls the frame
    img.onload = () => {
      const done = () => {
        s.ready = true;
        sheetListeners.forEach((f) => f());
      };
      img.decode().then(done, done);
    };
    img.src = url;
    sheets.set(url, s);
    sheet = s;
  }
  if (!sheet.ready) return null;
  const r = sp.rect;
  if (atlas) {
    const col = (sp.layer - 1) % ATLAS_COLS, row = Math.floor((sp.layer - 1) / ATLAS_COLS);
    return { sheet, sx: col * w + (r ? r[0] : 0), sy: row * h + (r ? r[1] : 0), sw: r ? r[2] : w, sh: r ? r[3] : h };
  }
  // Single layer, possibly downscaled by the app: scale the rectangle to the image.
  const k = w > 0 ? sheet.img.naturalWidth / w : 1;
  return { sheet, sx: (r ? r[0] : 0) * k, sy: (r ? r[1] : 0) * k, sw: (r ? r[2] : w) * k || sheet.img.naturalWidth, sh: (r ? r[3] : h) * k || sheet.img.naturalHeight };
}

const idle = (f: () => void) => {
  const ric = (window as unknown as { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => void }).requestIdleCallback;
  if (ric) ric(f, { timeout: 300 });
  else setTimeout(f, 30);
};

/** Darkened copy of a sheet. Made when the app is idle (not in the middle of a frame): until then the sheet itself
 * is returned, and `dimmedReady` says so (the caller darkens it with transparency meanwhile). */
export function dimmedReady(sheet: Sheet) {
  if (sheet.dim) return true;
  if (!sheet.dimQueued) {
    sheet.dimQueued = true;
    idle(() => {
      dimmed(sheet);
      sheetListeners.forEach((f) => f());
    });
  }
  return false;
}

export function dimmed(sheet: Sheet): HTMLCanvasElement {
  if (!sheet.dim) {
    const c = document.createElement("canvas");
    c.width = sheet.img.naturalWidth;
    c.height = sheet.img.naturalHeight;
    const g = c.getContext("2d")!;
    g.drawImage(sheet.img, 0, 0);
    g.globalCompositeOperation = "source-atop";
    g.fillStyle = "rgba(0,0,0,0.5)";
    g.fillRect(0, 0, c.width, c.height);
    sheet.dim = c;
  }
  return sheet.dim;
}

/** Small image taken from a sprite sheet (gem icon…). */
export function SpriteIcon({ sprite, root = "skills", size = 40, className }: { sprite?: Sprite | null; root?: string; size?: number; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const f = () => setTick((t) => t + 1);
    sheetListeners.add(f);
    return () => {
      sheetListeners.delete(f);
    };
  }, []);
  useEffect(() => {
    const c = ref.current;
    if (!c || !sprite) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = size * dpr;
    c.height = size * dpr;
    const g = c.getContext("2d")!;
    g.clearRect(0, 0, c.width, c.height);
    const s = sheetFor(root, sprite);
    if (!s) return;
    g.imageSmoothingQuality = "high";
    g.drawImage(s.sheet.img, s.sx, s.sy, s.sw, s.sh, 0, 0, c.width, c.height);
  }, [sprite, root, size, tick]);
  if (!sprite) return <span className={`sprite-empty ${className ?? ""}`} style={{ width: size, height: size }} />;
  return <canvas ref={ref} className={className} style={{ width: size, height: size }} />;
}

// ---------------------------------------------------------------------------
// Item images
// ---------------------------------------------------------------------------

const ART = itemArt as Record<string, string>;

/** Item image: the unique's own if it is one, otherwise its base's. */
/** Socketed jewels of the tree as node id -> picture URL (for TreeCanvas). */
export function jewelMap(list?: { node: number; name: string; baseName: string; rarity: string }[]) {
  const m = new Map<number, string>();
  for (const j of list ?? []) {
    const url = itemArtUrl({ name: j.name, title: j.name, baseName: j.baseName, rarity: j.rarity });
    if (url) m.set(j.node, url);
  }
  return m;
}

export function itemArtUrl(item: { name?: string; title?: string; baseName?: string; rarity?: string }): string | null {
  const keys = item.rarity === "UNIQUE" || item.rarity === "RELIC" ? [item.title, item.name, item.baseName] : [item.baseName, item.title, item.name];
  for (const k of keys) {
    if (k && ART[k]) return `https://cdn.poe2db.tw/image/${ART[k]}`;
  }
  return null;
}

/** PoB slot silhouette (when the slot is empty). */
const SLOT_ICON: Record<string, string> = {
  "Weapon 1": "icon_weapon.png",
  "Weapon 2": "icon_weapon_2.png",
  "Weapon 1 Swap": "icon_weapon_swap.png",
  "Weapon 2 Swap": "icon_weapon_2_swap.png",
  Helmet: "icon_helmet.png",
  "Body Armour": "icon_body_armour.png",
  Gloves: "icon_gloves.png",
  Boots: "icon_boots.png",
  Amulet: "icon_amulet.png",
  "Ring 1": "icon_ring_left.png",
  "Ring 2": "icon_ring_right.png",
  "Ring 3": "icon_ring_right.png",
  Belt: "icon_belt.png",
};
export function slotIconUrl(slot: string): string | null {
  const f = SLOT_ICON[slot];
  return f ? engineUrl("assets", f) : null;
}

export function ItemArt({ item, slot, className }: { item?: { name?: string; title?: string; baseName?: string; rarity?: string } | null; slot?: string; className?: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  const url = item ? itemArtUrl(item) : null;
  if (url && failed !== url) return <img className={`item-art ${className ?? ""}`} src={url} alt="" draggable={false} onError={() => setFailed(url)} />;
  const icon = slot ? slotIconUrl(slot) : null;
  if (!icon && slot && /^(Flask|Charm)/.test(slot)) return <SlotGlyph kind={slot.startsWith("Flask") ? "flask" : "charm"} className={className} />;
  if (icon) return <img className={`item-art slot-silhouette ${item ? "has-item" : ""} ${className ?? ""}`} src={icon} alt="" draggable={false} />;
  return null;
}

/** Drawn silhouettes for slots without an image in PoB (flasks, charms). */
function SlotGlyph({ kind, className }: { kind: "flask" | "charm"; className?: string }) {
  return (
    <svg className={`item-art slot-silhouette slot-glyph ${className ?? ""}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round">
      {kind === "flask" ? (
        <path d="M9.5 3h5M10 3v5.2c0 .5-.2 1-.5 1.4L6.6 13.8A5.5 5.5 0 0 0 11 21h2a5.5 5.5 0 0 0 4.4-7.2l-2.9-4.2c-.3-.4-.5-.9-.5-1.4V3M8 15h8" />
      ) : (
        <path d="M12 3l6 4v6c0 4-3 6.5-6 8-3-1.5-6-4-6-8V7zM12 8v7M9 11.5h6" />
      )}
    </svg>
  );
}
