import { closeSync, fstatSync, readFileSync, readSync, realpathSync } from "node:fs";
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { Project } from "@mockingbird/timeline";
import { hidden, isEdit, isLibrary, on, projectIn } from "./holds.ts";
import { linkTo, openOwn } from "./own.ts";

/**
 * The files a video plays (#867), in one list for keeping a thread and for starting one: its
 * clips, inserts and sounds, a sound's generator, an effect's file (a LUT), and what a graphic's
 * page shows or loads that no version holds.
 */

/** A file a project file names, and how to have it name another. */
export type Named = { path: string; what: "clip" | "file"; set: (path: string) => void };

/** Each file `project` names itself, as it's written there. */
export function namedIn(project: Project): Named[] {
  const all: Named[] = [];
  for (const item of [...project.clips, ...project.inserts, ...project.audio]) {
    if (item.path) {
      all.push({ path: item.path, what: "clip", set: (path) => Object.assign(item, { path }) });
    }
  }
  for (const { generator: g } of project.audio) {
    if (g) all.push({ path: g.generator, what: "file", set: (path) => (g.generator = path) });
  }
  for (const { effects } of [...project.clips, ...project.inserts, ...(project.adjust ?? [])]) {
    for (const e of effects ?? []) {
      if (typeof e.file === "string" && e.file) {
        all.push({ path: e.file, what: "file", set: (path) => (e.file = path) });
      }
    }
  }
  return all;
}

/** `path`, as a file in `folder` of the thread or project at `top` names it, from `top`; undefined outside it. */
export function insideOf(top: string, folder: string, path: string): string | undefined {
  if (!path || isAbsolute(path)) return;
  const inside = relative(top, resolve(top, folder, path));
  return inside && inside.split(sep)[0] !== ".." && !isAbsolute(inside) ? inside : undefined;
}

/** Where a text names a file: the text, from the top, and where in it the name ends. */
export type Spot = { by: string; end: number; whole: boolean };
/** A file a video plays, from the top. `spot` is where a page, or what the page loads, names it. */
export type Play = { inside: string; what: "clip" | "file"; spot?: Spot };

/**
 * Each file that the project files `names` in the thread or project at `top` play. What a page
 * names is told from other text by being there: in `at`, the project when `top` is a thread
 * that hasn't got its files yet.
 */
export function plays(top: string, names: string[], at = top): Play[] {
  const all = new Map<string, Play>();
  const pages = new Set<string>();
  for (const name of names) {
    const project = projectIn(join(top, name));
    for (const { path, what } of project ? namedIn(project) : []) {
      const inside = insideOf(top, dirname(name), path);
      if (!inside) continue;
      if (!all.has(inside)) all.set(inside, { inside, what });
      if (what === "clip" && /\.html?$/i.test(inside)) pages.add(inside);
    }
  }
  return [...all.values(), ...[...pages].flatMap((page) => shown(top, page, at))];
}

/** Pictures, video, sound, fonts and 3D that a page can show, each known by how it starts. */
const MEDIA =
  /^\.(a?png|jpe?g|jfif|webp|gif|avif|bmp|ico|mp4|m4[av]|mov|webm|mkv|og[agv]|opus|mp3|wav|aac|flac|[ot]tf|ttc|woff2?|glb|wasm)$/i;
const STARTS =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: these are files' first bytes.
  /^(\x89PNG|\xff\xd8\xff|GIF8|RIFF|BM|\0\0[\x01\x02]\0|[\s\S]{4}(ftyp|moov|mdat|wide|free|skip)|\x1aE\xdf\xa3|OggS|ID3|\xff[\xe2-\xfd]|fLaC|FORM|wOF[F2]|OTTO|\0\x01\0\0|true|ttcf|glTF|\0asm)/;
/** Text a page can load. */
const TEXT =
  /^\.(svg|json|geojson|gltf|txt|csv|tsv|xml|md|vtt|srt|glsl|vert|frag|obj|mtl|css|m?js|html?)$/i;
/** Text that can name more files. */
const NAMES = /\.(html?|css|m?js|json|svg|gltf)$/i;

/** Whether the open file `fd`, called `name`, is of a kind a page can show or load, by its name and how it starts. */
export function canShow(fd: number, name: string): boolean {
  const ext = extname(name);
  const bytes = Buffer.alloc(Math.min(fstatSync(fd).size, 4096));
  readSync(fd, bytes, 0, bytes.length, 0);
  if (MEDIA.test(ext)) return STARTS.test(bytes.toString("latin1"));
  if (!TEXT.test(ext) || bytes.includes(0)) return false;
  const text = bytes.toString("utf8").replace(/^\ufeff/, "");
  if (/^\.svg$/i.test(ext)) return /^\s*</.test(text);
  return !/^\.(json|geojson|gltf)$/i.test(ext) || /^\s*[[{"]/.test(text);
}

/** The text of the file `inside` the thread at `top`, or else the project at `at`; undefined when it's in neither. */
export function textOf(top: string, at: string, inside: string): string | undefined {
  for (const dir of new Set([top, at])) {
    try {
      const fd = openOwn(dir, inside);
      try {
        return readFileSync(fd, "utf8");
      } finally {
        closeSync(fd);
      }
    } catch {
      // Not there, or a link: the project's own is read there.
    }
  }
}

/**
 * What the page `page` shows or loads that no version holds: files in its folder and below,
 * which is all a page can read (#312), that its text names, or a script, a style sheet or data
 * it loads does. A name built up by code can't be found.
 */
function shown(top: string, page: string, at: string): Play[] {
  const found: Play[] = [];
  const home = dirname(page);
  const texts = new Set([page]);
  for (const by of texts) {
    const text = textOf(top, at, by) ?? "";
    // A script's `fetch` goes from the page, its `import` from its own folder.
    const folders = /\.(css|svg|gltf)$/i.test(by) ? [dirname(by)] : [home, dirname(by)];
    for (const { inside, end, whole } of namesIn(text, at, home, new Set(folders), by)) {
      if (NAMES.test(inside)) texts.add(inside);
      const name = inside.split(sep).join("/");
      const held = isEdit(name) && !isLibrary(name) && !hidden(name) && !linkTo(at, inside);
      if (!held) found.push({ inside, what: "file", spot: { by, end, whole } });
    }
  }
  return found;
}

/** What can come before a name in a page, a script or a style sheet. */
const BEFORE = /["'`(),=:;<>\s{}|[\]&+]/;
/** The most characters looked back over for where a name starts. */
const LONGEST = 600;

/** The files on disk that `text`, of the file `by`, names, and where each name ends. */
function* namesIn(text: string, at: string, home: string, folders: Set<string>, by: string) {
  const isPage = /\.html?$/i.test(by);
  const tried = new Map<string, ReturnType<typeof there>>(); // a script says one name many times
  for (const m of text.matchAll(/\.[a-z0-9]{1,8}(?![\w-])/gi)) {
    const end = m.index + m[0].length;
    const known = MEDIA.test(m[0]) || TEXT.test(m[0]);
    // Any other kind only as a whole string: words with a dot in them are everywhere.
    if (!known && !/["'`]/.test(text[end] ?? "")) continue;
    if (isPage && isWords(text, m.index, end)) continue;
    const back = Math.max(0, end - LONGEST);
    const from = back + text.slice(back, end).lastIndexOf("\n") + 1;
    const line = text.slice(from, end);
    // The longest name that's there: one can hold spaces, commas and brackets.
    for (let i = known ? 0 : line.lastIndexOf(text[end] ?? "") + 1; i < line.length; i++) {
      if (i ? !BEFORE.test(line[i - 1] ?? "") : from && !/[\n"'`]/.test(text[from - 1] ?? "")) {
        continue;
      }
      const name = line.slice(i);
      if (!tried.has(name)) tried.set(name, there(name, at, home, folders));
      const hit = tried.get(name);
      if (hit) {
        yield { ...hit, end };
        break;
      }
      if (!known) break;
    }
  }
}

/** Whether a name in a page is only words on it, between two tags: `<p>logo.png</p>`. */
function isWords(html: string, start: number, end: number): boolean {
  const before = html.slice(Math.max(0, start - LONGEST), start);
  const from = Math.max(before.lastIndexOf("<"), before.lastIndexOf(">"));
  if (before[from] !== ">") return false;
  const to = html.slice(end, end + LONGEST).search(/[<>]/);
  return (
    html[end + to] === "<" &&
    to >= 0 &&
    !/["'`(=]/.test(before.slice(from + 1) + html.slice(end, end + to))
  );
}

/** The file in `home` or below that `name` is, as a page or a file it loads writes it; undefined when there's none. */
function there(name: string, at: string, home: string, folders: Set<string>) {
  for (const path of new Set([name, plain(name)])) {
    for (const folder of folders) {
      const full = resolve(at, folder, path);
      const below = relative(resolve(at, home), full);
      if (!below || below.split(sep)[0] === ".." || isAbsolute(below)) continue;
      const file = on(full);
      if (!file?.isFile() && !file?.isSymbolicLink()) continue;
      const inside = relative(at, full);
      return { inside: linkTo(at, inside) ? inside : asOnDisk(at, full), whole: isAbsolute(path) };
    }
  }
}

/** `full` from `at`, in the letter case the disk has: git and the project's folder go by that. */
const asOnDisk = (at: string, full: string) =>
  relative(realpathSync.native(at), realpathSync.native(full));

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const char = (code: number, or: string) => (code <= 0x10ffff ? String.fromCodePoint(code) : or);

/** A name without a page's, a script's or a URL's escapes: `logo%20one.png`, `R&amp;D.png`, `it\'s.png`. */
function plain(name: string): string {
  return name
    .replace(/&(?:#x([0-9a-f]+)|#(\d+)|(amp|lt|gt|quot|apos));/gi, (all, hex, dec, word) =>
      word ? (ENTITIES[word.toLowerCase()] ?? all) : char(Number(hex ? `0x${hex}` : dec), all),
    )
    .replace(/\\(?:u([0-9a-f]{4})|x([0-9a-f]{2})|(.))/gi, (all, u, x, other) =>
      other === undefined ? char(Number(`0x${u ?? x}`), all) : other,
    )
    .replace(/(?:%[0-9a-f]{2})+/gi, (run) => {
      try {
        return decodeURIComponent(run);
      } catch {
        return run;
      }
    })
    .replace(/^\/+(?=[a-z]:\/)/i, ""); // a file URL on Windows: `/C:/Users`
}
