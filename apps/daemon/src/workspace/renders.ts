import {
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  realpathSync,
  rmSync,
  statSync,
} from "node:fs";
import { link } from "node:fs/promises";
import { basename, dirname, extname, join, resolve } from "node:path";
import type { Workspace } from "@mockingbird/store";
import type { ServerMessage } from "@mockingbird/wire";
import { DRAFT, MATTE } from "../runtime.ts";
import { type Copied, copiedIn } from "./copied.ts";
import { copyNew, NO_HARD_LINKS } from "./library.ts";
import { readProject, videos } from "./projects.ts";

/** The renders in a thread's folder (#382): which files they are, and sending one to the page. */

/** Library links and tooling: never where the thread's renders are. */
const SKIP = new Set(["footage", "assets", ".git", "node_modules"]);
export const TYPES: Record<string, string> = {
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
};
type Found = { name: string; at: number; bytes: number; path: string };

/**
 * Whether an MP4 or MOV is finished. ffmpeg writes its `moov` box last, and
 * `render` claims a name with an empty file before it starts, so a render
 * still on its way has none.
 */
function finished(path: string, size: number): boolean {
  const fd = openSync(path, "r");
  try {
    const head = Buffer.alloc(16);
    for (let at = 0; at + 8 <= size; ) {
      if (readSync(fd, head, 0, 16, at) < 8) return false;
      if (head.toString("latin1", 4, 8) === "moov") return true;
      let length = head.readUInt32BE(0);
      if (length === 1) length = Number(head.readBigUInt64BE(8));
      if (length < 8) return false; // 0 is "to the end of the file", and it wasn't moov
      at += length;
    }
    return false;
  } finally {
    closeSync(fd);
  }
}

/** What each project file plays: `readProject` gives the same value until the file changes. */
const plays = new WeakMap<object, Set<string>>();

/** The files the thread's project files play, by full path: sources, never renders. */
function sources(dir: string): Set<string>[] {
  const out: Set<string>[] = [];
  try {
    for (const { file } of videos(dir)) {
      const p = readProject(file);
      if (!p) continue;
      let set = plays.get(p);
      if (!set) {
        set = new Set();
        for (const x of [...p.clips, ...p.inserts, ...p.audio]) {
          if (x.path) set.add(resolve(dirname(file), x.path));
        }
        plays.set(p, set);
      }
      out.push(set);
    }
  } catch {
    // A project file that can't be read names no sources.
  }
  return out;
}
const played = (dir: string, path: string) => sources(dir).some((s) => s.has(path));

/**
 * The finished renders under `dir`, newest first; `name` is from `dir`, with `/` between folders.
 * `unread` hears when a folder or a file couldn't be read, so there may be more.
 */
export function renders(dir: string, unread?: () => void): Found[] {
  const out: Found[] = [];
  const plain = sources(dir);
  const walk = (rel: string) => {
    for (const e of readdirSync(join(dir, rel), { withFileTypes: true })) {
      const name = rel ? `${rel}/${e.name}` : e.name;
      const type = TYPES[extname(e.name).toLowerCase()];
      // A link is the library's (a source beside a project file), never something rendered here.
      if (e.isDirectory() && !SKIP.has(e.name)) walk(name);
      // On Windows such a source can be a hard link, which looks like any file: go by what the project plays.
      else if (
        e.isFile() &&
        type &&
        !MATTE.test(e.name) &&
        !plain.some((p) => p.has(join(dir, name)))
      ) {
        const s = statSync(join(dir, name));
        if (type === "video/webm" ? s.size > 0 : finished(join(dir, name), s.size)) {
          out.push({ name, at: s.mtimeMs, bytes: s.size, path: join(dir, name) });
        }
      }
    }
  };
  try {
    walk("");
  } catch {
    // A thread whose folder is gone, or a folder that can't be read, shows what was found so far.
    unread?.();
  }
  out.sort((a, b) => b.at - a.at);
  seen.delete(dir);
  seen.set(dir, new Map(out.map((o) => [o.name, o])));
  if (seen.size > KEPT) seen.delete(seen.keys().next().value as string);
  return out;
}

/** What the last `renders` of each folder found, by name, so serving one needn't walk again. */
const seen = new Map<string, Map<string, Found>>();
const KEPT = 256;

/**
 * The finished render `name` under `dir`, as `renders` would find it. One
 * the last walk found is served without walking again while it's still that
 * file: no link anywhere on its path, the same size and time, and not a file
 * a project now plays. Anything else walks.
 */
export function render(dir: string, name: string): Found | undefined {
  const o = seen.get(dir)?.get(name);
  if (o) {
    try {
      const s = lstatSync(o.path);
      if (
        s.isFile() &&
        s.size === o.bytes &&
        s.mtimeMs === o.at &&
        realpathSync.native(o.path) === join(realpathSync.native(dir), name) &&
        !played(dir, o.path)
      ) {
        return o;
      }
    } catch {
      // Gone, or a folder on its way can't be read: the walk says what's there.
    }
  }
  return renders(dir).find((r) => r.name === name);
}

/** `look` names a look board `<look>-board-N.mp4`, its stills beside it; render names a full render `<project>-render-N.mp4`. */
const BOARD = /-board-\d+(\.mp4|-sheet\.jpg)$/i;
const FINAL = /-render-\d+\.[^./]+$/i;

/**
 * What a render is, by the name the tool that made it gave it (#420): a
 * draft, a look board, or a full render. Anything else (a motion clip, a
 * render the agent named) is none of them.
 */
export const kindOf = (name: string): { draft: boolean; board?: true; final?: true } => ({
  draft: DRAFT.test(name),
  ...(BOARD.test(name) && { board: true as const }),
  ...(FINAL.test(name) && { final: true as const }),
});

/** Every video's drafts in `found` (newest first) but its newest (#426). A draft is of the project file its name starts with. */
export function older(found: Found[]): Found[] {
  const seen = new Set<string>();
  return found.filter((o) => {
    if (!DRAFT.test(o.name)) return false;
    const of = o.name.replace(DRAFT, "");
    if (seen.has(of)) return true;
    seen.add(of);
    return false;
  });
}

/**
 * Removes drafts from the thread's folder `dir`, with their captions. Only
 * drafts: a full render is the user's, and stays. `found` is from `renders`,
 * so a draft still being written, or one a project plays, is never in it.
 */
export function remove(dir: string, found: Found[]): void {
  for (const { name } of found) {
    if (!DRAFT.test(name)) continue;
    const path = join(dir, name);
    rmSync(path, { force: true });
    rmSync(path.replace(/\.[^./]+$/, ".srt"), { force: true });
  }
}

/** What a render is called once it's out of the thread (#427): its video's name, or its own. */
export const titleOf = (name: string) =>
  name.match(/^videos\/([^/]+)\//)?.[1] ?? basename(name, extname(name));

/** The name a render at `name` is saved as when `url` asks to save it (`?download`), not play it. */
export const saving = (url: URL, name: string) =>
  url.searchParams.has("download") ? `${titleOf(name)}${extname(name)}` : undefined;

/** The first and last 64 KB of a file: where an MP4 has its header and its `moov` box. */
function ends(path: string, size: number): Buffer {
  const n = Math.min(size, 65536);
  const out = Buffer.alloc(n * 2);
  const fd = openSync(path, "r");
  try {
    readSync(fd, out, 0, n, 0);
    readSync(fd, out, n, n, size - n);
  } finally {
    closeSync(fd);
  }
  return out;
}

/**
 * Whether two renders are one file: a copy keeps its size and when it was
 * made, and two renders that agree on both are told apart by their ends. A
 * file that can't be read is not the same.
 * ponytail: the middle isn't read, so two renders that differ only there look the same.
 */
export function same(a: Found, b: Found): boolean {
  if (a.bytes !== b.bytes || Math.floor(a.at / 1000) !== Math.floor(b.at / 1000)) return false;
  try {
    return ends(a.path, a.bytes).equals(ends(b.path, b.bytes));
  } catch {
    return false;
  }
}

/**
 * Copies the full renders in a thread's folder `dir` to its project's
 * `renders/` folder (#427), where a person looks for them, under their
 * video's name. One copied before isn't copied again: one still there is
 * told by its file, and one the user took away since by `had` (#960).
 * Nothing is copied into
 * a project folder that's gone (#415), and a copy that fails is only logged.
 * The copy doesn't hold the server, and one copy out runs at a time, so two
 * never copy the same render (#458).
 * Whether a copy was made, for the library to be told.
 */
export function copyOut(dir: string, project: string | undefined, had?: Copied): Promise<boolean> {
  const done = copying.then(() => copyEach(dir, project, had));
  copying = done.catch(() => {});
  return done;
}
// ponytail: one at a time across every project. A queue per project if a wait is felt.
let copying: Promise<unknown> = Promise.resolve();
/** Resolves once every copy out asked for so far has ended. */
export const copiesDone = () => copying;

const code = (error: unknown) => (error as NodeJS.ErrnoException).code ?? "";

/**
 * Puts the render `from` at `to`, a name nothing holds, taking no more disk
 * than it must (#583): a clone where the disk makes one, else a second name
 * for the same file, else a copy. `EEXIST` if `to` is taken. A second name is
 * never chmodded or touched, which would change the thread's file too; its
 * time is already the render's.
 *
 * So on a disk that can't clone, the project's finished video and the thread's
 * render are one file under two names: deleting the thread frees no space, and
 * writing over the render changes the project's copy.
 */
async function store(from: string, to: string, at: Date): Promise<void> {
  try {
    return await copyNew(from, to, { at, cloneOnly: true });
  } catch (error) {
    // ponytail: any other failure to clone goes on to link, which fails the same way if it's the disk.
    if (code(error) === "EEXIST") throw error;
  }
  try {
    return await link(from, to); // exclusive, like `copyNew`
  } catch (error) {
    if (!NO_HARD_LINKS.includes(code(error))) throw error;
  }
  await copyNew(from, to, { at });
}

async function copyEach(dir: string, project: string | undefined, had?: Copied): Promise<boolean> {
  if (!project || !existsSync(project)) return false;
  const to = join(project, "renders");
  let copied = false;
  try {
    const have = existsSync(to) ? renders(to) : [];
    for (const o of renders(dir)) {
      if (!kindOf(o.name).final || had?.has(dir, o)) continue;
      if (have.some((h) => same(h, o))) {
        had?.add(dir, o);
        continue;
      }
      // The project may have been deleted during the last copy: never make its folder again (#415).
      if (!existsSync(project)) break;
      mkdirSync(to, { recursive: true });
      const ext = extname(o.name);
      for (let n = 1; ; n++) {
        const copy = join(to, `${titleOf(o.name)}${n > 1 ? ` ${n}` : ""}${ext}`);
        try {
          await store(join(dir, o.name), copy, new Date(o.at));
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === "EEXIST") continue;
          throw error;
        }
        copied = true;
        had?.add(dir, o); // only now: a copy that failed is tried again
        break;
      }
    }
  } catch (error) {
    console.error(`mockingbird: a finished video wasn't copied to the project: ${error}`);
  }
  return copied;
}

/** `copyOut` for a project by its id, and the library is told once a copy is made. */
export function publish(
  dir: string,
  project: string,
  folderOf: (project: string) => string | undefined,
  tell: (m: ServerMessage) => void,
  ws?: Workspace,
): void {
  void copyOut(dir, folderOf(project), ws && copiedIn(ws, project)).then((copied) => {
    if (copied) tell({ type: "library", project });
  });
}

/**
 * The body of a GET: a file, sent whole or the part a `Range` asks for.
 * `saveAs`: sent to be saved under that name, not played (#427).
 */
export function send(path: string, type: string, req: Request, saveAs?: string): Response {
  const file = Bun.file(path);
  const size = file.size;
  const headers: Record<string, string> = { "content-type": type, "accept-ranges": "bytes" };
  if (saveAs) {
    const ascii = saveAs.replace(/[^\w .-]/g, "_");
    headers["content-disposition"] =
      `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(saveAs)}`;
  }
  // One range is all a <video> asks for; anything else gets the whole file, as HTTP allows.
  const m = req.headers.get("range")?.match(/^bytes=(\d*)-(\d*)$/);
  if (!m || (m[1] === "" && m[2] === "")) return new Response(file, { headers });
  const start = m[1] === "" ? Math.max(0, size - Number(m[2])) : Number(m[1]);
  const end = m[1] !== "" && m[2] !== "" ? Math.min(Number(m[2]), size - 1) : size - 1;
  if (start > end) {
    return new Response(null, { status: 416, headers: { "content-range": `bytes */${size}` } });
  }
  return new Response(file.slice(start, end + 1), {
    status: 206,
    headers: { ...headers, "content-range": `bytes ${start}-${end}/${size}` },
  });
}
