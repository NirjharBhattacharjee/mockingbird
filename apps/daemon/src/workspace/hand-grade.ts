import { checkGrade } from "@mockingbird/grade";
import { edit, type Project } from "@mockingbird/timeline";
import { keepLut, lutGone } from "../colour/library.ts";
import { changed } from "./grade.ts";
import { Refuse } from "./runs.ts";

const UNREAD =
  "That change couldn't be read, so nothing was changed. Reload the page and try again.";
const GONE = "That part of the timeline isn't there any more. Reload the page.";

/**
 * `{ op: "grade", id, grade }` from the page as the edit tool's `set` of
 * that clip's effects: its other effects kept as they are, its `grade`
 * replaced by this one, or taken off for `null`. Only what isn't the
 * identity is written, so the project file holds what was changed.
 */
export function gradeOp(raw: object, p: Project): unknown {
  const { op: _, id, grade, ...rest } = raw as Record<string, unknown>;
  if (Object.keys(rest).length || typeof id !== "string" || grade === undefined) {
    throw new Refuse(400, UNREAD);
  }
  const clip = p.clips.find((c) => c.id === id);
  if (!clip) throw new Refuse(400, GONE);
  const others = (clip.effects ?? []).filter((e) => e.name !== "grade");
  if (grade === null) return { op: "set", id, effects: others.length ? others : null };
  const r = checkGrade(grade);
  if (!r.ok) throw new Refuse(400, `That grade can't be used: ${r.error}.`);
  if (r.grade.lut && lutGone(r.grade.lut)) {
    throw new Refuse(400, "That match's LUT is gone, so nothing was changed. Match again.");
  }
  return { op: "set", id, effects: [...others, { name: "grade", ...changed(r.grade) }] };
}

/**
 * The edit tool's `edit` of `ops`, then the LUT of each grade they set
 * copied from the pending matches into the library (#574): only once the
 * edit is applied, so a change that's refused keeps nothing.
 */
export function editKeepingLuts(file: string, ops: unknown[]): void {
  edit(file, ops);
  for (const op of ops as { effects?: { name: string; lut?: string }[] }[]) {
    const lut = op.effects?.find((e) => e.name === "grade")?.lut;
    if (lut) keepLut(lut);
  }
}
