import { existsSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import type { WorkspaceThread } from "@mockingbird/store";
import { apply, load, saveYes } from "@mockingbird/timeline";
import { saveVersion } from "@mockingbird/versions";
import { probeVideoMetadata } from "@mockingbird/video";
import type { HandEdit, RenderDraft } from "@mockingbird/wire";
import { NoRoom, oneClock } from "../inspect/stream.ts";
import type { Drafts } from "./draft.ts";
import { away } from "./footage.ts";
import {
  handOp,
  inFootage,
  inVideo,
  MAX_ID,
  PROBE_MS,
  type Probe,
  plain,
  UNREAD,
} from "./hand-check.ts";
import { editKeepingLuts } from "./hand-grade.ts";
import { library } from "./library.ts";
import { FOLDER_GONE, noVideo, type Video, videos } from "./projects.ts";
import { NO_FFMPEG } from "./refuse.ts";
import { type Context, plainText, Refuse, type Runs } from "./runs.ts";
import type { WordFixes } from "./words.ts";

/**
 * A change made by hand on the timeline (#384) or in the picture (#387), and
 * a draft asked for by hand: the route that applies a change once
 * `hand-check.ts` has checked each operation. Only the shapes of `HandOp`
 * reach the edit tool's `edit`, so nothing else of the project can be set from
 * here. Only asking for the full video says yes to its graphics (#964).
 */

export type { Probe };

/** The most operations one change may carry, or one a clip in a video with more clips (#861). */
export const MAX_OPS = 50;

const NOT_IN_LIBRARY = "That footage isn't in the project's library any more. Reload the page.";
const UNMEASURED = "That footage couldn't be read, so it wasn't added. Check it plays.";
const ALONE = "Fix one word at a time.";

/** Whether `name` can be a new video's folder: one plain name, no path, nothing hidden. */
const folderName = (name: unknown): name is string =>
  typeof name === "string" &&
  name.length <= MAX_ID &&
  name.trim() !== "" &&
  name === plainText(name) &&
  !/[/\\:\n\r\t]|^\./.test(name);

/** `still` refuses a thread that's being deleted, or is gone, by the end of a wait. */
export function hand(
  ctx: Context,
  turns: Runs,
  drafts: Drafts,
  still: (id: string) => void,
  fixes: WordFixes,
  probe: Probe = probeVideoMetadata,
) {
  const idle = (t: WorkspaceThread, what: string) => {
    if (turns.running(t.id)) throw new Refuse(409, `Wait for the agent to finish before ${what}.`);
  };
  /** `fresh`: a thread with no video yet gets one called `name`, for a clip added to it. */
  const videoOf = (t: WorkspaceThread, name: unknown, fresh = false): Video => {
    let listed: Video[] = [];
    try {
      listed = videos(t.dir);
    } catch {
      // A thread whose folder is gone has no videos.
    }
    const v = listed.find((x) => x.name === name);
    if (v) return v;
    if (fresh && listed.length === 0 && folderName(name)) {
      return { name, file: join(t.dir, "videos", name, "project.json") };
    }
    throw new Refuse(400, noVideo(t.dir, name));
  };

  /**
   * `{ op: "add", name }` as the edit tool's clip: the footage of that name,
   * looked up in the project's own library list, so no path from the page is
   * ever used. It's added whole, at the end. `check` refuses it if the
   * footage was renamed or removed since: run it after the last wait.
   */
  const clipOf = async (t: WorkspaceThread, file: string, name: string) => {
    const dir = ctx.ws.project(t.projectId)?.dir;
    const listed = () =>
      dir ? library(dir).find((i) => i.kind === "footage" && i.name === name) : undefined;
    const item = listed();
    if (!dir || !item) throw new Refuse(400, NOT_IN_LIBRARY);
    const footage = join(dir, item.path);
    let length = Number.NaN;
    try {
      const timing = (await probe(await oneClock(footage), Date.now() + PROBE_MS)).formatTiming;
      length = Number(timing.duration);
    } catch (error) {
      if (error instanceof NoRoom) throw new Refuse(400, error.message.replace(footage, name));
      // The probe's error doesn't say when it's the program that's missing.
      if (!Bun.which("ffprobe", { PATH: process.env.PATH })) throw new Refuse(400, NO_FFMPEG);
      // Anything else is said below.
    }
    if (!(length > 0)) throw new Refuse(400, UNMEASURED);
    const check = () => {
      if (listed()?.path !== item.path || !existsSync(join(dir, item.path))) {
        throw new Refuse(400, NOT_IN_LIBRARY);
      }
    };
    // The thread reaches the library through its own `footage/` link. A project file holds `/`.
    const path = relative(dirname(file), join(t.dir, item.path)).split(sep).join("/");
    return { clip: { op: "add", type: "clip", path, from: 0, to: length }, check };
  };

  const saved = (t: WorkspaceThread, v: Video) => {
    saveVersion(t.dir);
    ctx.changed();
    drafts.after(t.id, t.dir, v);
  };

  return {
    /** `HandEdit`: applied whole or not at all, saved as a version, then drafted. */
    async edit(t: WorkspaceThread, body: unknown): Promise<object> {
      idle(t, "changing the video by hand");
      fixes.check(t.id);
      const b = body as Partial<HandEdit> | null;
      const raw: unknown = b?.ops;
      if (!Array.isArray(raw) || raw.length === 0) throw new Refuse(400, UNREAD);
      const v = videoOf(
        t,
        b?.video,
        raw.every((op) => op?.op === "add"),
      );
      try {
        const { project } = load(v.file);
        if (raw.length > Math.max(MAX_OPS, project.clips.length)) {
          throw new Refuse(400, "That's too many changes at once. Make a few at a time.");
        }
        const ops: unknown[] = [];
        const checks: (() => void)[] = [];
        for (const op of raw.map((x) => handOp(x, project, t))) {
          const { op: kind, name } = op as { op: string; name: string };
          if (kind !== "add") {
            ops.push(op);
            continue;
          }
          const { clip, check } = await clipOf(t, v.file, name);
          ops.push(clip);
          checks.push(check);
        }
        if (ops.some((o) => (o as { op: string }).op === "fix_word")) {
          if (ops.length > 1) throw new Refuse(400, ALONE);
          await fixes.fix(t, v.file, ops);
        } else {
          inVideo(apply(project, ops).project, ops);
          await inFootage(v.file, project, ops, probe);
          // The wait was long enough for a turn to start, or for a delete.
          idle(t, "changing the video by hand");
          still(t.id);
          fixes.check(t.id);
          // The waits were long enough for any added footage to be renamed or removed.
          for (const check of checks) check();
          editKeepingLuts(v.file, ops);
        }
      } catch (error) {
        throw error instanceof Refuse ? error : new Refuse(400, plain(error));
      }
      saved(t, v);
      return {};
    },

    /** `RenderDraft`: a draft of the video as the thread has it now, or the full video (#427). */
    render(t: WorkspaceThread, body: unknown): object {
      const b = body as Partial<RenderDraft> | null;
      const full = b?.full === true;
      if (b?.full !== undefined && typeof b.full !== "boolean") throw new Refuse(400, UNREAD);
      idle(t, full ? "making the full video" : "making a preview");
      if (drafts.rendering(t.id)) {
        throw new Refuse(409, "A video is already being made. It'll show here when it's done.");
      }
      const v = videoOf(t, b?.video);
      // Before the yes below is kept: a refused render keeps nothing.
      if (away(ctx.ws, t)) throw new Refuse(409, FOLDER_GONE);
      if (full) {
        // Asking for the full video is the user's yes to its titles and graphics (#964).
        try {
          if (saveYes(v.file)) {
            saveVersion(t.dir);
            ctx.changed();
          }
        } catch {} // a project that can't be read: the render says why
      }
      drafts.start(t.id, t.dir, v, full ? { project: t.projectId } : undefined);
      return {};
    },
  };
}
