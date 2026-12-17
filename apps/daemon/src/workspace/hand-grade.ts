import { checkGrade } from "@mockingbird/grade";
import type { Project } from "@mockingbird/timeline";
import { changed } from "./grade.ts";
import { Refuse } from "./runs.ts";

const UNREAD =
  "That change couldn't be read, so nothing was changed. Reload the page and try again.";
const GONE = "That part of the timeline isn't there any more. Reload the page.";

/**
 * `{ op: "grade", id, grade }` from the page as the edit tool's `set` of
 * that clip's effects: its other effects kept as they are, its `grade`
 * replaced by this one, or taken off for `null`. Only what isn't the
 * identity is written, so the project file holds what was changed. The page
 * doesn't edit masks, so one the agent put on the grade is kept.
 */
export function gradeOp(raw: object, p: Project): unknown {
  const { op: _, id, grade, ...rest } = raw as Record<string, unknown>;
  if (Object.keys(rest).length || typeof id !== "string" || grade === undefined) {
    throw new Refuse(400, UNREAD);
  }
  const clip = p.clips.find((c) => c.id === id);
  if (!clip) throw new Refuse(400, GONE);
  const others = (clip.effects ?? []).filter((e) => e.name !== "grade");
  const mask = clip.effects?.find((e) => e.name === "grade")?.mask;
  if (grade === null) return { op: "set", id, effects: others.length ? others : null };
  const r = checkGrade(grade);
  if (!r.ok) throw new Refuse(400, `That grade can't be used: ${r.error}.`);
  const next = { name: "grade", ...changed(r.grade), ...(mask ? { mask } : {}) };
  return { op: "set", id, effects: [...others, next] };
}
