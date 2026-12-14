import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { findFont, libraryFonts } from "@mockingbird/captions";
import { read } from "@mockingbird/timeline/changes";
import { savedHolding } from "@mockingbird/versions";
import { videos } from "./projects.ts";

/**
 * What uses a library file (#409, #440): a video, an older version of one,
 * or a graphic's page. Each answers the names it found, once, in order.
 */

/**
 * Whether a project file at `file`, holding `json`, names the library file
 * at `path` in the project at `dir`. A path is matched by the file it
 * reaches, not its spelling, so `../../FOOTAGE/Take.MOV` on a disk that
 * ignores case is a use. A text or the captions set in a font by its name
 * use the library file that name finds, as render would (#396).
 */
function naming(dir: string, path: string) {
  // lstat, not stat: a link in the library is its own entry, and a clip naming the file it points at doesn't use it.
  // A file removed or renamed since it was asked about (another page, the user's own hand) is used by nothing.
  const want = lstatSync(join(dir, path), { bigint: true, throwIfNoEntry: false });
  const base = basename(path).toLowerCase();
  const reaches = (p: string | undefined) => {
    try {
      const s = p === undefined ? undefined : lstatSync(p, { bigint: true, throwIfNoEntry: false });
      return !!want && s?.ino === want.ino && s.dev === want.dev;
    } catch {
      return false; // a string that isn't a path the disk can look up
    }
  };
  return (file: string, json: unknown): boolean => {
    const from = dirname(file);
    let fonts: ReturnType<typeof libraryFonts> | undefined;
    // Every string in the file, so a clip, a sound under it and an overlay's picture all count.
    const names = (x: unknown, key?: string): boolean => {
      if (typeof x === "string") {
        if (basename(x).toLowerCase() === base && reaches(resolve(from, x))) return true;
        if (key !== "font") return false;
        fonts ??= libraryFonts(file);
        return reaches(findFont(x, fonts)?.file);
      }
      return typeof x === "object" && x !== null && Object.entries(x).some(([k, v]) => names(v, k));
    };
    return names(json);
  };
}

/**
 * The videos, in the project at `dir` or in any of `threads`' folders, whose
 * project file names the library file at `path` (from the project folder).
 * A project file that can't be read counts as a use: what it names can't be known.
 */
export function usersOf(dir: string, threads: string[], path: string): string[] {
  const names = naming(dir, path);
  const out = new Set<string>();
  for (const d of [dir, ...threads]) {
    if (!existsSync(d)) continue;
    for (const v of videos(d)) {
      try {
        if (names(v.file, JSON.parse(readFileSync(v.file, "utf8")))) out.add(v.name);
      } catch {
        out.add(v.name); // changed while being read
      }
    }
  }
  return [...out].sort();
}

/**
 * A video's name from its project file's path in a version, as `videos`
 * names it, or undefined for a JSON file `videos` wouldn't take for one:
 * `videos/x/motion/props.json` is a graphic's, not a video's.
 */
function videoName(file: string, text: string): string | undefined {
  const parts = file.split("/");
  const [top, folder, own = ""] = parts;
  const where = parts.length === 1 || (parts.length === 3 && top === "videos");
  if (!where || !read(text)) return undefined;
  if (parts.length === 1) return basename(file, ".json");
  return own === "project.json" ? folder : `${folder} (${basename(own, ".json")})`;
}

/**
 * The videos an older version of names the library file at `path`, in the
 * versions there are to go back to in `dir` and each of `threads`. Only a
 * remove or rename asks, so a listing never reads them.
 */
export async function olderUsersOf(dir: string, threads: string[], path: string) {
  const names = naming(dir, path);
  // The name without its ending: a text names a font by it. JSON saves a `"` or `\` in it escaped.
  const stem = basename(path, extname(path));
  const out = new Set<string>();
  const texts = [...new Set([stem, JSON.stringify(stem).slice(1, -1)])];
  for (const saved of await savedHolding([dir, ...threads], texts)) {
    const name = videoName(saved.file, saved.text);
    // Parsed again by `names`: `read` checks the project, not every string in the file.
    if (name && names(join(dir, saved.file), JSON.parse(saved.text))) out.add(name);
  }
  return [...out].sort();
}

/** What a graphic's page is made of. */
const PAGE = /\.(html?|css|js)$/i;
/** A project's folders that hold no page. */
const NOT_PAGES = new Set(["footage", "assets", "renders", "node_modules"]);

/**
 * The pages (HTML, CSS, script) in the project at `dir` or `threads` that
 * name the library file at `path`, by their file's name.
 */
export function graphicsUsing(dir: string, threads: string[], path: string): string[] {
  const name = basename(path);
  const asked = [name, encodeURI(name), encodeURIComponent(name)].map((n) => n.toLowerCase());
  // The name only where a path or name starts: `footer-logo.png` doesn't use `logo.png`.
  const starts = (text: string, a: string) => {
    for (let at = text.indexOf(a); at >= 0; at = text.indexOf(a, at + 1)) {
      if (at === 0 || /[\s"'`/(=,]/.test(text[at - 1] as string)) return true;
    }
    return false;
  };
  const out = new Set<string>();
  // ponytail: a page is matched by the file's name in its text, not by what a browser would load, so
  // a page naming another folder's file of that name counts and a name a script builds doesn't.
  const walk = (folder: string, top: boolean) => {
    for (const e of readdirSync(folder, { withFileTypes: true })) {
      if (e.name.startsWith(".") || (top && NOT_PAGES.has(e.name))) continue;
      const p = join(folder, e.name);
      try {
        if (e.isDirectory()) walk(p, false);
        else if (e.isFile() && PAGE.test(e.name)) {
          const text = readFileSync(p, "utf8").toLowerCase();
          if (asked.some((a) => starts(text, a))) out.add(e.name);
        }
      } catch {
        // A folder or page that can't be read now uses nothing render could load either.
      }
    }
  };
  for (const d of [dir, ...threads]) if (existsSync(d)) walk(d, true);
  return [...out].sort();
}

type Use = { users: string[]; one: string; many: string } | undefined;

/** The first use the library file at `path` has now, in a video or a graphic, without waiting. */
export function usedNow(dir: string, threads: string[], path: string): Use {
  for (const [find, one, many] of [
    [usersOf, "", ""],
    [graphicsUsing, "the graphic ", "the graphics "],
  ] as const) {
    const users = find(dir, threads, path);
    if (users.length > 0) return { users, one, many };
  }
  return undefined;
}

/**
 * The first kind of use the library file at `path` has, the cheapest asked
 * first: its users' names, and what goes before one name or several. The
 * older versions take a wait, so a change acting on the answer asks
 * `usedNow` again after it, with no wait before the change.
 */
export async function usedBy(dir: string, threads: string[], path: string): Promise<Use> {
  const now = usedNow(dir, threads, path);
  if (now) return now;
  const users = await olderUsersOf(dir, threads, path);
  return users.length > 0
    ? { users, one: "an older version of ", many: "older versions of " }
    : undefined;
}
