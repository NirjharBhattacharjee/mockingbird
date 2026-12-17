import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import type { ToolServer } from "@mockingbird/agents";
import { read } from "@mockingbird/timeline/changes";
import { excerpt } from "@mockingbird/timeline/excerpt";
import { trimSoon } from "../install/cache.ts";
import type { AskEngine } from "./engine.ts";
import { LIMIT, turns } from "./stills.ts";

/**
 * A frame of the composed video at a past version (#608), for a change a
 * frame of the source can't show: a text moved, a clip zoomed, an overlay's
 * box. The version's project file is cut down to that moment (`excerpt`)
 * and the thread's engine renders it as a draft, so the look gate holds as
 * it does for any render, and a render it refuses is no picture. A version
 * never changes, so the frame is kept under it and the moment.
 */

/** A draft starts an engine and maybe Chrome: one at a time, and a page's other pictures go on. */
const turn = turns(1);
const making = new Map<string, Promise<string | undefined>>();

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
};

/** The JPEG of `file` at `version`, `at` seconds into its video; undefined when there's none. */
export function composed(o: Composed): Promise<string | undefined> {
  const key = createHash("sha256")
    .update(JSON.stringify([o.dir, o.version, o.file, o.at, o.w, "composed"]))
    .digest("hex");
  const folder = join(o.home, "cache", "stills");
  const jpg = join(folder, `${key}.jpg`);
  if (existsSync(jpg)) return Promise.resolve(jpg);
  const known = making.get(key);
  if (known) return known;
  const made = turn(() => draw(o, folder, jpg)).finally(() => making.delete(key));
  making.set(key, made);
  return made;
}

async function draw(o: Composed, folder: string, jpg: string): Promise<string | undefined> {
  const shown = Bun.spawnSync(
    ["git", "--no-optional-locks", "-C", o.dir, "show", `${o.version}:${o.file}`],
    { stdin: "ignore", stderr: "ignore" },
  );
  const p = shown.exitCode === 0 ? read(shown.stdout.toString()) : undefined;
  const cut = p && excerpt(p, o.at, dirname(join(o.dir, o.file)));
  if (!cut) return;
  // Its own folder, outside the thread: the draft and what the render leaves go with it.
  const temp = mkdtempSync(join(tmpdir(), "mockingbird-frame-"));
  try {
    // The project's fonts are found from its file, in an assets folder up to three above.
    if (existsSync(join(o.dir, "assets"))) {
      symlinkSync(join(o.dir, "assets"), join(temp, "assets"), "junction");
    }
    const project = join(temp, "frame.json");
    writeFileSync(project, JSON.stringify(cut));
    const args = { project, draft: true };
    await o.ask({ engine: o.engine, dir: temp, name: "render", args, limitMs: LIMIT_MS });
    const video = readdirSync(temp).find((f) => f.endsWith(".mp4"));
    if (!video) return;
    mkdirSync(folder, { recursive: true });
    const part = `${jpg}.${process.pid}.part.jpg`;
    const out = Bun.spawn(
      [
        ...["ffmpeg", "-nostdin", "-loglevel", "error", "-y", "-i", join(temp, video)],
        ...["-frames:v", "1", "-vf", `scale=${o.w}:-2`, "-q:v", "4", part],
      ],
      { stdin: "ignore", stdout: "ignore", stderr: "ignore" },
    );
    if ((await out.exited) !== 0 || !existsSync(part)) return;
    renameSync(part, jpg);
    trimSoon(folder, LIMIT);
    return jpg;
  } catch {
    // Refused (the look isn't approved), or the render failed: the change keeps its words.
    return;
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
  o: Omit<Composed, "dir" | "version" | "file" | "at" | "w" | "engine">,
  t: { dir: string },
  engine: ToolServer | undefined,
  url: URL,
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
    fine && engine && (await composed({ ...o, dir: t.dir, version, file, at, w, engine }));
  if (!jpg) return Response.json({ error: "There's no picture of that moment." }, { status: 404 });
  return new Response(Bun.file(jpg), { headers: { "content-type": "image/jpeg" } });
}
