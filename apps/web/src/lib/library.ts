import {
  type FinishedVideo,
  type Imported,
  kindOf,
  type Library,
  type LibraryItem,
  type LibraryKind,
  type ThreadVideo,
} from "@mockingbird/wire";
import { useEffect, useSyncExternalStore } from "react";
import { shownOf, timelineOf } from "./video";

/** The library's groups of files, in the order the page shows them, each with what an empty one says. */
export const GROUPS: Record<LibraryKind, { title: string; empty: string }> = {
  footage: { title: "Footage", empty: "Video you shot or recorded goes here." },
  pictures: {
    title: "Pictures",
    empty: "Photos, logos and drawings to show in a video go here.",
  },
  music: { title: "Music", empty: "Songs and sounds to play under a video go here." },
  fonts: { title: "Fonts", empty: "Fonts you want kept with this project go here." },
};

/** A row of the file tree: a file of the library, or a finished video. */
export type Entry = {
  /** Its group and file name, which no other row has. */
  key: string;
  group: GroupKey;
  name: string;
  /** A sound, brought in as music or as footage: it has a player and no picture. */
  sound: boolean;
  /** The library file, which can be renamed and removed; a finished video isn't one. */
  item?: LibraryItem;
} & Pick<FinishedVideo, "url" | "at" | "bytes" | "from"> &
  Pick<LibraryItem, "thumb" | "seconds">;
export type GroupKey = LibraryKind | "finished";
export type FileGroup = { key: GroupKey; title: string; empty: string; files: Entry[] };

/** As typed and as a Mac's disk writes it, an accented letter is the same. */
const plain = (s: string) => s.normalize("NFC").toLowerCase();

/** The tree's groups, all of them, or with a `query` only those with a file it finds. */
export function groupsOf(library: Library, query = ""): FileGroup[] {
  const kinds = (Object.keys(GROUPS) as LibraryKind[]).map((kind): FileGroup => {
    const files = library.items
      .filter((i) => i.kind === kind)
      .map((i) => ({
        ...{ key: `${kind}/${i.name}`, group: kind, name: i.name, item: i },
        ...{ url: i.url, at: i.at, bytes: i.bytes, thumb: i.thumb, seconds: i.seconds },
        sound: kind === "music" || (kind === "footage" && kindOf(i.name) === "music"),
      }));
    return { key: kind, ...GROUPS[kind], files };
  });
  const finished: FileGroup = {
    key: "finished",
    title: "Finished videos",
    empty: "Full renders of this project's videos show up here.",
    files: library.finished.map((f) => ({
      ...f,
      ...{ key: `finished/${f.name}`, group: "finished", name: f.title, sound: false },
    })),
  };
  const all = [...kinds, finished];
  const q = plain(query.trim());
  if (!q) return all;
  return all
    .map((g) => ({
      ...g,
      files: g.files.filter((f) => plain(`${f.name}\n${f.from ?? ""}`).includes(q)),
    }))
    .filter((g) => g.files.length > 0);
}

/** The file whose preview shows, by its key. `gone`: it left the library while it was picked. */
export type Picked = { key: string; gone?: true };
/** A rename or a remove made here, with the names its kind had before. `done`: the server has made it. */
export type Changing = { key: string; to?: string; before: string[]; done?: true };

/**
 * What's picked once the library has been read again. A file renamed here stays
 * picked under its new name, which the server settles (it keeps the ending);
 * one removed here leaves nothing picked; and any other that's missing is gone.
 */
export function follow(
  picked: Picked | undefined,
  library: Library,
  changing?: Changing,
): Picked | undefined {
  if (!picked) return undefined;
  const keys = groupsOf(library).flatMap((g) => g.files.map((f) => f.key));
  if (keys.includes(picked.key)) return { key: picked.key };
  if (changing?.key !== picked.key) return { key: picked.key, gone: true };
  if (changing.to === undefined) return undefined;
  const kind = picked.key.slice(0, picked.key.indexOf("/") + 1);
  const fresh = keys.filter((k) => k.startsWith(kind) && !changing.before.includes(k));
  const key = fresh.find((k) => k.startsWith(kind + changing.to)) ?? fresh[0];
  return key ? { key } : undefined;
}

const MINUTE = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
});
/** When a file came in or was made, to the minute. */
export const when = (at: number) => MINUTE.format(at);

const UNITS = ["KB", "MB", "GB", "TB"];

/** A file's size as a person reads it: "840 KB", "1.2 GB". */
export function size(bytes: number): string {
  let n = Math.max(bytes, 1000) / 1000;
  let unit = 0;
  for (; Math.round(n) >= 1000 && unit < UNITS.length - 1; unit++) n /= 1000;
  return `${n < 10 && unit > 0 ? n.toFixed(1) : Math.round(n)} ${UNITS[unit]}`;
}

/** How long a clip or a song plays: "0:07", "12:30", "1:02:03". */
export function length(seconds: number): string {
  const s = Math.round(seconds);
  const [h, m] = [Math.floor(s / 3600), Math.floor((s % 3600) / 60)];
  const two = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}

/**
 * What a drop holds: the files to bring in, and the names of folders, which a
 * browser can't read as bytes and the library can't take. Read as the drop
 * happens: the browser empties the list once the handler has run.
 */
export function dropped(data: Pick<DataTransfer, "items">): { files: File[]; folders: string[] } {
  const out = { files: [] as File[], folders: [] as string[] };
  for (const item of Array.from(data.items)) {
    if (item.kind !== "file") continue;
    const entry = item.webkitGetAsEntry?.();
    const file = item.getAsFile();
    if (entry?.isDirectory) out.folders.push(entry.name);
    else if (file) out.files.push(file);
  }
  return out;
}

/** Said of a dropped folder, in the place of an upload that could only fail. */
export const folderSaid = (name: string) =>
  `${name} is a folder, and a folder can't be added. Drop the files in it instead.`;

/**
 * `send`, unless `file` is one of the dropped `folders`, which is said instead: a folder's bytes
 * can't be read, and Chrome on Windows gives no error for trying.
 */
export async function unlessFolder<T>(file: File, folders: string[], send: () => Promise<T>) {
  if (folders.includes(file.name)) throw new Error(folderSaid(file.name));
  return send();
}

/** What became of a file, with the name it had when it was picked. */
export type Brought = Imported & { asked?: string };

/**
 * What to tell the user about files that were brought in: a sentence for
 * each one that couldn't come in, one for each the library already had, and
 * one for each that came in under another name (numbered, or its first dot
 * taken off). A file that simply came in needs no sentence: it's on the page.
 */
export function outcome(results: Brought[]): { refused: string[]; already: string[] } {
  const refused: string[] = [];
  const already: string[] = [];
  for (const r of results) {
    if ("error" in r) refused.push(r.error);
    else if (r.already) already.push(`${r.name} was already in the library.`);
    else if (r.asked && r.asked !== r.name) already.push(`${r.asked} was added as ${r.name}.`);
  }
  return { refused, already };
}

/**
 * A project's files on their way in, as done of total, and what became of
 * each, kept outside any view (#675): Library moved between the dock and the
 * side panel mid-import still shows how far it's got and which files failed.
 * Once an import is over and no Library view of the project is mounted, its
 * results go: the next view opens on the files, not on an old import's refusals.
 */
export type Importing = { busy?: { done: number; total: number }; results: Brought[] };
const NONE: Importing = { results: [] };
const imports = new Map<string, Importing>();
const heard = new Set<() => void>();
const listen = (fn: () => void) => {
  heard.add(fn);
  return () => void heard.delete(fn);
};
export const importOf = (project: string) => imports.get(project) ?? NONE;
const views = new Map<string, number>();
/** Drops a finished import's results when no view of the project is mounted. */
function sweep(project: string) {
  if (!views.get(project) && !imports.get(project)?.busy) imports.delete(project);
}
export function setImport(project: string, to: (i: Importing) => Importing) {
  imports.set(project, to(importOf(project)));
  for (const fn of heard) fn();
  sweep(project);
}
/** A Library view of `project` is mounted; the returned function says it's gone. */
export function viewing(project: string) {
  views.set(project, (views.get(project) ?? 0) + 1);
  return () => {
    views.set(project, (views.get(project) ?? 1) - 1);
    // A view moved to the side panel or the dock unmounts and mounts in one commit: look after it.
    setTimeout(() => sweep(project));
  };
}
export function useImport(project: string) {
  useEffect(() => viewing(project), [project]);
  return useSyncExternalStore(listen, () => importOf(project));
}

/** The video each open thread's timeline shows now, by thread (#460). The video panel keeps it. */
export const onTimeline = new Map<string, string>();

/**
 * The video footage from the library goes on (#407): the one the thread's
 * timeline shows, `showing`; before the panel has one, the one it shows at
 * first; or for a thread with no video, a new one named after the project.
 */
export const addingTo = (
  v: Pick<ThreadVideo, "timelines" | "outputs">,
  project: string,
  showing?: string,
) =>
  v.timelines.find((t) => t.name === showing)?.name ??
  timelineOf(v, shownOf(v.outputs))?.name ??
  project;
