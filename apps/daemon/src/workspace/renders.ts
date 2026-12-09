import {
  closeSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  rmSync,
  statSync,
} from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { read } from "@mockingbird/timeline/changes";
import { DRAFT } from "../runtime.ts";
import { videos } from "./projects.ts";

/** The renders in a thread's folder (#382): which files they are, and sending one to the page. */

/** Library links and tooling: never where the thread's renders are. */
const SKIP = new Set(["footage", "assets", ".git", "node_modules"]);
export const TYPES: Record<string, string> = {
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
};
type Found = { name: string; at: number; bytes: number };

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

/** The files the thread's project files play, by full path: sources, never renders. */
function sources(dir: string): Set<string> {
  const out = new Set<string>();
  try {
    for (const { file } of videos(dir)) {
      const p = read(readFileSync(file, "utf8"));
      for (const x of p ? [...p.clips, ...p.inserts, ...p.audio] : []) {
        if (x.path) out.add(resolve(dirname(file), x.path));
      }
    }
  } catch {
    // A project file that can't be read names no sources.
  }
  return out;
}

/** The finished renders under `dir`, newest first; `name` is from `dir`, with `/` between folders. */
export function renders(dir: string): Found[] {
  const out: Found[] = [];
  const played = sources(dir);
  const walk = (rel: string) => {
    for (const e of readdirSync(join(dir, rel), { withFileTypes: true })) {
      const name = rel ? `${rel}/${e.name}` : e.name;
      const type = TYPES[extname(e.name).toLowerCase()];
      // A link is the library's (a source beside a project file), never something rendered here.
      if (e.isDirectory() && !SKIP.has(e.name)) walk(name);
      // On Windows such a source can be a hard link, which looks like any file: go by what the project plays.
      else if (e.isFile() && type && !played.has(join(dir, name))) {
        const s = statSync(join(dir, name));
        if (type === "video/webm" ? s.size > 0 : finished(join(dir, name), s.size)) {
          out.push({ name, at: s.mtimeMs, bytes: s.size });
        }
      }
    }
  };
  try {
    walk("");
  } catch {
    // A thread whose folder is gone, or a folder that can't be read, shows what was found so far.
  }
  return out.sort((a, b) => b.at - a.at);
}

/** `look` names a look board `<look>-board-N.mp4`; render names a full render `<project>-render-N.mp4`. */
const BOARD = /-board-\d+\.mp4$/i;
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

/** The body of a GET: a file, sent whole or the part a `Range` asks for. */
export function send(path: string, type: string, req: Request): Response {
  const file = Bun.file(path);
  const size = file.size;
  const headers = { "content-type": type, "accept-ranges": "bytes" };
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
