import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import type { ToolServer } from "@mockingbird/agents";
import { parseSrt, toSrt } from "@mockingbird/captions";
import { spawn } from "@mockingbird/motion/children";
import { compile, type Project } from "@mockingbird/timeline";
import { read } from "@mockingbird/timeline/changes";
import { excerpt, wholePaths } from "@mockingbird/timeline/excerpt";
import { git } from "@mockingbird/versions";
import { to709, toJpeg } from "../inspect/matrix.ts";
import { type Grid, probe } from "../inspect/probe.ts";
import { seekable } from "../inspect/stream.ts";
import { trimSoon } from "../install/cache.ts";
import { place } from "../render/place.ts";
import { type AskEngine, TOO_LONG } from "./engine.ts";
import { reading } from "./history.ts";
import { turns } from "./in-turn.ts";
import { LIMIT } from "./stills.ts";

/**
 * A frame of the composed video at a past version (#608), for a change a
 * frame of the source can't show: a text moved, a clip zoomed, an overlay's
 * box. The version's project file is cut down to that moment (`excerpt`)
 * and the thread's engine renders it as a draft, which needs no yes (#964). The
 * frame is kept under the version, the moment and the size and time of each
 * file it draws from, which live outside git and can be replaced.
 */

/**
 * A draft starts an engine and maybe Chrome, so few run together. Three, so a row whose before
 * and after are both slow leaves room for the others' (#1196), apart from the plain stills' own
 * three. ponytail: two such rows open at once hold up a third.
 */
const turn = turns(3);
const making = new Map<string, Promise<string | undefined>>();
/**
 * The frames whose render ran out of time, by their key: not tried again until the version or a file they
 * draw from changes, or the workspace starts again (#1196).
 */
const late = new Set<string>();

/** Long enough for an engine to start, hear words not cached yet and draw a page; then no picture. */
const LIMIT_MS = 120_000;

export type Composed = {
  home: string;
  /** The thread's folder, which holds the version. */
  dir: string;
  version: string;
  /** The project file, from the thread's folder. */
  file: string;
  at: number;
  w: number;
  engine: ToolServer;
  ask: AskEngine;
  /** The page's request: once it has gone, a render not started yet isn't. */
  signal?: AbortSignal;
};

/** The JPEG of `file` at `version`, `at` seconds into its video; undefined when there's none. */
export function composed(o: Composed): Promise<string | undefined> {
  const asked = JSON.stringify([o.dir, o.version, o.file, o.at, o.w]);
  const known = making.get(asked);
  if (known !== undefined) return known;
  const made = draw(o).finally(() => making.delete(asked));
  making.set(asked, made);
  return made;
}

/**
 * A frame of the composed video, `urls`, is drawn from the footage on disk now (#635): true
 * when a side's footage changed after its version was saved, so it isn't what that showed.
 */
export function newer(
  dir: string,
  c: { before?: { path: string }; after?: { path: string } },
  urls: (string | undefined)[],
  versions: { time?: number }[],
): boolean {
  return [c.before, c.after].some((s, i) => {
    const time = versions[i]?.time;
    if (!s || !urls[i]?.includes("/frame?") || time === undefined) return false;
    try {
      return statSync(resolve(dir, s.path)).mtimeMs > (time + 1) * 1000;
    } catch {
      return false;
    }
  });
}

/** Its size and time, or nothing when it's missing. */
const stamp = (f: string) => {
  try {
    const s = statSync(f);
    return [f, s.size, s.mtimeMs];
  } catch {
    return [f];
  }
};

async function draw(o: Composed): Promise<string | undefined> {
  const shown = reading(o.dir, () =>
    git(o.dir, ["--no-optional-locks", "show", `${o.version}:${o.file}`]),
  );
  const p = shown.ok ? read(shown.out) : undefined;
  if (!p) return;
  const dir = dirname(join(o.dir, o.file));
  const got = await cutDown(p, o.at, dir);
  if (!got) return;
  const cut = got.project;
  const files = [...cut.clips, ...cut.inserts].map((x) => x.path);
  if (cut.look?.file) files.push(cut.look.file);
  const whole = {
    full: wholePaths(p, dir),
    timed: got.timed,
    shows: got.shows,
    seconds: got.seconds,
  };
  // A caption line can hold another clip's words, at a transition or a J or L cut.
  if (cut.captions) files.push(...whole.full.clips.map((x) => x.path));
  const key = createHash("sha256")
    .update(JSON.stringify([o.dir, o.version, o.file, o.at, o.w, files.map(stamp), "composed-7"]))
    .digest("hex");
  const folder = join(o.home, "cache", "stills");
  const jpg = join(folder, `${key}.jpg`);
  if (existsSync(jpg)) return jpg;
  if (late.has(key)) return;
  return turn(async () => {
    if (o.signal?.aborted) return;
    try {
      return await render(o, cut, whole, folder, jpg);
    } catch (e) {
      // It failed: the change keeps its words.
      if ((e as Error).message === TOO_LONG) late.add(key);
      return;
    }
  });
}

/**
 * `excerpt`, on the frames the render has: its rate (the project's, or its first clip's footage's),
 * where it puts each clip, and which of its file's frames each shows.
 */
async function cutDown(p: Project, at: number, dir: string) {
  const first = p.clips[0];
  if (!first) return;
  // One that can't be read has no grid: the render says so, or shows it by its times.
  const read = (path: string) =>
    seekable(resolve(dir, path))
      .then((file) => probe(file))
      .catch(() => undefined);
  const fps = p.fps ?? ((await read(first.path))?.fps || 30);
  const clock = { fps, places: place(compile(p, dir).clips, fps) };
  const shown = excerpt(p, at, dir, clock)?.project.clips ?? [];
  const grids = new Map<string, Grid>();
  for (const { id, path } of shown) {
    const grid = (await read(path))?.grid;
    if (grid) grids.set(id, grid);
  }
  return excerpt(p, at, dir, { ...clock, grids });
}

/**
 * The version's whole project, where on its timeline the excerpt starts, how far into that the
 * frame that's asked for is, and how long it plays.
 */
type Whole = { full: Project; timed: number; shows: number; seconds: number };

/**
 * The captions on screen in the excerpt, as SRT: every line the whole video shows in its
 * stretch, its words all there and timed from the excerpt's start (#635). The excerpt's own
 * words are only those said in its fraction of a second. Throws when the engine can't say.
 */
async function lines(o: Composed, temp: string, whole: Whole): Promise<string> {
  const project = join(temp, "whole.json");
  writeFileSync(project, JSON.stringify(whole.full));
  const args = { project };
  const srt = await o
    .ask({ engine: o.engine, dir: temp, name: "captions", args, limitMs: LIMIT_MS })
    .catch((e: Error) => {
      // Never TOO_LONG, which is remembered: what it heard is kept, so the next try can work.
      throw new Error("The captions couldn't be read.", { cause: e });
    });
  const end = whole.timed + whole.seconds;
  return toSrt(
    parseSrt(srt)
      .filter((c) => c.end > whole.timed && c.start < end)
      .map((c) => ({
        start: Math.max(0, c.start - whole.timed),
        end: Math.min(whole.seconds, c.end - whole.timed),
        text: c.text,
      })),
  );
}

async function render(
  o: Composed,
  cut: Project,
  whole: Whole,
  folder: string,
  jpg: string,
): Promise<string | undefined> {
  // Its own folder, outside the thread: the draft and what the render leaves go with it.
  const temp = mkdtempSync(join(tmpdir(), "mockingbird-frame-"));
  try {
    // The project's fonts are found from its file, in an assets folder up to three above;
    // an empty one when the thread has none, so the search stops here and not in $TMPDIR.
    if (existsSync(join(o.dir, "assets"))) {
      symlinkSync(join(o.dir, "assets"), join(temp, "assets"), "junction");
    } else {
      mkdirSync(join(temp, "assets", "fonts"), { recursive: true });
    }
    const project = join(temp, "frame.json");
    writeFileSync(project, JSON.stringify(cut));
    // With none, the excerpt's own words would be the wrong caption, and kept: it throws instead.
    const captions = cut.captions ? await lines(o, temp, whole) : undefined;
    if (o.signal?.aborted) return;
    const args = { project, draft: true, captions };
    await o.ask({ engine: o.engine, dir: temp, name: "render", args, limitMs: LIMIT_MS });
    const video = readdirSync(temp).find((f) => f.endsWith(".mp4"));
    if (!video) return;
    mkdirSync(folder, { recursive: true });
    const part = `${jpg}.${process.pid}.part.jpg`;
    const { matrix } = await probe(join(temp, video), { grid: false });
    const label = to709(matrix, false);
    // The frame on screen at the moment (#1183): the last one that has come by then, each
    // written over the one before. What's more than a second ahead of it is skipped.
    const skipped = Math.max(0, whole.shows - 1);
    const out = spawn(
      [
        ...["ffmpeg", "-nostdin", "-loglevel", "error", "-y", "-copyts"],
        ...["-ss", `${skipped}`, "-i", join(temp, video), "-fps_mode", "passthrough"],
        ...[
          "-vf",
          `trim=end=${whole.shows},${label ? `${label},` : ""}${toJpeg(o.w)}`,
          "-update",
          "1",
          "-q:v",
          "4",
          part,
        ],
      ],
      { stdin: "ignore", stdout: "ignore", stderr: "ignore" },
    );
    if ((await out.exited) !== 0 || !existsSync(part)) return;
    renameSync(part, jpg);
    trimSoon(folder, LIMIT);
    return jpg;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

/** A version, as git names one. */
const VERSION = /^[0-9a-f]{4,40}$/;

/**
 * The frame route: `v`, a version of the thread, `file`, its project file from the thread's
 * folder, `at` and `w`. Asked for by Review's card when it shows, so the list never waits.
 */
export async function frame(
  o: Omit<Composed, "dir" | "version" | "file" | "at" | "w" | "engine" | "signal">,
  t: { dir: string },
  engine: ToolServer | undefined,
  url: URL,
  signal?: AbortSignal,
): Promise<Response> {
  const q = (k: string) => url.searchParams.get(k) ?? "";
  const [version, file, at, w] = [q("v"), q("file"), Number(q("at")), Math.round(Number(q("w")))];
  const fine =
    VERSION.test(version) &&
    /\.json$/.test(file) &&
    !isAbsolute(file) &&
    !file.split(/[\\/]/).includes("..") &&
    at >= 0 &&
    w >= 64 &&
    w <= 1280;
  const jpg =
    fine && engine && (await composed({ ...o, dir: t.dir, version, file, at, w, engine, signal }));
  if (!jpg) return Response.json({ error: "There's no picture of that moment." }, { status: 404 });
  return new Response(Bun.file(jpg), { headers: { "content-type": "image/jpeg" } });
}
