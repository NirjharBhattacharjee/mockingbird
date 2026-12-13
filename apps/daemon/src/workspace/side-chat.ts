import type { Workspace } from "@mockingbird/store";

/**
 * The project's one side chat, or undefined before it's made. The database
 * allows one side thread per project, archived or not, so one that was
 * archived comes back rather than a second being made.
 */
export function sideChat(ws: Workspace, project: string, changed: () => void): string | undefined {
  const had = ws.threads(project).find((x) => x.side);
  if (had?.archivedAt !== undefined) {
    ws.changeThread(had.id, { archived: false });
    changed();
  }
  return had?.id;
}
