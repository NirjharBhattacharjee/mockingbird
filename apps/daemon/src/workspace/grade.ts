import { checkGrade, GRADE_DEFAULTS, type Grade } from "@mockingbird/grade";
import { graded } from "@mockingbird/grade/bake";
import type { Project } from "@mockingbird/timeline";
import { LOOKS, userLuts } from "../guide.ts";
import { Refuse } from "./runs.ts";

/**
 * A clip's grade for the page (docs/COLOUR.md): read from its `grade`
 * effect, and the filter a graded still is made with. It's the filter
 * `render` puts on the clip, the same baked LUT, so the still is the render.
 */

type Clip = Project["clips"][number];

/** `c`'s grade with every setting filled in, or undefined when it has none or it isn't one. */
export function gradeOf(c: Clip): Grade | undefined {
  const e = c.effects?.find((x) => x.name === "grade");
  if (!e) return;
  const { name: _, mask: __, ...settings } = e;
  const r = checkGrade(settings);
  return r.ok ? r.grade : undefined;
}

/** The settings of `g` that aren't the identity's, as a project keeps them. */
export const changed = (g: Grade) =>
  Object.fromEntries(
    Object.entries(g).filter(([k, v]) => GRADE_DEFAULTS[k as keyof Grade] !== v),
  ) as Partial<Grade>;

/**
 * The still route's `grade` (a grade as JSON) as the filter to put on the
 * frame, or undefined when it has none; a 400 when it isn't a grade.
 */
export function stillGrade(url: URL): string | undefined {
  const raw = url.searchParams.get("grade");
  if (raw === null) return;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Refuse(400, "That grade couldn't be read.");
  }
  const r = checkGrade(parsed);
  if (!r.ok) throw new Refuse(400, `That grade can't be used: ${r.error}.`);
  // The still is graded on a kept frame 1.5 times its width (stills.ts), the width finishing's radii go by.
  const w = Math.round(Number(url.searchParams.get("w") ?? 480));
  return graded(r.grade, LOOKS, {
    luts: userLuts(),
    width: Math.round((w * 1.5) / 2) * 2,
    tag: "s",
  });
}
