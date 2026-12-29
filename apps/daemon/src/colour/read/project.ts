/** `color_read` on a project: its shots found and framed, then either shown (`show`) or measured where somebody points (`measure`). It saves nothing but pictures. */
import { rmSync } from "node:fs";
import { basename, dirname } from "node:path";
import { callSignal } from "@mockingbird/motion/children";
import { load, type Project, starts } from "@mockingbird/timeline";
import { EFFECTS } from "../../effects/catalog.ts";
import type { Mask } from "../../effects/masks.ts";
import { stillFolder } from "../../inspect/still-folder.ts";
import { threadOf } from "../../project/thread.ts";
import { colours, drawn, footageIn, tints } from "../footage.ts";
import { faceless, type Progress } from "../grade.ts";
import type { Seen } from "../see.ts";
import { seeOnce } from "./kept.ts";
import { type Framed, SIDE } from "./picture.ts";

/** A shot the tool reads: its number in the cut, and where it is there. */
export type Shown = Framed & { n: number; id: string; from: number; to: number };
export type Reading = {
  project: Project;
  dir: string;
  shots: Shown[];
  /** Each clip that isn't read, and why. */
  left: Record<string, string>;
};

/** The project in `file`, or an error for one that isn't there: this tool never makes one. */
export function projectIn(file: string): Project {
  const { project, created } = load(file);
  if (created) throw new Error(`No project at ${file}; make one with \`edit\`.`);
  return project;
}

/** The clips and inserts of `project` in the order the cut comes to them, or those in `ids` in theirs, read. */
export async function readingOf(
  file: string,
  ids: string[] | undefined,
  progress?: Progress,
): Promise<Reading> {
  const [project, dir] = [projectIn(file), dirname(file)];
  const { at } = starts(project);
  const places = [
    ...project.clips.map((c, i) => {
      const from = at.get(c.id) as number;
      return { id: c.id, from, to: from + (c.to - c.from) / (c.speed ?? 1), over: i };
    }),
    ...project.inserts.map((i) => {
      const from = (i.clip === undefined ? 0 : (at.get(i.clip) ?? 0)) + i.from;
      return { id: i.id, from, to: from + i.to - i.from, over: Infinity };
    }),
  ].sort((a, b) => a.from - b.from || a.over - b.over);
  const left: Record<string, string> = {};
  const blended = project.inserts.filter((i) => i.blend && i.blend !== "normal").map((i) => i.id);
  // Named, so one graded by hand is read too. A blended one has no picture of its own in the video.
  const all = places.map((p) => p.id).filter((id) => !blended.includes(id));
  const wanted = ids?.filter((id) => !blended.includes(id)) ?? all;
  for (const id of blended) if (!ids || ids.includes(id)) left[id] = "it's blended over the cut";
  for (const { id, effects } of project.adjust ?? [])
    if (effects.some(colours))
      left[id] = "an adjustment layer: the colour it lays over the cut isn't in these pictures";
  const [large, small] = [
    await footageIn(project, dir, wanted, false, SIDE),
    await footageIn(project, dir, all),
  ];
  Object.assign(left, large.left);
  // Numbered over all that can be shown, so a shot keeps its number whichever clips are asked for.
  const numbered = places.filter((p) => small.items.has(p.id));
  const lost = (id: string, why: string) => {
    left[id] = why;
  };
  const asked = small.shots.filter((s) => wanted.includes(s.id));
  const seen = await seeOnce(asked, lost, progress);
  const shots = seen.map((shot): Shown => {
    const n = numbered.findIndex((p) => p.id === shot.id);
    return {
      ...(numbered[n] as (typeof numbered)[number]),
      ...{ n: n + 1, shot, crop: large.shots.find((s) => s.id === shot.id)?.crop },
      effects: drawn(small.items.get(shot.id)?.effects ?? [], dir),
    };
  });
  const order = (s: Shown) => (ids ? ids.indexOf(s.id) : s.n);
  return { project, dir, left, shots: shots.sort((a, b) => order(a) - order(b)) };
}

/**
 * What changes a clip's picture in the video and isn't in its still, in words: a grade on the person
 * alone takes a render to draw, and the other effects aren't grades (`drawn`).
 */
export function unseen(project: Project, id: string): string | undefined {
  const { effects = [] } = [...project.clips, ...project.inserts].find((c) => c.id === id) ?? {};
  const person = effects.some((e) => tints(e) && (e.mask as Mask | undefined)?.shape === "subject");
  const other = effects
    .map((e) => e.name)
    .filter((n) => EFFECTS[n]?.kind === "video" && !STILL.has(n));
  const names = [...(person ? ["a grade on the person alone"] : []), ...new Set(other)];
  return names.length ? `not in its still: ${names.join(", ")}` : undefined;
}
/** The effects a still has, and those that change when a picture is shown and not what's in it. */
const STILL = new Set(["grade", "color", "lut", "reverse", "freeze", "interpolate"]);

/** Whether a clip's file is a camera's log that nobody has said is log, in words. A flat one can be other things. */
export const unsaidLog = ({ base, kind }: Seen) =>
  base.input !== "rec709" || kind.kind === "display"
    ? undefined
    : kind.kind === "log"
      ? "reads as log, with no `input` set"
      : "flat: haze, too little light, or log with no `input` set";

/** Runs `draw` with a new folder for its pictures, which goes again if it fails. */
export async function inFolder<T>(draw: (dir: string) => Promise<T>): Promise<T> {
  const dir = stillFolder(threadOf(), "grade");
  try {
    const out = await draw(dir);
    callSignal()?.throwIfAborted();
    return out;
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}

/** Clips that aren't in a reply, a line for each reason. */
export function leftWords(left: Record<string, string>): string[] {
  const by = new Map<string, string[]>();
  for (const [id, why] of Object.entries(left)) by.set(why, [...(by.get(why) ?? []), id]);
  return [...by].map(([why, ids]) => `not shown: ${ids.join(" ")}: ${why}`);
}

/** Puts pictures in a reply while they fit, and says of each whether it went in. */
export type Show = (file: string, label: string) => boolean;

/** The face model's line, when it can't be loaded. */
export const faceWords = async () => Object.entries(await faceless()).map(([k, v]) => `${k}: ${v}`);

/** A joiner Bangla, Persian and emoji are written with, after or before what it belongs to, or an emoji's selector. */
const JOINS =
  /(?<=(?!\p{Script=Latin})[\p{L}\p{M}\p{N}\p{Extended_Pictographic}\p{Emoji_Modifier}])(?:\u200C|\u200D)|(?<!\u200C|\u200D)(?:\u200C|\u200D)(?=(?!\p{Script=Latin})\p{L})|(?<=\p{Emoji})(?:\uFE0E|\uFE0F)/u;
/** Characters that don't show, two blanks that pass for symbols among them. */
const HIDDEN = new RegExp(
  `(?!${JOINS.source})[\\p{Cc}\\p{Cf}\\p{Cs}\\p{Default_Ignorable_Code_Point}\\u2800\\uFFFC]`,
  "gu",
);
/** What the user sees of `text`: a name or a note they say yes to has nothing else in it. */
export const seenOf = (text: string) => text.replace(HIDDEN, "");

export const nameOf = (path: string, most = 60) =>
  [...seenOf(basename(path).replace(/[\s\p{Cc}]+/gu, " "))].slice(0, most).join("");
