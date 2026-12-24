import { basename, dirname, isAbsolute, join } from "node:path";
import { type Change, describe, read, type Shot } from "@mockingbird/timeline/changes";
import { hidden, isEdit, MOST, on } from "./holds.ts";

/** What changed in a file, in words. */

/**
 * A file as the user knows it, never by its path or name (#405): a video's project file by its
 * folder's name, its look, a graphic's page or a style by what it is, with the video it's in.
 */
function called(name: string, isProject: boolean): string {
  const folder = dirname(name) === "." ? "" : basename(dirname(name));
  if (isProject) return folder ? `Video ${folder}` : "The video";
  const file = basename(name);
  const what = /(^|\.)look\.[cm]?[jt]s$/.test(file)
    ? "The look"
    : file.endsWith(".html")
      ? "A graphic"
      : file.endsWith(".css")
        ? "A style"
        : /\.(a?png|jpe?g|jfif|webp|gif|avif|bmp|ico|tiff?|hei[cf]|svg)$/i.test(file)
          ? "A picture"
          : "A file";
  return folder ? `${what} of video ${folder}` : what;
}

/** Whether a file's text says what changed in it. Any other is said by name, so it's never read. */
export const isText = (name: string) => name.endsWith(".json");

/**
 * git's letter for a change in the folder at `top`, or "big" for a file it says is deleted that's
 * still on disk, too big for a version now: nobody removed that one. ponytail: read from the disk
 * as it is, so a version that did remove a file says "big" too once a big one is in its place.
 */
export function statusOf(top: string, status: string, name: string): string {
  if (status !== "D" || isEdit(name)) return status;
  const s = on(join(top, name));
  return s?.isFile() && s.size > MOST ? "big" : status;
}

/**
 * What changed in one file, given its text before and after (undefined where it isn't there):
 * a project file's changes in words, any other file by name. At least one line, but for a hidden file. A
 * change's frames name their source from the project folder, wherever under it the file is.
 * A hidden file says nothing: versions from before it was left out can hold one, and it
 * leaving them isn't the user's change. Only a .json's text is read, so only it needs giving.
 * `status` is `statusOf`'s. `changes` and `changesMany` both say it this way, so the two can't drift apart.
 */
export function fileChanges(
  status: string,
  name: string,
  before?: string,
  after?: string,
): Change[] {
  if (hidden(name)) return [];
  const was = read(before);
  const now = read(after);
  const isProject = (was || before === undefined) && (now || after === undefined) && (was || now);
  // A clip's path is from its project file's folder; a caller has only the project's.
  const here = (s?: Shot) =>
    s && { ...s, path: isAbsolute(s.path) ? s.path : join(dirname(name), s.path) };
  const said = isProject
    ? describe(was, now, dirname(name).replace(/^\.$/, "")).map((c) => ({
        ...c,
        ...{ before: here(c.before), after: here(c.after), file: name },
      }))
    : [];
  // A change with no wording (a reformatted file, a field describe doesn't know) is still a change.
  if (said.length) return said;
  // A project file that stopped reading as one, or reads as one again (#568).
  const broke = name.endsWith(".json") && before !== undefined && after !== undefined;
  if (broke && !was !== !now) {
    return [{ text: `The project file was ${was ? "damaged" : "repaired"}`, file: name }];
  }
  const done = status === "A" ? "added" : status === "D" ? "removed" : "changed";
  if (status === "big") {
    return [{ text: `${called(name, false)} grew too big for a version`, status: "changed" }];
  }
  // Not in `what`, which a version's title is counted from: it says the file by name (#686).
  return [{ text: `${called(name, !!isProject)} ${done}`, status: done }];
}

/** `list` with its pictures counted, not said one by one: a page can show hundreds. */
export function counted(list: Change[]): Change[] {
  const same = new Map<string, number>();
  for (const { text } of list) same.set(text, (same.get(text) ?? 0) + 1);
  return list.flatMap((c) => {
    const n = same.get(c.text) ?? 0;
    if (n === 1 || !c.text.startsWith("A picture ")) return [c];
    same.set(c.text, 0); // said once: the rest say nothing
    return n ? [{ ...c, text: c.text.replace("A picture", `${n} pictures`) }] : [];
  });
}
