/**
 * A project's footage as the colour tools take it: which of its clips and
 * inserts are pictures a camera made, what already colours each, and which
 * show the same thing.
 */
import { resolve } from "node:path";
import {
  checkGrade,
  correction,
  FINISH_KEYS,
  GRADE_DEFAULTS,
  type Grade,
} from "@mockingbird/grade";
import { filmOf } from "@mockingbird/grade/film";
import { framing, lengthOf, type Project } from "@mockingbird/timeline";
import type { Effect } from "../effects/catalog.ts";
import type { Mask } from "../effects/masks.ts";
import { even, probe } from "../inspect/probe.ts";
import { frame } from "../render/camera.ts";
import { effect } from "./grade.ts";
import { alike, type Seen, type Shot } from "./see.ts";
import { isWindow } from "./window.ts";

export const tints = (e: Effect) => ["grade", "color", "lut"].includes(e.name);
/** Whether `e` colours the whole picture, so a new grade takes its place. A masked one is a window in the picture, and stays. */
export const colours = (e: Effect) => tints(e) && !e.mask;
/** Only what colours the picture, for a sheet, with any file it reads found from the project's folder. */
export const drawn = (effects: Effect[], dir: string) =>
  effects
    .filter((e) => tints(e) && (e.mask as Mask | undefined)?.shape !== "subject")
    .map((e) => (typeof e.file === "string" ? { ...e, file: resolve(dir, e.file) } : e));
/** What a film grade keeps of a clip's own, the camera's part and the finishing, and its mark. */
const KEPT = new Set<string>([
  ...["name", "fitted", "input", "exposure", "temperature", "tint", "rolloff"],
  ...FINISH_KEYS,
]);
/** The clip's `grade`, whole, or the default when it has none. */
export const gradeOf = (effects: Effect[]): Grade => {
  const { name: _, ...now } = effects.find((e) => e.name === "grade" && colours(e)) ?? { name: "" };
  const g = checkGrade(now);
  return g.ok ? g.grade : GRADE_DEFAULTS;
};
/** `effects` as they were before any fit: its own grade back to the camera's part, and its window off. */
export const ungraded = (effects: Effect[]) =>
  effects
    .filter((e) => !isWindow(e))
    .map((e) => (colours(e) && filmOf(gradeOf([e])) ? effect(correction(gradeOf([e]))) : e));
/** Whether somebody made a look here, or changed the one a fit made. */
export const byHand = (effects: Effect[]) =>
  effects.some(
    (e) =>
      colours(e) &&
      (e.name !== "grade" || (!filmOf(gradeOf([e])) && Object.keys(e).some((k) => !KEPT.has(k)))),
  );

/** What changes when a moment is seen, so a window timed in the source would be somewhere else. */
const RETIMES = ["reverse", "freeze"];

export type Item = { id: string; path: string; effects?: Effect[]; moves?: unknown[] };
export type Found = { shots: Shot[]; items: Map<string, Item>; left: Record<string, string> };

/**
 * The project's footage: its clips, and the inserts that are pictures of the same world. Each is
 * framed `side` pixels on its long side: enough to read, and too few for a still to look at.
 */
export async function footageIn(
  project: Project,
  dir: string,
  named?: string[],
  follow = false,
  side = 640,
): Promise<Found> {
  const out: Found = { shots: [], items: new Map(), left: {} };
  const first = project.clips[0];
  if (!first) throw new Error("The project has no clips yet; add some with `edit`.");
  const size =
    project.size ??
    (await probe(resolve(dir, first.path), { grid: false }).then(
      (i) => i.size,
      () => "16x9",
    ));
  const [W = 16, H = 9] = size.split("x").map(Number);
  const known = [...project.clips, ...project.inserts].map((c) => c.id);
  const unknown = named?.filter((id) => !known.includes(id)) ?? [];
  if (unknown.length)
    throw new Error(`No clip ${unknown.join(", ")} in the project; it has ${known.join(", ")}.`);
  for (const { id, effects } of project.adjust ?? [])
    if (effects.some(colours) && !named)
      out.left[id] =
        "an adjustment layer that colours what's under it, so it's on top of these grades";
  const add = (c: Item, [from, to]: [number, number], crop: Shot["crop"]) => {
    const { id, effects = [] } = c;
    if (named && !named.includes(id)) return;
    const retimed = effects.find((e) => RETIMES.includes(e.name));
    const why = /\.html?$/i.test(c.path)
      ? "a motion page: its colours are its design"
      : effects.some((e) => e.name === "chromakey")
        ? "it's keyed over the cut, and a grade would fill the hole back in"
        : !named && byHand(effects)
          ? "it has a grade of its own; to replace it, name it in `clips`, in a call without `places`"
          : undefined;
    if (why) {
      out.left[id] = why;
      return;
    }
    out.items.set(id, c);
    out.shots.push({
      ...{ id, path: resolve(dir, c.path), from, to },
      ...{ base: gradeOf(effects), crop, follow, split: !!project.split },
      loose: c.moves?.length ? "camera moves" : retimed && `a \`${retimed.name}\` effect`,
    });
  };
  /** The part of a picture shown in a `w`x`h` hole, `side` on its long side. */
  const shown = (w: number, h: number, at?: Partial<ReturnType<typeof framing>>) => {
    const k = side / Math.max(w, h);
    const small = `${even(w * k)}x${even(h * k)}`;
    return { filter: frame({ from: 0, to: 1, ...at }, small).slice(1), size: small };
  };
  // A split shows two parts of the whole picture.
  for (const c of project.clips)
    add(
      c,
      [c.from, c.to],
      project.split || c.fit ? undefined : shown(W, H, framing(c, lengthOf(c) / 2)),
    );
  for (const i of project.inserts) {
    if (i.blend && i.blend !== "normal" && !named) {
      out.left[i.id] = "it's blended over the cut";
      continue;
    }
    const from = i.trimmed ?? 0;
    add(i, [from, from + i.to - i.from], shown(W * (i.box?.w ?? 1), H * (i.box?.h ?? 1)));
  }
  return out;
}

/** Shots that show the same thing drawn once: the first of each, and who else looks like it. */
export function distinct(shots: Seen[]): Seen[][] {
  const out: Seen[][] = [];
  for (const s of shots) {
    const same = out.find(([a]) => a && alike(a, s));
    if (same) same.push(s);
    else out.push([s]);
  }
  return out;
}
