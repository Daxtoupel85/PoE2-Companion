// Builds from the game's build planner (.build: JSON with the ascendancy, passives by string id, gems by game id and
// target items), often several in a zip, one per stage of a guide ("ACT 1 - [1.0] Name", "ENDGAME (LOW LIFE) - …").
// Each file becomes a loadout of one build; here: the build's name and a short name per stage.
import * as api from "./api";

export interface GameStage {
  name: string;
  data: Record<string, unknown>;
}

const stem = (p: string) => (p.split(/[\\/]/).pop() ?? p).replace(/\.(zip|build)$/i, "");

/** "ACT 4 - Endgame - [1.0] ED Contagion…" -> "ACT 4 - Endgame": the part before the guide's own title */
function stageName(full: string, many: boolean) {
  const t = full.trim();
  const m = t.match(/^(.*?)\s+[-–]\s+\[/);
  if (m && m[1]) return m[1];
  if (many) {
    const i = t.lastIndexOf(" - ");
    if (i > 0) return t.slice(0, i);
  }
  return t;
}

export async function readGameStages(path: string): Promise<{ name: string; stages: GameStage[] }> {
  const files = await api.readGameBuild(path);
  const parsed = files
    .map((f) => {
      try {
        return { file: f.name, data: JSON.parse(f.text) as Record<string, unknown> };
      } catch {
        return null;
      }
    })
    .filter((x): x is { file: string; data: Record<string, unknown> } => !!x && typeof x.data === "object")
    .sort((a, b) => a.file.localeCompare(b.file, undefined, { numeric: true, sensitivity: "base" }));
  if (!parsed.length) throw new Error("No readable build in this file");
  const many = parsed.length > 1;
  const used = new Set<string>();
  const stages = parsed.map(({ file, data }) => {
    let name = stageName(typeof data.name === "string" && data.name ? data.name : file, many).replace(/[{}]/g, "").slice(0, 60) || "Stage";
    let k = 2;
    const base = name;
    while (used.has(name.toLowerCase())) name = `${base} ${k++}`;
    used.add(name.toLowerCase());
    return { name, data };
  });
  const first = parsed[0].data;
  const title = many ? stem(path) : typeof first.name === "string" && first.name ? first.name : stem(path);
  return { name: title, stages };
}
