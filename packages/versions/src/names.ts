import { type Dirent, readdirSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { hidden, isEdit, on } from "./holds.ts";

/** Finding the files a page, a script, a style sheet or data names (#867): the text says a name, the disk says whether it's one. */

/** A file a text names, from the top. `link`: it's one, or behind one. `whole`: named by its full path. `sure`: named as a file, not in a sentence. */
export type Found = { inside: string; link: boolean; whole: boolean; sure: boolean };
type Hit = Omit<Found, "sure">;

/** One spelling for a name the disk may take in several: letter case, and accents written apart. */
const folded = (name: string) => name.normalize("NFC").toLowerCase();

/**
 * Finds files in the folder `top` by their path from there, each folder read once. What it gives
 * is spelled as the disk has it; undefined when nothing's there.
 */
export function finder(
  top: string,
): (path: string) => { inside: string; link: boolean } | undefined {
  type Folder = { link: boolean; files: Map<string, Dirent>; other: Map<string, string> };
  const seen = new Map<string, Folder>();
  const open = (folder: string): Folder => {
    let known = seen.get(folder);
    if (!known) {
      const path = join(top, folder);
      // Asked of the disk: a junction can be listed as a plain folder.
      const link = !!folder && !!on(path)?.isSymbolicLink();
      let all: Dirent[] = [];
      try {
        if (!link) all = readdirSync(path, { withFileTypes: true });
      } catch {
        // Not a folder, or not to be read: nothing's found in it.
      }
      known = {
        link,
        files: new Map(all.map((e) => [e.name, e])),
        other: new Map(all.map((e) => [folded(e.name), e.name])),
      };
      seen.set(folder, known);
    }
    return known;
  };
  return (path) => {
    const parts = path.split(sep);
    let folder = "";
    for (const [i, part] of parts.entries()) {
      const { files, other } = open(folder);
      const like = files.has(part) ? part : other.get(folded(part));
      const entry = like === undefined ? undefined : files.get(like);
      // Another spelling is this file only where the disk says so.
      if (!entry || (like !== part && !on(join(top, folder, part)))) return;
      const inside = folder ? join(folder, entry.name) : entry.name;
      if (i === parts.length - 1) {
        const link = entry.isSymbolicLink();
        return link || entry.isFile() ? { inside, link } : undefined;
      }
      if (open(inside).link) {
        const rest = join(inside, ...parts.slice(i + 1));
        const there = on(join(top, rest));
        return there && !there.isDirectory() ? { inside: rest, link: true } : undefined;
      }
      folder = inside;
    }
  };
}

/** Endings looked for anywhere in a text. Any other is found only as a whole string, `"scan.xyz"`: words with a dot in them are everywhere. */
const KNOWN = new RegExp(
  `^\\.(${[
    "a?png|jpe?g|jfif|webp|gif|avif|bmp|ico|tiff?|hei[cf]|svg|hdr|exr|ktx2?|basis|dds",
    "mp4|m4[av]|mov|webm|mkv|og[agv]|opus|mp3|wav|aac|flac",
    "[ot]tf|ttc|woff2?|glb|gltf|bin|obj|mtl|stl|ply|fbx|usdz|drc|wasm|lottie|riv",
    "jsonl?|geojson|txt|csv|tsv|xml|md|vtt|srt|ass|cube|glsl|vert|frag|wgsl|css|[cm]?[jt]s|html?",
  ].join("|")})$`,
  "i",
);
/** What can come before a name in a page, a script or a style sheet. */
const BEFORE = /["'`(),=:;<>\s{}|[\]&+]/;
const QUOTE = /["'`]/;
/** The most characters looked back over for where a name starts, and the most starts tried. */
const LONGEST = 600;
const STARTS = 40;

/**
 * The files `text` names, each path in it taken from one of `folders` (from the finder's top at
 * `at`) and only in `home` or below. ponytail: at most 40 starts are tried for a name that isn't
 * a whole string, so one with more spaces and commas than that is missed. `away` is told of a name
 * that could be a file's there but isn't one yet, and that git won't tell of when it is: the paths
 * from `at` it could be at.
 */
export function namesIn(
  text: string,
  at: string,
  home: string,
  folders: string[],
  find: ReturnType<typeof finder>,
  away?: (paths: string[]) => void,
): Found[] {
  const all = new Map<string, Found>();
  const tried = new Map<string, Hit[]>(); // a script says one name many times
  const look = (name: string) => {
    const hits = tried.get(name) ?? there(name, at, home, folders, find);
    tried.set(name, hits);
    return hits;
  };
  const take = (hits: Hit[], start: number) => {
    const sure = /["'`(=]/.test(text[start - 1] ?? "");
    for (const hit of hits) {
      const had = all.get(hit.inside);
      all.set(hit.inside, {
        ...hit,
        whole: hit.whole || !!had?.whole,
        sure: sure || !!had?.sure,
      });
    }
  };
  for (const m of text.matchAll(/\.(?=[a-z0-9]*[a-z])[a-z0-9]{1,12}(?![\w-])/gi)) {
    const end = m.index + m[0].length;
    const known = KNOWN.test(m[0]);
    if (!known && !QUOTE.test(text[end] ?? "")) continue;
    const back = Math.max(0, end - LONGEST);
    const from = back + text.slice(back, end).lastIndexOf("\n") + 1;
    // Most names are the whole string they're in.
    let quote = end - 1;
    while (quote >= from && !QUOTE.test(text[quote] ?? "")) quote--;
    if (quote >= from && text[quote - 1] !== "\\") {
      const hits = look(text.slice(quote + 1, end));
      if (hits.length) {
        take(hits, quote + 1);
        continue;
      }
    }
    // Else the longest that's there: a name can hold spaces, commas and brackets.
    const opens = known ? BEFORE : QUOTE;
    let best: [Hit[], number] | undefined;
    for (let i = end - 1, tries = 0; i >= from && tries < STARTS; i--) {
      const first = i === 0 || text[i - 1] === "\n";
      if (!first && !opens.test(text[i - 1] ?? "")) continue;
      tries++;
      const hits = look(text.slice(i, end));
      if (hits.length) best = [hits, i];
    }
    if (best) take(...best);
    else if (known && away) {
      // As a name is written: a whole string, `url(late.png)` or `src=late.png`.
      const start = text.slice(from, end).search(/[^"'`(=]*$/) + from;
      const paths = start > from ? couldBe(text.slice(start, end), at, home, folders) : [];
      if (paths.length) away(paths);
    }
  }
  return [...all.values()];
}

/**
 * The files in `home` or below that `name` is, as a page or a file it loads writes it: the one in
 * each of `folders` that has it, since the text doesn't say which of them it's read from.
 */
function there(
  name: string,
  at: string,
  home: string,
  folders: string[],
  find: ReturnType<typeof finder>,
): Hit[] {
  const other = plain(name);
  for (const path of other === name ? [name] : [name, other]) {
    const hits = folders.flatMap((folder) => {
      const full = resolve(at, folder, path);
      const below = relative(resolve(at, home), full);
      if (!below || below.split(sep)[0] === ".." || isAbsolute(below)) return [];
      const hit = find(relative(at, full));
      return hit ? [{ ...hit, whole: isAbsolute(path) }] : [];
    });
    if (hits.length) return hits;
  }
  return [];
}

/** Where `name`, which is no file now, could be one a version would hold in `home` or below, and not one of the edit's own types. */
function couldBe(name: string, at: string, home: string, folders: string[]): string[] {
  // On the web, data in the page, or the page's own text after a tag.
  if (/^\s*([a-z][\w+.-]+:|\/\/)|[<>{};]/i.test(name)) return [];
  return folders.flatMap((folder) =>
    [...new Set([name, plain(name)])].flatMap((path) => {
      const full = resolve(at, folder, path);
      const below = relative(resolve(at, home), full);
      const said = below.split(sep).join("/");
      const could = !!below && !isAbsolute(below) && !hidden(said) && !isEdit(said);
      return could && below.split(sep)[0] !== ".." ? [relative(at, full)] : [];
    }),
  );
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const char = (code: number, or: string) => (code <= 0x10ffff ? String.fromCodePoint(code) : or);

/** A name without a page's, a script's or a URL's escapes: `logo%20one.png`, `R&amp;D.png`, `it\'s.png`. */
function plain(name: string): string {
  if (!/[&\\%]|^\/+[a-z]:/i.test(name)) return name;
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

/** A page's or a script's bytes as text: UTF-16 by its mark, else UTF-8, else a letter a byte, as older pages are. */
export function decode(bytes: Buffer): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return bytes.toString("latin1");
  }
}
