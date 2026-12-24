import type { Change } from "@mockingbird/timeline/changes";
import { run } from "./blobs.ts";
import { changes, git, must } from "./git.ts";
import { hidden, isEdit } from "./holds.ts";

/**
 * Which videos a thread changed (#987). Keeping replaces those and leaves every other video in
 * the project as it is. It goes by folder, since a video's project file and its pages belong
 * together: `videos/<name>/` is one, and everything outside those is one more, named "".
 */
export const videoOf = (name: string) => /^videos\/[^/]+(?=\/)/.exec(name)?.[0] ?? "";

const split = (out: string) => out.split("\0").filter(Boolean);

/**
 * The videos the thread at `dir` changed in the versions the project's latest, `project`, hasn't
 * got ("" when the project has none), and in its unsaved work too when `dirty`. One it changed
 * and then went back on counts: the user can keep having gone back.
 */
export function touched(dir: string, project: string, dirty = false): Set<string> {
  const range = project ? `${project}..HEAD` : "HEAD";
  const names = split(
    git(dir, ["log", "--format=", "--name-only", "--no-renames", "-z", range]).out,
  );
  if (dirty) {
    // Each entry is two letters and a space before its path.
    const args = ["--no-optional-locks", "status", "--porcelain", "--no-renames", "-uall", "-z"];
    names.push(...split(must(dir, args)).map((line) => line.slice(3)));
  }
  return new Set(names.filter((n) => !hidden(n)).map(videoOf));
}

/**
 * Whether a file is a source (`holds.ts`) that no version of the thread at `dir` ever held. The
 * thread can't have deleted it, so keeping leaves the project's (#988).
 */
export function neverHad(dir: string): (name: string) => boolean {
  let had: Set<string> | undefined;
  return (name) => {
    if (isEdit(name)) return false;
    had ??= new Set(split(must(dir, ["log", "--format=", "--name-only", "--no-renames", "-z"])));
    return !had.has(name);
  };
}

/**
 * What keeping the thread at `dir` would change in the project, from the project's latest
 * version `project` ("root" when it has none) to the thread's, `mine`, in `changes`' words.
 */
export function keepChanges(dir: string, project: string, mine: string): Change[] {
  const own = touched(dir, project === "root" ? "" : project);
  const stays = neverHad(dir);
  return changes(
    dir,
    project,
    mine,
    (name, status) => own.has(videoOf(name)) && !(status === "D" && stays(name)),
  );
}

type Entry = { name: string; folder: boolean; id: string };

/** A folder's entries as git stores them: "<mode> <name>", NUL, and a 20-byte id, over and over. */
function entriesOf(raw: Buffer): Entry[] {
  const all: Entry[] = [];
  for (let at = 0; at < raw.length; ) {
    const end = raw.indexOf(0, at);
    const said = raw.subarray(at, end).toString();
    const space = said.indexOf(" ");
    at = end + 21;
    all.push({
      name: said.slice(space + 1),
      folder: said.startsWith("40000 "),
      id: raw.subarray(end + 1, at).toString("hex"),
    });
  }
  return all;
}

/**
 * What each version in `ids` holds of each video, as a key that's the same when the files are:
 * one git run however many versions there are. A video a version hasn't got has no key.
 */
export function videosIn(dir: string, ids: string[]): Map<string, Map<string, string>> {
  const out = run(
    dir,
    ["cat-file", "--batch"],
    ids.map((id) => `${id}^{tree}\n${id}:videos\n`).join(""),
  );
  let at = 0;
  const next = (): Entry[] => {
    const end = out.indexOf(10, at);
    const said = out.subarray(at, end).toString();
    at = end + 1;
    const [, type, size] = /^[0-9a-f]+ (\w+) (\d+)$/.exec(said) ?? [];
    if (!type) return []; // "<name> missing"
    const raw = out.subarray(at, at + Number(size));
    at += Number(size) + 1;
    return type === "tree" ? entriesOf(raw) : [];
  };
  return new Map(
    ids.map((id) => {
      const top = next().filter((e) => e.name !== "videos" && !hidden(e.name));
      const inVideos = next().filter((e) => !hidden(e.name));
      const rest = [...top, ...inVideos.filter((e) => !e.folder)];
      const keys = new Map<string, string>(
        inVideos.filter((e) => e.folder).map((e) => [`videos/${e.name}`, e.id]),
      );
      if (rest.length) keys.set("", rest.map((e) => `${e.name} ${e.id}`).join("\n"));
      return [id, keys] as const;
    }),
  );
}
