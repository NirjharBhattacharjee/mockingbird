import { rmSync } from "node:fs";
import { checkGrade } from "@mockingbird/grade";
import { apply, edit, load, type Project } from "@mockingbird/timeline";
import { mainGrade } from "@mockingbird/timeline/changes";
import { lutsGoneSaid } from "@mockingbird/wire";
import { isMatch, keepLut, lutGone, lutPath } from "../colour/library.ts";
import { changed } from "./grade.ts";
import { Refuse } from "./runs.ts";

const UNREAD =
  "That change couldn't be read, so nothing was changed. Reload the page and try again.";
const GONE = "That part of the timeline isn't there any more. Reload the page.";
/** Why a grade with library LUT `name` isn't kept: a match's is made by matching again, any other is one the user had. */
const lutLost = (name: string) =>
  isMatch(name)
    ? "That match's LUT is gone, so nothing was changed. Match again."
    : `${lutsGoneSaid([name])} Nothing was changed. Ask the agent to import it again, or choose another.`;

/**
 * `{ op: "grade", id, grade }` from the page as the edit tool's `set` of
 * that clip's effects: its other effects kept as they are, its `grade`
 * replaced by this one, or every one taken off for `null`. Only what isn't
 * the identity is written, so the project file holds what was changed. The
 * page doesn't edit masks, so one the agent put on the grade is kept, and so
 * is a second, masked grade over it: a window of light on a face.
 */
export function gradeOp(raw: object, p: Project): unknown {
  const { op: _, id, grade, ...rest } = raw as Record<string, unknown>;
  if (Object.keys(rest).length || typeof id !== "string" || grade === undefined) {
    throw new Refuse(400, UNREAD);
  }
  const clip = p.clips.find((c) => c.id === id);
  if (!clip) throw new Refuse(400, GONE);
  const was = clip.effects ?? [];
  if (grade === null) {
    const others = was.filter((e) => e.name !== "grade");
    return { op: "set", id, effects: others.length ? others : null };
  }
  const r = checkGrade(grade);
  if (!r.ok) throw new Refuse(400, `That grade can't be used: ${r.error}.`);
  if (r.grade.lut && lutGone(r.grade.lut)) throw new Refuse(400, lutLost(r.grade.lut));
  const main = mainGrade(clip);
  const next = {
    ...{ name: "grade", ...changed(r.grade) },
    ...(main?.mask ? { mask: main.mask } : {}),
  };
  return {
    op: "set",
    id,
    effects: main ? was.map((e) => (e === main ? next : e)) : [...was, next],
  };
}

type Effects = { effects?: { name: string; lut?: string }[] | null };
const lutOf = (o: Effects) => mainGrade({ effects: o.effects ?? [] })?.lut;

/**
 * The edit tool's `edit` of `ops`, with the LUT of each grade it keeps
 * copied from the pending matches into the library first (#574), whole or
 * not at all: a LUT that can't be copied leaves the project as it was, and
 * an edit that's refused takes back the LUTs it copied. Only the grades the
 * edited project still has count, so a grade set and cleared keeps nothing.
 */
export function editKeepingLuts(file: string, ops: unknown[]): void {
  const left = new Set(apply(load(file).project, ops).project.clips.map(lutOf));
  const luts = (ops as Effects[]).map(lutOf).filter((l): l is string => !!l && left.has(l));
  const copied: string[] = [];
  try {
    for (const lut of new Set(luts)) {
      if (lutGone(lut)) throw new Refuse(400, lutLost(lut));
      if (keepLut(lut)) copied.push(lut);
    }
    edit(file, ops);
  } catch (error) {
    for (const lut of copied) rmSync(lutPath(lut), { force: true });
    throw error;
  }
}
