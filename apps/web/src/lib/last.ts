import type { Project } from "@mockingbird/wire";

/**
 * The conversation in `projects` the user opened last, leaving out settled
 * ones, side chats and archived projects (#410). One never opened in a window, from
 * before the engine kept that, counts by when it last moved, after every
 * opened one.
 */
export function lastUsed(projects: Project[]): string | undefined {
  const open = projects.filter((p) => !p.archived).flatMap((p) => p.threads);
  const live = open.filter((t) => !t.archived && !t.side);
  const key = (t: (typeof live)[number]) => [t.openedAt ?? -1, t.updatedAt] as const;
  return live.reduce<(typeof live)[number] | undefined>((a, b) => {
    if (!a) return b;
    const [x, y] = [key(a), key(b)];
    return x[0] > y[0] || (x[0] === y[0] && x[1] >= y[1]) ? a : b;
  }, undefined)?.id;
}
