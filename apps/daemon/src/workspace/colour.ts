import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { GRADE_DEFAULTS, MATCH_RANGES } from "@mockingbird/grade";
import type { WorkspaceThread } from "@mockingbird/store";
import { load } from "@mockingbird/timeline";
import {
  type ColourInfo,
  type ColourReference,
  goneSaid,
  type MatchAsk,
  type Matched,
} from "@mockingbird/wire";
import { listLuts, pendingLuts } from "../colour/library.ts";
import { matchFiles, Unreadable } from "../colour/match.ts";
import { userLuts } from "../guide.ts";
import { gradeOf } from "./grade.ts";
import { copyNew, fileAt, library as footage, kindOf } from "./library.ts";
import { FOLDER_GONE, noVideo, videos } from "./projects.ts";
import { type Context, Refuse, type Runs, sentence } from "./runs.ts";
import { still, stillFrom } from "./stills.ts";

/**
 * The colour tab's routes (#566): what a match can be made against, a
 * reference dropped on the tab, and the match itself. Only the engine's own
 * `matchFiles` reads the pictures; the page names a reference by a path this
 * module listed, never one of its own.
 */

/** Tests replace `match` for the engine's real one, which needs ffmpeg and frames. */
export const colourEngine = { match: matchFiles };

/** Where a dropped reference is kept, in the project's folder. */
const FOLDER = "references";
/** A match can take a while, and the server drops a request that's quiet for ten seconds. */
const BEAT_MS = 4000;
/** The reference's moment shown, in seconds: a picture has one frame, footage is read a little in. */
const AT = 1;

const NOT_ONE = "Drop a picture or a video.";
const UNREAD = "That request couldn't be read. Reload the page and try again.";
const GONE = "That reference isn't in this project any more. Pick it again.";

/** What's wrong with the file `name`, and what to do about it. */
const unmatched = (name: string, why: Unreadable["why"]) =>
  why === "sound"
    ? `${name} is only sound, so there's no colour in it to match. Pick one that has a picture.`
    : why === "past"
      ? `This part of the timeline starts after ${name} ends. Move its start earlier, then try again.`
      : `${name} couldn't be read. Check that it plays, then try again.`;

const encode = encodeURIComponent;

/** Pictures and footage a match can be made against: dropped ones, then the library's. */
function references(dir: string): Omit<ColourReference, "still">[] {
  const out: Omit<ColourReference, "still">[] = [];
  const own = join(dir, FOLDER);
  if (existsSync(own)) {
    for (const name of readdirSync(own).sort()) {
      if (name.startsWith(".") || !usable(name) || !fileAt(join(own, name))) continue;
      out.push({ name, path: `${FOLDER}/${name}`, dropped: true });
    }
  }
  for (const i of footage(dir)) {
    if ((i.kind === "footage" || i.kind === "pictures") && usable(i.name)) {
      out.push({ name: i.name, path: i.path.split("\\").join("/") });
    }
  }
  return out;
}

/** Whether ffmpeg reads `name` as a picture or a video. */
const usable = (name: string) => {
  const kind = kindOf(name);
  return (kind === "footage" || kind === "pictures") && extname(name).toLowerCase() !== ".svg";
};

/** `work`'s answer as JSON, a space every few seconds while it's out, so the server doesn't drop it. */
function slow(work: Promise<unknown>): Response {
  const bytes = new TextEncoder();
  let beat: ReturnType<typeof setInterval> | undefined;
  let open = true;
  // The page may go away mid-match: a write after that throws, and nothing catches it.
  const send = (c: ReadableStreamDefaultController<Uint8Array>, text: string, end = false) => {
    if (!open) return;
    try {
      c.enqueue(bytes.encode(text));
      if (end) c.close();
    } catch {
      open = false;
    }
    if (end || !open) clearInterval(beat);
  };
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      beat = setInterval(() => send(c, " "), BEAT_MS);
      void work
        .then(
          (answer) => answer,
          (error) => ({ error: sentence(error) }),
        )
        .then((answer) => send(c, JSON.stringify(answer), true));
    },
    cancel() {
      open = false;
      clearInterval(beat);
    },
  });
  return new Response(body, { headers: { "content-type": "application/json" } });
}

export function colour(ctx: Context & { home: string }, turns: Runs) {
  const folder = (t: WorkspaceThread) => {
    const dir = ctx.ws.project(t.projectId)?.dir;
    if (!dir || !existsSync(dir)) throw new Refuse(409, FOLDER_GONE);
    return dir;
  };
  const idle = (t: WorkspaceThread, what: string) => {
    if (turns.running(t.id)) throw new Refuse(409, `Wait for the agent to finish before ${what}.`);
  };
  const address = (t: WorkspaceThread, path: string, w = 640) =>
    `/api/threads/${encode(t.id)}/colour?file=${encode(path)}&w=${w}`;
  const find = (t: WorkspaceThread, path: unknown) => {
    const ref = references(folder(t)).find((r) => r.path === path);
    if (!ref) throw new Refuse(400, GONE);
    return ref;
  };

  return {
    /** The library's LUTs and the references; with `file`, that reference's picture. */
    async get(t: WorkspaceThread, url: URL): Promise<Response> {
      const file = url.searchParams.get("file");
      if (file === null) {
        const list = references(folder(t)).map((r) => ({ ...r, still: address(t, r.path) }));
        return Response.json({ luts: listLuts(userLuts()), references: list } satisfies ColourInfo);
      }
      const w = Math.round(Number(url.searchParams.get("w") ?? 640));
      if (!(w >= 64 && w <= 1280)) throw new Refuse(400, "A still needs a width from 64 to 1280.");
      const at = kindOf(file) === "pictures" ? 0 : AT;
      const jpg = await stillFrom(
        () => join(folder(t), find(t, file).path),
        (real) => still(ctx.home, real, at, w),
      );
      if (!jpg) throw new Refuse(404, "There's no picture of that reference.");
      return new Response(Bun.file(jpg), { headers: { "content-type": "image/jpeg" } });
    },

    /**
     * Moves a file the page uploaded (`POST /api/uploads`, which answers its path) into the
     * project's `references/`. Only a file in the uploads folder can be named.
     */
    async drop(t: WorkspaceThread, body: unknown): Promise<ColourReference> {
      const dir = folder(t);
      const given = (body as { path?: unknown } | null)?.path;
      if (typeof given !== "string") throw new Refuse(400, UNREAD);
      const uploads = join(ctx.home, "uploads");
      const from = resolve(given);
      const rel = relative(uploads, from);
      const inside = rel.split(sep);
      if (
        // Another drive on Windows comes back absolute, with no "..".
        isAbsolute(rel) ||
        inside.length !== 2 ||
        inside.includes("..") ||
        !statSync(from, { throwIfNoEntry: false })?.isFile()
      ) {
        throw new Refuse(400, UNREAD);
      }
      const name = basename(from);
      if (!usable(name)) throw new Refuse(400, NOT_ONE);
      if (statSync(from).size === 0) throw new Refuse(400, "That file is empty.");
      mkdirSync(join(dir, FOLDER), { recursive: true });
      // A second file of the same name sits beside the first, not over it.
      let to = name;
      for (let n = 2; ; n++) {
        try {
          await copyNew(from, join(dir, FOLDER, to));
          break;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
          to = `${basename(name, extname(name))}-${n}${extname(name)}`;
        }
      }
      rmSync(dirname(from), { recursive: true, force: true });
      const path = `${FOLDER}/${to}`;
      return { name: to, path, dropped: true, still: address(t, path) };
    },

    /** A `MatchAsk`: the clip under the playhead read against the reference, as a `Matched`. Refused while the agent works. */
    match(t: WorkspaceThread, body: unknown): Response {
      idle(t, "matching colour");
      const b = body as Partial<MatchAsk> | null;
      const strength = b?.strength;
      if (
        typeof b?.video !== "string" ||
        typeof b.clip !== "string" ||
        typeof b.reference !== "string" ||
        (strength !== undefined &&
          !(
            typeof strength === "number" &&
            strength >= MATCH_RANGES.strength.min &&
            strength <= MATCH_RANGES.strength.max
          ))
      ) {
        throw new Refuse(400, UNREAD);
      }
      const dir = folder(t);
      const reference = find(t, b.reference);
      const file = videos(t.dir).find((v) => v.name === b.video)?.file;
      if (!file) throw new Refuse(400, noVideo(t.dir, b.video));
      const clip = load(file).project.clips.find((c) => c.id === b.clip);
      if (!clip) {
        throw new Refuse(400, "That part of the timeline isn't there any more. Reload the page.");
      }
      const path = resolve(dirname(file), clip.path);
      if (!existsSync(path)) throw new Refuse(400, goneSaid([basename(path)]));
      return slow(
        colourEngine
          .match({
            reference: { path: join(dir, reference.path) },
            clip: { path, from: clip.from, to: clip.to },
            base: gradeOf(clip) ?? GRADE_DEFAULTS,
            // Not the library until the grade is kept (`gradeOp`).
            luts: pendingLuts(),
            ...(strength !== undefined && { options: { strength } }),
          })
          .then(({ cube: _, lutPath: __, ...result }): Matched => result)
          .catch((error) => {
            if (!(error instanceof Unreadable)) throw error;
            // What ffmpeg said holds the whole path: the log gets it, and the user the file's name.
            console.error(`mockingbird: matching colour: ${error.message}`);
            const name = error.path === path ? basename(path) : reference.name;
            throw new Refuse(400, unmatched(name, error.why));
          }),
      );
    },
  };
}
