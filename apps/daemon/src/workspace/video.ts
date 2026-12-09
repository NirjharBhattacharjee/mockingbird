import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { WorkspaceThread } from "@mockingbird/store";
import { CAPTIONS_Y, lengthOf, type Project, starts } from "@mockingbird/timeline";
import { type Change, read } from "@mockingbird/timeline/changes";
import {
  changes,
  goBack,
  type Keeping,
  keep,
  keeping,
  unsaved,
  versions,
} from "@mockingbird/versions";
import type {
  Changed,
  GoBack,
  Output,
  ThreadVideo,
  Timeline,
  VersionInfo,
  Video,
} from "@mockingbird/wire";
import type { Drafts } from "./draft.ts";
import { damagedVideos, FOLDER_GONE, videos } from "./projects.ts";
import { kindOf, older, remove, renders, saving, send, TYPES } from "./renders.ts";
import { type Context, Refuse, type Runs } from "./runs.ts";
import { still } from "./stills.ts";

/**
 * The video beside a thread's conversation (#382): its renders, its
 * versions with what each changed, its timelines, and keeping or going back.
 */

/** How many versions the page is shown. */
const SHOWN = 30;

/** `file` from the thread's folder, refused when it could name anything outside it. */
function within(dir: string, file: string | null): string {
  if (!file || isAbsolute(file) || file.split(/[\\/]/).includes("..")) {
    throw new Refuse(400, "That file isn't part of this thread's video.");
  }
  return join(dir, file);
}

/** Changes per version: a version never changes, so neither does what it changed. */
const said = new Map<string, Change[]>();

/** The thread's videos; none when its folder is gone. */
function videosOf(t: WorkspaceThread): Video[] {
  try {
    return videos(t.dir);
  } catch {
    return [];
  }
}

/** A project file's text, or "" when it can't be read. */
function textOf(file: string): string {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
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

  /** Changes with the stills of each before and after that the thread's folder has. */
  const pictured = (t: WorkspaceThread, c: Change[]): Changed[] =>
    c.map((x) => {
      // The same frame of the same file twice is a change drawn over the footage (a title,
      // an overlay), which a frame of the source can't show (#425): words alone, no pictures.
      const same = x.before?.path === x.after?.path && x.before?.t === x.after?.t;
      return {
        // A shot's path is from the thread's top folder; one without a file here gets no address.
        before: !same && x.before ? stillOf(t, t.dir, x.before.path, x.before.t) : undefined,
        after: !same && x.after ? stillOf(t, t.dir, x.after.path, x.after.t) : undefined,
        text: x.text,
      };
    });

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
        changes: pictured(t, c),
      };
    });
    const listed = videosOf(t);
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
    // A project file changed after a render means the render is of an earlier edit (#403).
    const edited = new Map(
      listed.map((v) => [v.name, statSync(v.file, { throwIfNoEntry: false })?.mtimeMs ?? 0]),
    );
    const found = renders(t.dir);
    const old = new Set(older(found));
    // The agent's drafts are cleared too, once nothing is rendering here (#426).
    if (!turns.running(t.id) && !drafts.rendering(t.id)) remove(t.dir, [...old]);
    const outputs: Output[] = found
      .filter((o) => !old.has(o))
      .map((o) => {
        const kind = kindOf(o.name);
        // A look board is of no video's timeline: nothing on it can be picked (#420).
        const video = kind.board ? undefined : of(o.name);
        return {
          // From the thread's folder, so two videos' renders of one file name stay apart.
          name: o.name,
          url: `/api/threads/${enc(t.id)}/output?name=${enc(o.name)}`,
          at: o.at,
          bytes: o.bytes,
          ...kind,
          ...(video && { video }),
          ...(video && o.at < (edited.get(video) ?? 0) && { stale: true }),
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
    let damaged: string[] = [];
    try {
      damaged = damagedVideos(t.dir);
    } catch {
      // A thread whose folder is gone has no videos to be damaged.
    }
    const dirty = unsaved(t.dir);
    let k: Keeping = { canKeep: false, current: false };
    try {
      k = keeping(t.dir, dirty);
    } catch {
      // Without a project to compare with there's nothing to keep.
    }
    let replaces: ThreadVideo["replaces"];
    const mine = list[0]?.id;
    if (k.replaces && mine) {
      const key = `${k.replaces.id}..${mine}`;
      // Unsaved work is saved by keeping first, so the last version isn't what's kept: no changes said.
      let c = dirty ? [] : said.get(key);
      if (!c) {
        try {
          c = changes(t.dir, k.replaces.id, mine);
        } catch {
          c = []; // the words can't be read: the version is still named
        }
        said.set(key, c);
      }
      replaces = { title: k.replaces.title, at: k.replaces.time * 1000, changes: pictured(t, c) };
    }
    const rendering = drafts.rendering(t.id);
    // While a turn runs, the agent's changes are on their way to a version.
    const behind = !turns.running(t.id) && dirty;
    return {
      outputs,
      versions: shown,
      timelines,
      canKeep: k.canKeep,
      ...(k.current && { current: true as const }),
      ...(replaces && { replaces }),
      ...(rendering && { rendering }),
      ...(damaged.length > 0 && { damaged }),
      ...(behind && { unsaved: true as const }),
    };
  }

  const idle = (t: WorkspaceThread, what: string) => {
    if (turns.running(t.id)) throw new Refuse(409, `Wait for the agent to finish before ${what}.`);
  };

  /** Refuses in words when the thread's folder or its project's is gone (#415), before git says it with a path. */
  const there = (t: WorkspaceThread, what: string) => {
    const project = ctx.ws.project(t.projectId);
    if (project && !existsSync(project.dir)) throw new Refuse(409, FOLDER_GONE);
    if (!existsSync(t.dir)) {
      throw new Refuse(409, `This thread's files can't be found, so ${what}.`);
    }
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
        const type = TYPES[extname(path).toLowerCase()] ?? "video/mp4";
        return send(path, type, req, saving(url, name as string));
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
      there(t, "it can't go back");
      const version = (body as Partial<GoBack> | null)?.version;
      if (typeof version !== "string" || !versions(t.dir).some((v) => v.id === version)) {
        throw new Refuse(400, "That version isn't one of this thread's. Reload the page.");
      }
      const was = new Map(videosOf(t).map((v) => [v.file, textOf(v.file)]));
      goBack(t.dir, version);
      ctx.changed();
      // The picture follows, as after a change by hand (#403): a preview of the video it
      // restored. One with no clips has nothing to preview, and the page says so.
      const restored = videosOf(t).find((v) => {
        const now = textOf(v.file);
        return now !== was.get(v.file) && !!read(now)?.clips.length;
      });
      if (restored) drafts.start(t.id, t.dir, restored);
      return {};
    },

    keep(t: WorkspaceThread): object {
      idle(t, "keeping this edit");
      there(t, "there's nothing to keep");
      // Refused in words before the package's own guard, which would be logged as a crash.
      const k = keeping(t.dir);
      if (k.current) throw new Refuse(409, "This thread's edit is the video's current one.");
      if (!k.canKeep) throw new Refuse(409, "This thread has no edit of its own to keep.");
      keep(t.dir, t.title);
      ctx.changed();
      return {};
    },
  };
}
