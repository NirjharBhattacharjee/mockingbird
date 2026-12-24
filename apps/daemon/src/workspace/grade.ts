import { basename, join } from "node:path";
import { checkGrade, GRADE_DEFAULTS, type Grade } from "@mockingbird/grade";
import { graded, gradeLut } from "@mockingbird/grade/bake";
import type { Project } from "@mockingbird/timeline";
import { mainGrade } from "@mockingbird/timeline/changes";
import { lutsWith } from "../colour/library.ts";
import { LOOKS } from "../guide.ts";
import { CAPS, GRACE, trimSoon } from "../install/cache.ts";
import { mockingbirdHome } from "../runtime.ts";
import { Refuse } from "./runs.ts";

/**
 * A clip's grade for the page (docs/COLOUR.md): read from its `grade`
 * effect, and the filter a graded still is made with. It's the filter
 * `render` puts on the clip, the same baked LUT, so the still is the render.
 */

type Clip = Project["clips"][number];

/** `c`'s grade with every setting filled in, or undefined when it has none or it isn't one. */
export function gradeOf(c: Clip): Grade | undefined {
  const e = mainGrade(c);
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

/** The grade in `url`'s `grade` (JSON), or undefined when it has none; a 400 when it isn't a grade. */
function gradeIn(url: URL): Grade | undefined {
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
  return r.grade;
}

/**
 * The still route's `grade` (a grade as JSON) as the filter to put on the
 * frame, or undefined when it has none; a 400 when it isn't a grade.
 */
export function stillGrade(url: URL): string | undefined {
  const g = gradeIn(url);
  if (!g) return;
  // The still is graded on a kept frame 1.5 times its width (stills.ts), the width finishing's radii go by.
  const w = Math.round(Number(url.searchParams.get("w") ?? 480));
  return graded(g, LOOKS, {
    // A match not kept yet has its LUT with the pending ones.
    luts: lutsWith(g.lut),
    width: Math.round((w * 1.5) / 2) * 2,
    tag: "s",
  });
}

/**
 * `GET /api/lut?grade=<JSON>`: the `.cube` the grade bakes to, the very file
 * `render` and the still put through `lut3d`, for the colour tab's live view
 * (docs/COLOUR.md §5). The engine bakes a grade once a process; the file is
 * named by the hash of its text, which is its ETag, so the page asking again
 * for a LUT it has is answered with a 304.
 */
export function lutOf(req: Request, url: URL): Response {
  const g = gradeIn(url);
  if (!g) throw new Refuse(400, "A LUT needs a grade.");
  let file: string;
  try {
    file = gradeLut(g, LOOKS, undefined, lutsWith(g.lut));
  } catch (e) {
    // Its own words can hold a path, which goes to the log and never the user.
    console.error(`mockingbird: a grade wasn't baked: ${(e as Error).message}`);
    throw new Refuse(
      400,
      "That grade can't be shown. If it uses a LUT, check the LUT is still in your library.",
    );
  }
  // A drag through the colour tab bakes a LUT a step: hold them to their cap as it goes (#620),
  // never taking one a render marked used within `GRACE`.
  trimSoon(join(mockingbirdHome(), "cache", "grades"), CAPS.grades as number, Date.now(), GRACE);
  const etag = `"${basename(file, ".cube")}"`;
  const headers = { etag, "cache-control": "no-cache" };
  if (req.headers.get("if-none-match") === etag)
    return new Response(null, { status: 304, headers });
  return new Response(Bun.file(file), {
    headers: { ...headers, "content-type": "text/plain; charset=utf-8" },
  });
}
