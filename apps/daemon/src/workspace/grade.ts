import { rmSync } from "node:fs";
import { join } from "node:path";
import { checkGrade, GRADE_DEFAULTS, type Grade, SMALL } from "@mockingbird/grade";
import { bakeSoon, graded, gradeLutSoon, keptLut, passingLut } from "@mockingbird/grade/bake";
import type { Project } from "@mockingbird/timeline";
import { mainGrade } from "@mockingbird/timeline/changes";
import { lutsGoneSaid } from "@mockingbird/wire";
import { lutGone, lutsWith } from "../colour/library.ts";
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

/** Whether a control is still moving: the page asks for the small LUT, and nothing is kept (#891, #894). */
const moving = (url: URL) => url.searchParams.get("moving") === "1";

/** What `bake` makes of `g`, or a 422 when it can't be baked: not a 400, which the page takes for a clip with no picture. */
async function orRefuse<T>(g: Grade, bake: Promise<T>): Promise<T> {
  try {
    return await bake;
  } catch (e) {
    // Its own words can hold a path, which goes to the log and never the user.
    console.error(`mockingbird: a grade wasn't baked: ${(e as Error).message}`);
    throw new Refuse(
      422,
      g.lut && lutGone(g.lut)
        ? `${lutsGoneSaid([g.lut])} Ask the agent to import it again, or choose another.`
        : "That grade can't be shown. If it uses a LUT, check the LUT is still in your library.",
    );
  }
}

/**
 * What `make` makes of the still route's `grade` (a grade as JSON) as the
 * filter to put on the frame, or of undefined when it has none; a 400 when it
 * isn't a grade. A settled grade's LUT is kept for `render`; one a control is
 * moving through is removed once the still is made (#891). `key` is the filter
 * with the LUT named by what's in it, which the still is kept by.
 */
export async function withGrade<T>(
  url: URL,
  make: (filter?: string, key?: string) => Promise<T>,
): Promise<T> {
  const g = gradeIn(url);
  if (!g) return make();
  // The still is graded on a kept frame 1.5 times its width (stills.ts), the width finishing's radii go by.
  const w = Math.round(Number(url.searchParams.get("w") ?? 480));
  const width = Math.round((w * 1.5) / 2) * 2;
  const filter = (lut: string) => graded(g, LOOKS, { width, tag: "s", lut });
  // A match not kept yet has its LUT with the pending ones.
  const luts = lutsWith(g.lut);
  if (!moving(url)) {
    const kept = filter(await orRefuse(g, gradeLutSoon(g, LOOKS, luts)));
    // Grading alone never ends a render, which is what trims the cache otherwise (#620). One a
    // render marked used within `GRACE` stays.
    const folder = join(mockingbirdHome(), "cache", "grades");
    trimSoon(folder, CAPS.grades as number, Date.now(), GRACE);
    return make(kept, kept);
  }
  const { text, name } = await orRefuse(g, bakeSoon(g, LOOKS, luts, SMALL));
  const lut = passingLut(text);
  try {
    return await make(filter(lut), filter(keptLut(name)));
  } finally {
    try {
      rmSync(lut, { force: true });
    } catch {
      // Open on Windows: the still is made, and the cache's trim takes the file later.
    }
  }
}

/**
 * `GET /api/lut?grade=<JSON>`: the `.cube` the grade bakes to, the same text
 * `render` and the still put through `lut3d`, for the colour tab's live view
 * (docs/COLOUR.md §5); with `&moving=1`, the small one. It comes from memory
 * and is never written. Its ETag is the hash of its text, which says its size
 * too, so the page asking again for a LUT it has is answered with a 304.
 */
export async function lutOf(req: Request, url: URL): Promise<Response> {
  const g = gradeIn(url);
  if (!g) throw new Refuse(400, "A LUT needs a grade.");
  const size = moving(url) ? SMALL : undefined;
  const { text, name } = await orRefuse(g, bakeSoon(g, LOOKS, lutsWith(g.lut), size));
  const etag = `"${name}"`;
  const headers = { etag, "cache-control": "no-cache" };
  if (req.headers.get("if-none-match") === etag)
    return new Response(null, { status: 304, headers });
  return new Response(text, {
    headers: { ...headers, "content-type": "text/plain; charset=utf-8" },
  });
}
