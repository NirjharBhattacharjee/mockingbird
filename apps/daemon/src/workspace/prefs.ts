import type { Workspace } from "@mockingbird/store";
import type { Prefs } from "@mockingbird/wire";
import { Refuse } from "./runs.ts";

/**
 * The page's saved settings (#536): theme, font, layout. They live in
 * `workspace.db`, not the page's own storage, because the desktop app
 * starts the engine on a new port each launch and a page's storage is
 * kept per port. The engine keeps them whole and reads none of them.
 */

/** The most bytes the settings may take. */
export const PREFS_MAX = 16 * 1024;
const KEY = "prefs";

/** `GET /api/prefs` answers the saved settings, `{}` at first; `PUT` replaces them. */
export async function prefs(ws: Workspace, req: Request): Promise<Prefs> {
  if (req.method === "GET") return JSON.parse(ws.setting(KEY) ?? "{}");
  if (req.method !== "PUT") throw new Refuse(405, "Settings are read or saved whole.");
  const text = await req.text();
  if (Buffer.byteLength(text) > PREFS_MAX) {
    throw new Refuse(413, "Those settings are too big to save.");
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = undefined;
  }
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    throw new Refuse(400, "Those settings couldn't be read. Reload the page and try again.");
  }
  ws.setSetting(KEY, JSON.stringify(body));
  return {};
}
