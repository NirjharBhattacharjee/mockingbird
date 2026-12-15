import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, extname, isAbsolute, join, relative, sep } from "node:path";
import type { WorkspaceThread } from "@mockingbird/store";
import { type Change, read } from "@mockingbird/timeline/changes";
import { changes, changesMany, goBack, keep, keeping, versions } from "@mockingbird/versions";
import {
  type Changed,
  type GoBack,
  GRADE_LOOKS,
  type Output,
  type ThreadVideo,
  type VersionInfo,
  type Video,
} from "@mockingbird/wire";
import { colour } from "./colour.ts";
import type { Drafts } from "./draft.ts";
import { stillGrade } from "./grade.ts";
import { histories } from "./history.ts";
import { damagedVideos, FOLDER_GONE, readProject, videos } from "./projects.ts";
import { kindOf, older, remove, render, renders, saving, send, TYPES } from "./renders.ts";
import { type Context, Refuse, type Runs } from "./runs.ts";
import { still } from "./stills.ts";
import { fontsOf, signedStill, stillOf, timeline } from "./timeline-view.ts";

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

export function video(ctx: Context & { home: string }, turns: Runs, drafts: Drafts) {
  const tab = colour(ctx, turns);
  /** Changes with the stills of each before and after that the thread's folder has. */
  const pictured = (t: WorkspaceThread, c: Change[]): Changed[] =>
    c.map((x) => {
      // The same frame twice is a title or overlay (#425), no pictures; a fixed word's is shown.
      const same =
        x.what?.noun !== "word" && x.before?.path === x.after?.path && x.before?.t === x.after?.t;
      return {
        // A shot's path is from the thread's top folder; one without a file here gets no address.
        before: !same && x.before ? stillOf(t, t.dir, x.before.path, x.before.t) : undefined,
        after: !same && x.after ? stillOf(t, t.dir, x.after.path, x.after.t) : undefined,
        text: x.text,
      };
    });

  const history = histories(SHOWN + 1);

  function threadVideo(t: WorkspaceThread): ThreadVideo {
    const enc = encodeURIComponent;
    const past = history(t.id, t.dir, ctx.ws.project(t.projectId)?.dir);
    const { list, dirty, keeping: k, inVideo: here } = past;
    // Each version is from the one before it; those not said yet are read together (#584).
    const pairs = list
      .slice(0, SHOWN)
      .map((v, i): [string, string] => [list[i + 1]?.id ?? "root", v.id]);
    const unread = pairs.filter(([, id]) => !said.has(id));
    // A version whose changes can't be read still lists, with none.
    changesMany(t.dir, unread).forEach((c, i) => {
      said.set(unread[i]?.[1] ?? "", c);
    });
    const shown: VersionInfo[] = list.slice(0, SHOWN).map((v) => ({
      id: v.id,
      at: v.time * 1000,
      title: v.title,
      changes: pictured(t, said.get(v.id) ?? []),
    }));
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
        const p = readProject(file);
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
      fonts: fontsOf(t),
      looks: [...GRADE_LOOKS],
      canKeep: k.canKeep,
      ...(k.current && { current: true as const }),
      ...(here && { inVideo: here }),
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
      // A file outside the thread's folder that one of its project files names (#559): the
      // address is the server's own, signed when the video was listed.
      const file = url.searchParams.get("file");
      const named = !!file && signedStill(t.id, file, url.searchParams.get("k") ?? "");
      const path = named ? file : within(t.dir, file);
      // A graded still (docs/COLOUR.md): the frame through the grade's own render filter.
      const grade = stillGrade(url);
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
        if (!named && !roots.some((r) => real.startsWith(r + sep))) throw new Error();
        if (!statSync(real).isFile()) throw new Error();
      } catch {
        throw new Refuse(400, "That file isn't part of this thread's video.");
      }
      const jpg = await still(ctx.home, real, at, w, grade);
      if (!jpg) throw new Refuse(404, "There's no picture of that moment.");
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
      const k = keeping(t.dir).keeping;
      if (k.current) throw new Refuse(409, "This thread's edit is the video's current one.");
      if (!k.canKeep) throw new Refuse(409, "This thread has no edit of its own to keep.");
      keep(t.dir, t.title);
      ctx.changed();
      return {};
    },
  };
}
