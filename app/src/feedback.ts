// Feedback from users: opens the public repository's issue forms (bug report, feature idea) or its discussions in the
// browser, with the app and engine versions filled in. Nothing is sent by the app: the user reads and posts it.
import { getVersion } from "@tauri-apps/api/app";
import { openUrl } from "@tauri-apps/plugin-opener";
import * as api from "./api";

const IS_TEST = import.meta.env.VITE_POE2C_TEST === "1";
export const REPO_URL = "https://github.com/Daxtoupel85/PoE2-Companion";

async function versions(): Promise<string> {
  const [app, engine] = await Promise.allSettled([getVersion(), api.engineInfo()]);
  const a = app.status === "fulfilled" ? app.value : "?";
  const e = engine.status === "fulfilled" ? engine.value.version : "?";
  return `PoE 2 Companion${IS_TEST ? " Test" : ""} ${a}, Path of Building ${e}`;
}

export async function openFeedback(kind: "bug" | "idea" | "discuss") {
  if (kind === "discuss") return openUrl(`${REPO_URL}/discussions`);
  const template = kind === "bug" ? "bug_report.yml" : "feature_idea.yml";
  const params = new URLSearchParams({ template, version: await versions() });
  return openUrl(`${REPO_URL}/issues/new?${params}`);
}
