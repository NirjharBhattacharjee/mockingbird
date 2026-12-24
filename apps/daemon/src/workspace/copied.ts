import { basename } from "node:path";
import type { Workspace } from "@mockingbird/store";

/**
 * The finished videos already copied to a project's `renders/` (#960), so one the user removes or
 * moves from there doesn't come back. Each is kept by its thread and name with its size and time:
 * a new render under an old name is a new video.
 * ponytail: a deleted thread's entries stay, some 60 bytes a render. Drop them on delete if it's felt.
 */
type Render = { name: string; bytes: number; at: number };
export type Copied = { has(dir: string, o: Render): boolean; add(dir: string, o: Render): void };

/** When this workspace began to keep what it copied, in ms. */
const SINCE = "renders-copied-since";
const key = (project: string) => `renders-copied:${project}`;

/**
 * For the server's start. Every render finished before the first start with this was copied at the
 * end of its turn, but nothing says so, and the user may have removed the copy: they all count.
 */
export function noteCopies(ws: Workspace): void {
  if (ws.setting(SINCE) === undefined) ws.setSetting(SINCE, JSON.stringify({ at: Date.now() }));
}

export function copiedIn(ws: Workspace, project: string): Copied {
  const read = (k: string) => {
    try {
      return JSON.parse(ws.setting(k) ?? "{}");
    } catch {
      return {}; // unreadable, or the workspace is closing: what's in `renders/` still says
    }
  };
  const name = (dir: string, o: Render) => `${basename(dir)}/${o.name}`;
  return {
    has(dir, o) {
      if (o.at < (read(SINCE).at ?? 0)) return true;
      const was = read(key(project))[name(dir, o)];
      return was?.[0] === o.bytes && was[1] === o.at;
    },
    add(dir, o) {
      const all = { ...read(key(project)), [name(dir, o)]: [o.bytes, o.at] };
      ws.setSetting(key(project), JSON.stringify(all));
    },
  };
}
