import type { Workspace } from "@mockingbird/store";

/**
 * When each of a project's library files came in, by its path from the project's folder, as
 * the server saw it (#570), so a rename keeps it. A file brought in some other way has none.
 */
const key = (project: string) => `library-at:${project}`;

export function cameIn(ws: Workspace, project: string): Record<string, number> {
  try {
    return JSON.parse(ws.setting(key(project)) ?? "{}");
  } catch {
    return {};
  }
}

/** Changes the project's times with `change`, and saves them. */
export function noteCameIn(
  ws: Workspace,
  project: string,
  change: (m: Record<string, number>) => void,
): void {
  const m = cameIn(ws, project);
  change(m);
  ws.setSetting(key(project), JSON.stringify(m));
}
