import { existsSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import type { WorkspaceThread } from "@mockingbird/store";
import { apply, load, type Project, starts, TEXT_SIZE } from "@mockingbird/timeline";
import { saveVersion } from "@mockingbird/versions";
import { probeVideoMetadata } from "@mockingbird/video";
import type { Area, HandEdit, RenderDraft } from "@mockingbird/wire";
import type { Drafts } from "./draft.ts";
import { editKeepingLuts, gradeOp } from "./hand-grade.ts";
import { library } from "./library.ts";
import { type Video, videos } from "./projects.ts";
import { type Context, plainText, Refuse, type Runs } from "./runs.ts";
import { listedFont } from "./timeline-view.ts";
import type { WordFixes } from "./words.ts";

/**
 * A change made by hand on the timeline (#384) or in the picture (#387), and
 * a draft asked for by hand. The page is the other side of a trust boundary:
 * only the shapes of `HandOp` reach the edit tool's `edit`, so nothing else
 * of the project, its look's approval least of all, can be set from here.
 */

const PROBE_MS = 5000; // how long measuring a clip's footage may take, in ms
/** The most operations one change may carry. */
export const MAX_OPS = 50;
const MAX_TEXT = 2000;
const MAX_ID = 100;
/** A font's name is its file's, and a file's name can be this long. */
const MAX_FONT = 255;

const UNREAD =
  "That change couldn't be read, so nothing was changed. Reload the page and try again.";
const GONE = "That part of the timeline isn't there any more. Reload the page.";
const NO_VIDEO = "That video isn't in this thread. Reload the page.";
const OUTSIDE = "That would put it outside the picture, so nothing was changed.";
const TOO_SMALL = "That would make it too small to see, so nothing was changed.";
const FOLLOWS = "That one follows something in the picture, so it can't be moved by hand.";
const NO_CAPTIONS = "This video has no captions to move.";
const NOT_IN_LIBRARY = "That footage isn't in the project's library any more. Reload the page.";
const UNMEASURED = "That footage couldn't be read, so it wasn't added. Check it plays.";
const NOT_SHOWN = "A word in the captions can't have { } < > or * in it, so nothing was changed.";
const ALONE = "Fix one word at a time.";
const SIZE =
  "A text can be from a quarter to four times the size of the captions, so nothing was changed.";
const NO_FONT =
  "That font isn't one the video can use, so nothing was changed. Pick one from the list, or bring it into the library.";

const number = (v: unknown) => typeof v === "number" && Number.isFinite(v);
const seconds = (v: unknown) => number(v) && (v as number) >= 0;
const SIDES = ["x", "y", "w", "h"];
/** What each field has to be. */
const FIELDS: Record<string, (v: unknown) => boolean> = {
  id: (v) => typeof v === "string" && v !== "" && v.length <= MAX_ID,
  from: seconds,
  to: seconds,
  at: seconds,
  index: (v) => seconds(v) && Number.isInteger(v),
  name: (v) => typeof v === "string" && v !== "" && v.length <= MAX_TEXT,
  // Checked without control characters, which `handOp` takes out (#428).
  text: (v) => typeof v === "string" && plainText(v).trim() !== "" && v.length <= MAX_TEXT,
  clip: (v) => typeof v === "string" && v !== "" && v.length <= MAX_ID,
  // A fixed caption word (#408), at most as long as the edit tool takes one.
  word: (v) => typeof v === "string" && plainText(v).trim() !== "" && v.length <= 100,
  // Numbers here; whether they fit the picture is `fits`, which has its own sentences.
  y: number,
  x: number,
  size: number,
  // Whether there's such a font is the edit tool's `checkFonts`, said as NO_FONT.
  font: (v) => typeof v === "string" && v.trim() !== "" && v.length <= MAX_FONT,
  box: (v) => {
    if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
    const sides = Object.entries(v);
    return sides.length === 4 && sides.every(([k, n]) => SIDES.includes(k) && number(n));
  },
};
/** Each operation's fields: the ones it needs, then the ones it may have, one of them at least. */
const SHAPES: Record<string, [need: string[], may: string[]]> = {
  trim: [["id"], ["from", "to"]],
  split: [["id", "at"], []],
  move: [["id", "index"], []],
  remove: [["id"], []],
  set: [["id"], ["text", "from", "to", "at", "y", "x", "size", "font", "box"]],
  captions: [["y"], []],
  add: [["name"], []],
  fix_word: [["clip", "at", "word"], []],
};
/** What `set` may change on each kind of thing. A clip's times are `trim`'s. */
const SETS = {
  texts: ["text", "from", "to", "y", "x", "size", "font"],
  inserts: ["from", "to", "box"],
  audio: ["at"],
} as const;

/** Refuses a `y`, `x` or `box` that isn't inside the picture, or a `size` past the project file's own bounds. */
function fits({ y, x, size, box }: { y?: number; x?: number; size?: number; box?: Area }) {
  if ([y, x].some((n) => n !== undefined && (n < 0 || n > 1))) throw new Refuse(400, OUTSIDE);
  if (size !== undefined && (size < TEXT_SIZE[0] || size > TEXT_SIZE[1])) {
    throw new Refuse(400, SIZE);
  }
  if (!box) return;
  if (box.w < 0.01 || box.h < 0.01) throw new Refuse(400, TOO_SMALL);
  const past = box.x < 0 || box.y < 0 || box.x + box.w > 1.001 || box.y + box.h > 1.001;
  if (past || box.w > 1 || box.h > 1) throw new Refuse(400, OUTSIDE);
}

/** `raw`, a `HandOp`, as the edit tool's operation for the project `p`, or a 400. */
function handOp(raw: unknown, p: Project, t: WorkspaceThread): unknown {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Refuse(400, UNREAD);
  if ((raw as { op?: unknown }).op === "grade") return gradeOp(raw, p);
  const { op, ...fields } = raw as Record<string, unknown>;
  const shape = typeof op === "string" && Object.hasOwn(SHAPES, op) ? SHAPES[op] : undefined;
  if (!shape) throw new Refuse(400, UNREAD);
  const [need, may] = shape;
  const keys = Object.keys(fields);
  // A fixed word's `at` is below 0 when a J cut has its clip's sound start before its picture.
  const field = (k: string) => (op === "fix_word" && k === "at" ? number : FIELDS[k]);
  const known = keys.every((k) => (need.includes(k) || may.includes(k)) && field(k)?.(fields[k]));
  const whole = need.every((k) => keys.includes(k)) && (!may.length || keys.length > need.length);
  if (!known || !whole) throw new Refuse(400, UNREAD);
  if (op === "set") {
    const kind = (Object.keys(SETS) as (keyof typeof SETS)[]).find((k) =>
      p[k].some((x) => x.id === fields.id),
    );
    if (!kind) throw new Refuse(400, p.clips.some((c) => c.id === fields.id) ? UNREAD : GONE);
    const allowed: readonly string[] = SETS[kind];
    if (!keys.every((k) => k === "id" || allowed.includes(k))) throw new Refuse(400, UNREAD);
    // A new box would drop the points a tracked one follows.
    if (fields.box && p.inserts.find((x) => x.id === fields.id)?.box?.path) {
      throw new Refuse(400, FOLLOWS);
    }
  }
  fits(fields as Parameters<typeof fits>[0]);
  if (op === "fix_word") {
    if (!p.clips.some((c) => c.id === fields.clip)) throw new Refuse(400, GONE);
    const word = plainText(fields.word as string).trim();
    if (/[{}<>*]/.test(word)) throw new Refuse(400, NOT_SHOWN);
    return { ...raw, word };
  }
  if (typeof fields.text === "string") fields.text = plainText(fields.text);
  if (typeof fields.font === "string") fields.font = listedFont(t, fields.font);
  if (op !== "captions") return { op, ...fields };
  if (!p.captions) throw new Refuse(400, NO_CAPTIONS);
  // The edit tool's `set` replaces the captions whole, so the rest of them goes along.
  return { op: "set", captions: { ...p.captions, y: fields.y } };
}

/**
 * Refuses a trim or a split past the end of a clip's footage. The edit tool
 * takes one, and only the render after it fails, which would leave the
 * video unable to render. Footage that can't be measured (no ffprobe, a
 * file that's gone) is let through, and the render says what's wrong.
 */
async function inFootage(file: string, p: Project, ops: unknown[], probe: Probe): Promise<void> {
  for (const op of ops as { op?: string; id?: string; to?: number; at?: number }[]) {
    const end = op.op === "trim" ? op.to : op.op === "split" ? op.at : undefined;
    const clip = end === undefined ? undefined : p.clips.find((c) => c.id === op.id);
    if (end === undefined || !clip) continue;
    let length: number;
    try {
      const path = resolve(dirname(file), clip.path);
      length = Number((await probe(path, Date.now() + PROBE_MS)).formatTiming.duration);
    } catch {
      continue;
    }
    // A frame's worth of slack: a length is rarely a round number.
    if (end > length + 0.05) {
      const s = Math.floor(length * 10) / 10;
      throw new Refuse(400, `That's past the end of the footage, which is ${s} seconds long.`);
    }
  }
}

/**
 * Refuses a text or an overlay that would end past the end of the video
 * (#423). The edit tool takes one, and it would show over nothing. `p` is
 * the project with the change made, so a change that also moves or trims a
 * clip is measured against the video it leaves. A start after the end is
 * the edit tool's to refuse.
 */
function inVideo(p: Project, ops: unknown[]): void {
  const { at, length } = starts(p);
  for (const op of ops as { op?: string; id?: string; to?: number }[]) {
    const x = op.op === "set" ? [...p.texts, ...p.inserts].find((y) => y.id === op.id) : undefined;
    if (!x || op.to === undefined || p.clips.length === 0) continue;
    // The page's slack and rounding (apps/web/src/lib/hand.ts), so the two agree.
    if ((x.clip === undefined ? 0 : (at.get(x.clip) ?? 0)) + x.to > length + 0.001) {
      const s = String(Number(length.toFixed(2)));
      throw new Refuse(400, `That's past the end of the video, which is ${s} seconds long.`);
    }
  }
}

/** The edit tool's errors a hand can cause, in the user's words. They're written for an agent. */
const SAID: [RegExp, string][] = [
  [/No item has the id|isn't a clip/, GONE],
  [/needs from < to/, "That would leave it with no length. Its start has to come before its end."],
  [/at a source time inside it/, "A clip can only be split somewhere inside it."],
  [/\.index must be/, "A clip can't be moved past the ends of the timeline."],
  [/no word is said/, "No word is said there any more. Reload the page."],
  [/^There's no font/, NO_FONT],
];

function plain(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return (
    SAID.find(([said]) => said.test(message))?.[1] ??
    "That change doesn't fit the video as it is now, so nothing was changed."
  );
}

export type Probe = typeof probeVideoMetadata;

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
    throw new Refuse(400, NO_VIDEO);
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
    let length = Number.NaN;
    try {
      const timing = (await probe(join(dir, item.path), Date.now() + PROBE_MS)).formatTiming;
      length = Number(timing.duration);
    } catch {
      // Said below.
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
      if (raw.length > MAX_OPS) {
        throw new Refuse(400, "That's too many changes at once. Make a few at a time.");
      }
      const v = videoOf(
        t,
        b?.video,
        raw.every((op) => op?.op === "add"),
      );
      try {
        const { project } = load(v.file);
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
      drafts.start(t.id, t.dir, v, full ? { project: t.projectId } : undefined);
      return {};
    },
  };
}
