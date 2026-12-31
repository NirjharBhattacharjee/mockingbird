import { existsSync, utimesSync } from "node:fs";
import { dirname, extname, relative, sep } from "node:path";
import type { WorkspaceThread } from "@mockingbird/store";
import type { Change } from "@mockingbird/timeline/changes";
import {
  askOnce,
  changesMany,
  goBack,
  keep,
  keepChanges,
  keeping,
  readyToKeep,
  type Takable,
  walk,
} from "@mockingbird/versions";
import {
  type GoBack,
  GRADE_LOOKS,
  type Keep,
  kindOf as libraryKind,
  type Output,
  type ThreadVideo,
  type VersionInfo,
  type Video,
} from "@mockingbird/wire";
import { probe } from "../inspect/probe.ts";
import { colour } from "./colour.ts";
import type { Drafts } from "./draft.ts";
import { away, footage, within } from "./footage.ts";
import { withGrade } from "./grade.ts";
import { histories, reading } from "./history.ts";
import { pictured } from "./pictured.ts";
import { changedAt, played } from "./played.ts";
import { tagsOf } from "./probe.ts";
import { damagedVideos, FOLDER_GONE, fromNewer, readProject, videos } from "./projects.ts";
import { NO_FFMPEG } from "./refuse.ts";
import { kindOf, older, remove, render, renders, saving, send, TYPES } from "./renders.ts";
import { type Context, Refuse, type Runs } from "./runs.ts";
import { still, stillFrom } from "./stills.ts";
import { fontsOf, timeline, withRate } from "./timeline-view.ts";
import { canSound, waveFile } from "./waves.ts";

/**
 * The video beside a thread's conversation (#382): its renders, its
 * versions with what each changed, its timelines, and keeping or going back.
 */

/** Nothing is wrong with the file when one of these isn't installed (#950). */
const has = (...tools: string[]) =>
  tools.every((tool) => Bun.which(tool, { PATH: process.env.PATH }));

/** How many versions the page is shown, and how many more each "Show older" adds (#568). */
const SHOWN = 30;

/** The route's `shown`: how many versions the page asked for, from SHOWN to some thousands. */
const shownOf = (url: URL) =>
  Math.min(Math.max(Math.floor(Number(url.searchParams.get("shown"))) || SHOWN, SHOWN), 5000);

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

/** The videos of `all`, in the folder `dir`, that are in `folder`: each one's file from there, and name. */
const namesIn = (dir: string, all: Video[], folder: string): [string, string][] =>
  all.flatMap((v) => {
    const file = relative(dir, v.file).split(sep).join("/");
    const top = /^videos\/[^/]+(?=\/)/.exec(file)?.[0] ?? "";
    return top === folder ? [[file, v.name]] : [];
  });

/** A video by its name; "" for files outside any. */
const named = (folder: string) => folder.slice("videos/".length);

export function video(ctx: Context & { home: string }, turns: Runs, drafts: Drafts) {
  const tab = colour(ctx, turns);
  const history = histories(SHOWN + 1);

  async function threadVideo(t: WorkspaceThread, shownMost = SHOWN): Promise<ThreadVideo> {
    const enc = encodeURIComponent;
    const project = ctx.ws.project(t.projectId)?.dir;
    // Everything git is asked, in one go, each run with a time limit (#1092). What it said is kept once
    // it's all in: given up on halfway, a version's changes would be kept as none.
    const { past, words } = reading(t.dir, () => {
      const past = history(t.id, t.dir, project, shownMost + 1);
      const { list, dirty, keeping: k } = past;
      // Each version is from the one before it; those not said yet are read together (#584).
      const pairs = list
        .slice(0, shownMost)
        .map((v, i): [string, string] => [list[i + 1]?.id ?? "root", v.id]);
      const unread = pairs.filter(([, id]) => !said.has(id));
      // A version whose changes can't be read still lists, with none, and is asked of again the
      // next time: git may have been stopped by the system, and remembered they'd stay none (#1355).
      const words = new Map<string, Change[]>();
      for (const [i, changes] of changesMany(t.dir, unread).entries()) {
        if (changes) words.set(unread[i]?.[1] ?? "", changes);
      }
      const last = list[0]?.id;
      for (const from of [k.replaces?.id, k.canKeep ? (past.top ?? "root") : undefined]) {
        const key = `${t.id} ${from}..${last}`;
        if (!from || !last || dirty || said.has(key) || words.has(key)) continue;
        try {
          words.set(key, keepChanges(t.dir, from, last));
        } catch {
          // the words can't be read: the version is still named
        }
      }
      return { past, words };
    });
    for (const [key, changes] of words) said.set(key, changes);
    const { list, dirty, keeping: k, inVideo: here, count } = past;
    const listed = videosOf(t);
    let damaged: string[] = [];
    try {
      damaged = damagedVideos(t.dir);
    } catch {
      // A thread whose folder is gone has no videos to be damaged.
    }
    const several = listed.length + damaged.length > 1;
    const shown: VersionInfo[] = list.slice(0, shownMost).map((v, i) => ({
      id: v.id,
      at: v.time * 1000,
      title: v.title,
      changes: pictured(t, said.get(v.id) ?? [], several, [list[i + 1] ?? { id: "root" }, v]),
    }));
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
    // A project file, or a file it plays, changed after a render means the render is of an earlier edit (#403, #1113).
    const edited = new Map(listed.map((v) => [v.name, changedAt(played(t.dir, v.file))]));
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
          // `v`: draft names are used again, and a browser replays what it loaded for an address (#859).
          url: `/api/threads/${enc(t.id)}/output?name=${enc(o.name)}&v=${o.at}`,
          at: o.at,
          bytes: o.bytes,
          ...kind,
          ...(video && { video }),
          ...(video && o.at < (edited.get(video) ?? 0) && { stale: true }),
        };
      });
    const timelines = await Promise.all(
      listed.flatMap(({ name, file }) => {
        try {
          const p = readProject(file);
          return p ? [withRate(timeline(t, name, file, p), file, p)] : [];
        } catch {
          return []; // a project file that can't be read is left out
        }
      }),
    );
    const last = list[0];
    // What keeping changes in the video, from its version now (#421, #666), and only in the
    // videos this thread changed: keeping leaves the others as they are (#987). Unsaved work is
    // saved by keeping first, so the last version isn't what's kept: no changes said.
    const again = (k.again ?? []).map((name) => ({
      text: `"${name}" made again${k.over?.includes(name) ? ", in place of the one the project has now" : ""}`,
      kind: "changed" as const,
    }));
    const from = (v: { id: string; time?: number }) => {
      if (!last) return [];
      const c = dirty ? [] : (said.get(`${t.id} ${v.id}..${last.id}`) ?? []);
      return [...pictured(t, c, several, [v, last]), ...(dirty ? [] : again)];
    };
    const r = k.replaces;
    const replaces = r && { title: r.title, at: r.time * 1000, changes: from(r) };
    const against = k.canKeep ? from({ id: past.top ?? "root", time: past.topTime }) : undefined;
    const rendering = drafts.rendering(t.id);
    // While a turn runs, the agent's changes are on their way to a version.
    const running = turns.running(t.id);
    const behind = !running && dirty;
    return {
      outputs,
      versions: shown,
      timelines,
      fonts: fontsOf(t),
      looks: [...GRADE_LOOKS],
      canKeep: k.canKeep,
      ...taken(t, project, past.takes),
      ...(k.refused && { refused: k.refused }),
      ...(k.left && { left: k.left.map(named) }),
      ...(k.gone && { gone: k.gone.map(named) }),
      ...(k.current && { current: true as const }),
      ...(here && { inVideo: here }),
      ...(count !== undefined && count > shown.length && { count }),
      ...(replaces && { replaces }),
      ...(against && { against }),
      ...(rendering && { rendering }),
      ...(damaged.length > 0 && { damaged, newer: damaged.filter((d) => fromNewer(t.dir, d)) }),
      ...(behind && { unsaved: true as const }),
      ...(running && dirty && { pending: true as const }),
      // Not "no versions yet": the thread isn't new, its files are gone (#568).
      ...(!existsSync(t.dir) && { missing: true as const }),
      ...(away(ctx.ws, t) && { away: true as const }),
    };
  }

  /** `ThreadVideo.takes`: each of `rows` by the names of its videos, when there's a choice (#1186). */
  function taken(t: WorkspaceThread, project: string | undefined, rows: Takable[] = []) {
    let theirs: Video[] = [];
    try {
      theirs = project ? videos(project) : [];
    } catch {
      return {}; // its folder can't be read
    }
    const mine = videosOf(t);
    const takes = rows.flatMap(({ folder, changed, out }) => {
      const here = [...namesIn(t.dir, mine, folder), ...namesIn(project ?? "", theirs, folder)];
      // What's outside `videos/` goes together, so only those of it that changed are named.
      const all = new Map(here.filter(([file]) => folder || changed.includes(file)));
      if (!all.size) return [];
      const fresh = !namesIn(project ?? "", theirs, folder).some(([file]) => all.has(file));
      const flags = { ...(fresh && { fresh: true as const }), ...(out && { out: true as const }) };
      return [{ id: folder, names: [...all.values()], ...flags }];
    });
    return takes.length > 1 || takes.some((v) => v.out) ? { takes } : {};
  }

  const idle = (t: WorkspaceThread, what: string) => {
    if (turns.running(t.id)) throw new Refuse(409, `Wait for the agent to finish before ${what}.`);
  };

  /** Refuses in words when the thread's folder or its project's is gone (#415), before git says it with a path. */
  const there = (t: WorkspaceThread, what: string) => {
    if (away(ctx.ws, t)) throw new Refuse(409, FOLDER_GONE);
    if (!existsSync(t.dir)) {
      throw new Refuse(409, `This thread's files can't be found, so ${what}.`);
    }
  };

  return {
    async get(t: WorkspaceThread, what: string, req: Request, url: URL): Promise<Response> {
      if (what === "video") return Response.json(await threadVideo(t, shownOf(url)));
      if (what === "colour") return await tab.get(t, url);
      if (what === "output") {
        const name = url.searchParams.get("name");
        const path = within(t.dir, name);
        if (!render(t.dir, name as string)) {
          throw new Refuse(404, "That video isn't in this thread any more.");
        }
        const type = TYPES[extname(path).toLowerCase()] ?? "video/mp4";
        return send(path, type, req, saving(url, name as string));
      }
      const real = footage(ctx.ws, t, url);
      // The clip's own file, for the colour tab's live view (docs/COLOUR.md §11). The whole
      // file goes out, so only a video: a project file can name any path.
      if (what === "source") {
        if (libraryKind(real) !== "footage") throw new Refuse(400, "That file isn't a video.");
        return send(real, TYPES[extname(real).toLowerCase()] ?? "video/mp4", req);
      }
      // Its range and matrix tags, which the live view needs to read it as the engine does (#639).
      if (what === "tags") {
        if (libraryKind(real) !== "footage") throw new Refuse(400, "That file isn't a video.");
        const tags = await tagsOf(real).catch(() => {
          throw new Refuse(400, "That video's colour tags can't be read.");
        });
        // Read already by the render the page is showing, and kept (inspect/probe.ts).
        const frames = await probe(real).then(
          ({ zero, grid }) => ({ zero, grid }),
          () => undefined,
        );
        return Response.json({ ...tags, frames });
      }
      if (what === "wave") {
        if (!canSound(real)) throw new Refuse(400, "That file isn't a video or a sound.");
        const wave = await stillFrom(
          () => footage(ctx.ws, t, url),
          async (from) => waveFile(ctx.home, from),
        );
        if (!wave) {
          if (!has("ffmpeg", "ffprobe")) throw new Refuse(501, NO_FFMPEG);
          throw new Refuse(404, "That file's sound can't be read.");
        }
        return new Response(Bun.file(wave), {
          headers: { "content-type": "application/octet-stream" },
        });
      }
      // A graded still (docs/COLOUR.md): the frame through the grade's own render filter.
      const at = Number(url.searchParams.get("t") ?? 0);
      const w = Math.round(Number(url.searchParams.get("w") ?? 480));
      if (!Number.isFinite(at) || at < 0 || !(w >= 64 && w <= 1280)) {
        throw new Refuse(400, "A still needs a time from 0 and a width from 64 to 1280.");
      }
      const jpg = await stillFrom(
        () => footage(ctx.ws, t, url),
        (from) => withGrade(url, (grade, key) => still(ctx.home, from, at, w, grade, key)),
      );
      if (!jpg) {
        if (!has("ffmpeg")) throw new Refuse(501, NO_FFMPEG);
        throw new Refuse(404, "There's no picture of that moment.");
      }
      return new Response(Bun.file(jpg), { headers: { "content-type": "image/jpeg" } });
    },

    /** The colour tab's two POSTs: a reference moved in from an upload, and the match. */
    async colour(t: WorkspaceThread, what: string, body: unknown): Promise<Response> {
      if (what === "reference") return Response.json(await tab.drop(t, body));
      return tab.match(t, body);
    },

    back(t: WorkspaceThread, body: unknown): object {
      idle(t, "going back");
      there(t, "it can't go back");
      const version = (body as Partial<GoBack> | null)?.version;
      if (typeof version !== "string" || !walk(t.dir).some((v) => v.id === version)) {
        throw new Refuse(400, "That version isn't one of this thread's. Reload the page.");
      }
      const files = (v: Video) => JSON.stringify([...played(t.dir, v.file)]);
      const was = new Map(videosOf(t).map((v) => [v.file, files(v)]));
      try {
        goBack(t.dir, version);
      } finally {
        ctx.changed(); // refused too, what was unsaved is in a version now
      }
      // The picture follows, as after a change by hand (#403): a preview of the video it
      // restored. One with no clips has nothing to preview, and the page says so.
      const restored = videosOf(t).filter((v) => files(v) !== was.get(v.file));
      // Its renders are out of date, which a file gone or brought back as old as it was doesn't say.
      for (const { file } of restored) utimesSync(file, new Date(), new Date());
      const shown = restored.find((v) => readProject(v.file)?.clips.length);
      if (shown) drafts.start(t.id, t.dir, shown);
      return {};
    },

    /** `check` refuses a thread that something else took meanwhile: a big clip is read and copied first (#1077). */
    async keep(t: WorkspaceThread, body: unknown, check: () => void): Promise<object> {
      const free = () => {
        check();
        idle(t, "keeping this edit");
        there(t, "there's nothing to keep");
      };
      free();
      const leave = new Set((body as Partial<Keep> | null)?.leave ?? []);
      const done = await readyToKeep(t.dir, leave);
      try {
        free();
        // Refused in words before the package's own guard, which would be logged as a crash.
        askOnce(() => {
          const k = keeping(t.dir).keeping;
          if (k.refused) throw new Refuse(409, k.refused);
          if (k.current) throw new Refuse(409, "This thread's edit is the video's current one.");
          if (!k.canKeep) throw new Refuse(409, "This thread has no edit of its own to keep.");
          keep(t.dir, t.title, leave);
        });
      } finally {
        done();
      }
      ctx.changed();
      return {};
    },
  };
}
