import type { Project, Thread } from "@mockingbird/wire";

/** A thread as the list shows it: with the project it belongs to, which every row names. */
export type Listed = { thread: Thread; project: Project };

/** Newest first. Two at the same moment go by id, so the order never depends on how they came in. */
const newest = (a: Listed, b: Listed) =>
  b.thread.updatedAt - a.thread.updatedAt || (a.thread.id < b.thread.id ? -1 : 1);

const from = (projects: Project[], settled: boolean): Listed[] =>
  projects
    .filter((p) => !p.archived)
    .flatMap((project) => project.threads.map((thread) => ({ thread, project })))
    .filter(({ thread: t }) => !t.side && t.archived === settled);

/** Every project's threads that wait for the user, the newest first. A filter never hides one. */
export const waitingOn = (projects: Project[]): Listed[] =>
  from(projects, false)
    .filter((l) => l.thread.waiting)
    .sort(newest);

/**
 * Every other open thread in one list, the newest first. `only` is a
 * project's id, to show that one's alone. Side chats, settled threads and
 * archived projects are left out.
 */
export const listed = (projects: Project[], only?: string): Listed[] =>
  from(projects, false)
    .filter((l) => !l.thread.waiting && (!only || l.project.id === only))
    .sort(newest);

/** Every project's settled threads, the newest first. */
export const settledOf = (projects: Project[]): Listed[] => from(projects, true).sort(newest);

/** The projects to pick from, the one a thread moved in last first, then by name. */
export function byUse(projects: Project[]): Project[] {
  const at = (p: Project) => Math.max(0, ...p.threads.map((t) => t.updatedAt));
  return projects
    .filter((p) => !p.archived)
    .sort((a, b) => at(b) - at(a) || a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
}

/**
 * What tells each project apart from others of the same name, by id: the last
 * part of its folder's path that none of theirs has in that place. Case
 * doesn't count: "youtube" and "Youtube" read as one project. A project with a
 * name of its own has none.
 */
export function hints(projects: Project[]): Map<string, string> {
  const parts = (p: Project) => p.dir.split(/[\\/]/).filter(Boolean).reverse();
  const lower = (s?: string) => s?.toLowerCase();
  const open = projects.filter((p) => !p.archived);
  const found = new Map<string, string>();
  for (const p of open) {
    const twins = open.filter((o) => o !== p && lower(o.name) === lower(p.name)).map(parts);
    const hint =
      twins.length > 0 &&
      parts(p).find((part, i) => twins.every((t) => lower(t[i]) !== lower(part)));
    if (hint) found.set(p.id, hint);
  }
  return found;
}

const UNITS = [
  ["year", "y", 365 * 1440],
  ["month", "mo", 30 * 1440],
  ["day", "d", 1440],
  ["hour", "h", 60],
  ["minute", "m", 1],
] as const;

/** How long ago: `short` enough for a row (now, 5m, 18h, 3d, 2mo, 1y), and in `words` to be read out. */
export function ago(at: number, now: number): { short: string; words: string } {
  const minutes = Math.floor((now - at) / 60_000);
  const unit = UNITS.find(([, , size]) => minutes >= size);
  if (!unit) return { short: "now", words: "just now" }; // a clock put back, too
  const [word, letter, size] = unit;
  const n = Math.floor(minutes / size);
  return { short: `${n}${letter}`, words: `${n} ${word}${n === 1 ? "" : "s"} ago` };
}
