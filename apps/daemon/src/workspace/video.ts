import {
  closeSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  realpathSync,
  statSync,
} from "node:fs";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { WorkspaceThread } from "@mockingbird/store";
import { CAPTIONS_Y, lengthOf, type Project, starts } from "@mockingbird/timeline";
import { type Change, read } from "@mockingbird/timeline/changes";
import { changes, differs, goBack, keep, versions } from "@mockingbird/versions";
import type { GoBack, Output, ThreadVideo, Timeline, VersionInfo } from "@mockingbird/wire";
import type { Drafts } from "./draft.ts";
import { videos } from "./projects.ts";
import { type Context, Refuse, type Runs } from "./runs.ts";
import { still } from "./stills.ts";

/**
 * The video beside a thread's conversation (#382): its renders, its
 * versions with what each changed, its timelines, and keeping or going back.
 */

/** Library links and tooling: never where the thread's renders are. */
const SKIP = new Set(["footage", "assets", ".git", "node_modules"]);
const TYPES: Record<string, string> = {
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
};
/** render names a draft `<project>-draft-N.mp4` and a full render `<project>-render-N.mp4`. */
export const DRAFT = /-draft-\d+\.[^./]+$/i;
/** How many versions the page is shown. */
const SHOWN = 30;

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

/** `file` from the thread's folder, refused when it could name anything outside it. */
function within(dir: string, file: string | null): string {
  if (!file || isAbsolute(file) || file.split(/[\\/]/).includes("..")) {
    throw new Refuse(400, "That file isn't part of this thread's video.");
  }
  return join(dir, file);
}

/** Changes per version: a version never changes, so neither does what it changed. */
const said = new Map<string, Change[]>();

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

const cut = (text: string, max = 40) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const secs = (n: number) => String(Number(n.toFixed(3)));

export function video(ctx: Context & { home: string }, turns: Runs, drafts: Drafts) {
  /** A still's address for `path` (from `base`) at `t`, when its file is in the thread's folder. */
  const stillOf = (t: WorkspaceThread, base: string, path: string, at: number) => {
    const full = resolve(base, path);
    const rel = relative(t.dir, full);
    if (rel.startsWith("..") || isAbsolute(rel)) return;
    if (!statSync(full, { throwIfNoEntry: false })?.isFile()) return;
    const file = encodeURIComponent(rel.split(sep).join("/"));
    return `/api/threads/${encodeURIComponent(t.id)}/still?file=${file}&t=${secs(at)}`;
  };

  function timeline(t: WorkspaceThread, name: string, file: string, p: Project): Timeline {
    const { at, length } = starts(p);
    const base = dirname(file);
    // Texts, inserts and sounds tied to a clip are timed from that clip's start.
    const origin = (clip?: string) => (clip === undefined ? 0 : (at.get(clip) ?? 0));
    return {
      name,
      length,
      clips: p.clips.map((c) => ({
        id: c.id,
        start: at.get(c.id) ?? 0,
        length: lengthOf(c),
        label: basename(c.path, extname(c.path)),
        still: stillOf(t, base, c.path, c.from),
        from: c.from,
        to: c.to,
        ...(c.speed !== undefined && c.speed !== 1 && { speed: c.speed }),
      })),
      texts: p.texts.map((x) => ({
        id: x.id,
        start: origin(x.clip) + x.from,
        length: x.to - x.from,
        label: cut(x.text),
        from: x.from,
        to: x.to,
        origin: origin(x.clip),
        text: x.text,
        y: x.y ?? CAPTIONS_Y,
      })),
      inserts: p.inserts.map((x) => ({
        id: x.id,
        start: origin(x.clip) + x.from,
        length: x.to - x.from,
        label: basename(x.path),
        from: x.from,
        to: x.to,
        origin: origin(x.clip),
        // A page is drawn by the motion tool, not read by ffmpeg.
        still: /\.html?$/i.test(x.path) ? undefined : stillOf(t, base, x.path, 0),
        // Where it sits in the picture, without the points a box that follows something has.
        ...(x.box && { box: { x: x.box.x, y: x.box.y, w: x.box.w, h: x.box.h } }),
        ...(x.box?.path && { follows: true as const }),
      })),
      sound: p.audio.map((s) => {
        const start = origin(s.clip) + s.at;
        return {
          id: s.id,
          start,
          // ponytail: a sound file's own length isn't read, so it's drawn to the video's end; probe it if the bars mislead.
          length: s.generator?.length ?? Math.max(0, length - start),
          label: s.path ? basename(s.path) : "music",
          from: s.at,
          origin: origin(s.clip),
        };
      }),
      captions: !!p.captions,
      ...(p.captions && { captionsY: p.captions.y ?? CAPTIONS_Y }),
    };
  }

  function threadVideo(t: WorkspaceThread): ThreadVideo {
    const enc = encodeURIComponent;
    const list = versions(t.dir, SHOWN + 1);
    const shown: VersionInfo[] = list.slice(0, SHOWN).map((v, i) => {
      let c = said.get(v.id);
      if (!c) {
        try {
          c = changes(t.dir, list[i + 1]?.id ?? "root", v.id);
        } catch {
          c = []; // a version whose changes can't be read still lists
        }
        said.set(v.id, c);
      }
      return {
        id: v.id,
        at: v.time * 1000,
        title: v.title,
        changes: c.map((x) => ({
          // A shot's path is from the thread's top folder, as `changes` gives it.
          // A shot without a file here gets no address, and JSON leaves it out.
          before: x.before && stillOf(t, t.dir, x.before.path, x.before.t),
          after: x.after && stillOf(t, t.dir, x.after.path, x.after.t),
          text: x.text,
        })),
      };
    });
    let listed: ReturnType<typeof videos> = [];
    try {
      listed = videos(t.dir);
    } catch {
      // A thread whose folder is gone shows no timelines.
    }
    // A render is of the video whose project file's name its own starts with, the longest if
    // several do. One named some other way is of its folder's video, when the folder has one.
    const stems = listed
      .map((v) => ({
        name: v.name,
        stem: relative(t.dir, v.file).split(sep).join("/").slice(0, -".json".length),
      }))
      .sort((a, b) => b.stem.length - a.stem.length);
    const of = (render: string) => {
      const mine = stems.find(
        (s) => render.startsWith(`${s.stem}-`) || render.startsWith(`${s.stem}.`),
      );
      const beside = stems.filter((s) => dirname(s.stem) === dirname(render));
      return mine?.name ?? (beside.length === 1 ? beside[0]?.name : undefined);
    };
    const outputs: Output[] = renders(t.dir).map((o) => {
      const video = of(o.name);
      return {
        // From the thread's folder, so two videos' renders of one file name stay apart.
        name: o.name,
        url: `/api/threads/${enc(t.id)}/output?name=${enc(o.name)}`,
        at: o.at,
        bytes: o.bytes,
        draft: DRAFT.test(o.name),
        ...(video && { video }),
      };
    });
    const timelines = listed.flatMap(({ name, file }) => {
      try {
        const p = read(readFileSync(file, "utf8"));
        return p ? [timeline(t, name, file, p)] : [];
      } catch {
        return []; // a project file that can't be read is left out
      }
    });
    let canKeep = false;
    try {
      canKeep = differs(t.dir);
    } catch {
      // Without a project to compare with there's nothing to keep.
    }
    const rendering = drafts.rendering(t.id);
    return { outputs, versions: shown, timelines, canKeep, ...(rendering && { rendering }) };
  }

  const idle = (t: WorkspaceThread, what: string) => {
    if (turns.running(t.id)) throw new Refuse(409, `Wait for the agent to finish before ${what}.`);
  };

  return {
    async get(t: WorkspaceThread, what: string, req: Request, url: URL): Promise<Response> {
      if (what === "video") return Response.json(threadVideo(t));
      if (what === "output") {
        const name = url.searchParams.get("name");
        const path = within(t.dir, name);
        if (!renders(t.dir).some((o) => o.name === name)) {
          throw new Refuse(404, "That video isn't in this thread any more.");
        }
        return send(path, TYPES[extname(path).toLowerCase()] ?? "video/mp4", req);
      }
      const path = within(t.dir, url.searchParams.get("file"));
      const at = Number(url.searchParams.get("t") ?? 0);
      const w = Math.round(Number(url.searchParams.get("w") ?? 480));
      if (!Number.isFinite(at) || at < 0 || !(w >= 64 && w <= 1280)) {
        throw new Refuse(400, "A still needs a time from 0 and a width from 64 to 1280.");
      }
      let real: string;
      try {
        // `footage/` is a link to the library: the file is wherever it leads, as long as
        // that's still the thread's folder or its project's.
        real = realpathSync.native(path);
        const roots = [t.dir, ctx.ws.project(t.projectId)?.dir ?? t.dir].map((d) =>
          realpathSync.native(d),
        );
        if (!roots.some((r) => real.startsWith(r + sep))) throw new Error();
        if (!statSync(real).isFile()) throw new Error();
      } catch {
        throw new Refuse(400, "That file isn't part of this thread's video.");
      }
      const jpg = await still(ctx.home, real, at, w);
      if (!jpg) throw new Refuse(404, "There's no picture of that moment.");
      return new Response(Bun.file(jpg), { headers: { "content-type": "image/jpeg" } });
    },

    back(t: WorkspaceThread, body: unknown): object {
      idle(t, "going back");
      const version = (body as Partial<GoBack> | null)?.version;
      if (typeof version !== "string" || !versions(t.dir).some((v) => v.id === version)) {
        throw new Refuse(400, "That version isn't one of this thread's. Reload the page.");
      }
      goBack(t.dir, version);
      ctx.changed();
      return {};
    },

    keep(t: WorkspaceThread): object {
      idle(t, "keeping this edit");
      keep(t.dir, t.title);
      ctx.changed();
      return {};
    },
  };
}
