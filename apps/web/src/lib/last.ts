import type { Project } from "@mockingbird/wire";

/** The open conversation used last in `projects`, leaving out settled ones and archived projects (#410). */
export function lastUsed(projects: Project[]): string | undefined {
  const open = projects.filter((p) => !p.archived).flatMap((p) => p.threads);
  const live = open.filter((t) => !t.archived);
  return live.reduce<(typeof live)[number] | undefined>(
    (a, b) => (a && a.updatedAt >= b.updatedAt ? a : b),
    undefined,
  )?.id;
}
