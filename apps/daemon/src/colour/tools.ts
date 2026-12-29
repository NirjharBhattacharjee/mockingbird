import { statSync } from "node:fs";
import { resolve } from "node:path";
import {
  checkGrade,
  GRADE_DEFAULTS,
  MATCH_MODES,
  MATCH_RANGES,
  type MatchMode,
} from "@mockingbird/grade";
import { seconds, within } from "../mcp/args.ts";
import type { Call, Tool } from "../mcp/types.ts";
import { requireFile } from "../runtime.ts";
import { INPUT } from "./colour.schema.ts";
import { lutJob } from "./files.ts";
import { type Ask, FILMS } from "./grade.ts";
import { type MatchRequest, matchFiles, type Source } from "./match.ts";
import { noteLines } from "./notes/notes.ts";
import { ids, orderOf, placesOf } from "./places.ts";
import { gradeFile, gradeProject, type Order } from "./project.ts";
import { metricWords } from "./report.ts";

/** A `reference` or `clip` argument: a file and, for a video, the stretch of it. */
function source(value: unknown, what: string): Source {
  const a = (value ?? {}) as Record<string, unknown>;
  if (typeof a.path !== "string" || !a.path) throw new Error(`${what} needs a \`path\`.`);
  const [from, to] = [seconds(a.from), seconds(a.to)];
  if (from !== undefined && to !== undefined && !(from < to))
    throw new Error(`${what} needs from < to, in seconds; got ${from} to ${to}`);
  return { path: requireFile(resolve(a.path), what), from, to };
}

/** A grade argument, checked, with a leading `name: "grade"` (an effect pasted whole) let go. */
function gradeArg(value: unknown, what: string) {
  const { name, ...rest } = (value ?? {}) as Record<string, unknown>;
  if (name !== undefined && name !== "grade")
    throw new Error(`${what} is a grade, not a "${name}" effect.`);
  const g = checkGrade(rest);
  if (!g.ok) throw new Error(`${what}: ${g.error}`);
  return g.grade;
}

/** `white`: a point of a clip's picture. */
function point(value: unknown): Ask["white"] {
  const a = value as Record<string, unknown>;
  return {
    clip: a.clip === undefined ? undefined : String(a.clip),
    x: within(a.x, 0, 1, "white.x"),
    y: within(a.y, 0, 1, "white.y"),
    at: seconds(a.at),
  };
}

const json = (v: unknown) => JSON.stringify(v, null, 2);

/**
 * The most one sheet may hold, in bytes. `show` takes a reply's first picture
 * whatever its size, and a client that refuses the reply for it refuses a
 * grade that's saved.
 */
const BIGGEST = 700_000;

/** `reply` with its sheets put in as pictures too, as many as fit, and which ones those are. */
function withSheets(reply: object, call?: Call) {
  const { sheets = [] } = reply as { sheets?: string[] };
  if (!call?.show || !sheets.length) return reply;
  const label = (i: number) => `Sheet ${i + 1} of ${sheets.length}`;
  const here = sheets.flatMap((file, i) =>
    statSync(file).size <= BIGGEST && call.show?.(file, label(i)) ? [i + 1] : [],
  );
  const which = here.length ? `sheet ${here.join(", ")}` : "none";
  const rest =
    here.length < sheets.length ? "; no room for the rest, which are at their paths" : "";
  return { ...reply, shown: `in this reply: ${which} of ${sheets.length}${rest}` };
}

/** The colour tools, with the match that `color_match` runs given, so a test can stand in for it. */
export function colourToolsWith(match: (r: MatchRequest) => ReturnType<typeof matchFiles>): Tool[] {
  return [
    {
      name: "color_grade",
      description:
        "Grade footage as a film's colourist would. Give it a `project` and one call grades every clip and saves it as one edit. It reads each clip's light, tones and faces, lets cuts from one take share a tone curve and a white balance so a jump cut doesn't show, and fits each shot's faces and vignette on their own, aimed at where finished films put blacks, faces and colour. It isn't a filter: two pictures get two grades, made of `grade` settings a person can change. Night stays dark. Returns `sheets`, in the reply as far as they fit, each numbered pair a clip before and after: only someone looking can tell whether an orange picture is a lamp or a camera set wrong. `scenes` says which clips are in each, what was measured before and after, and `doubts`: what the numbers can't settle, and the setting that would. `clips` with `light`, `white` or `relight` grades some of them again. `cast` takes out exactly what you say the camera put in, and `exposure` lights a shot made too dark. `places` says which clips are one room in one light, and grades each place as one, all in one edit; `apart` says which of them read unlike their first. A later call without `places` groups them by file and light again. Screens, slides, drawings and clips whose grade somebody made or changed by hand are left alone and listed with the reason; name one in `clips` to grade it anyway. A clip's `input` (its camera's log), exposure, temperature, tint and finishing are kept and built on, so set `input` first for log footage. To match a film frame or another clip instead, use `color_match`.",
      inputSchema: INPUT.color_grade,
      run: async (a, call) => {
        const places = placesOf(a);
        const how: Order = {
          ...orderOf(a, [...FILMS, "all"]),
          white: a.white == null ? undefined : point(a.white),
        };
        if ((a.project === undefined) === (a.clip === undefined))
          throw new Error("Give a `project`, or a `clip` that's in none.");
        if (a.clip !== undefined) {
          if (places || how.camera)
            throw new Error(
              "`cast`, `exposure` and `places` are for a project's clips. A `clip` in none has them in `base`: `exposure`, `temperature` (-100 takes a stop of orange out) and `tint` (100 takes out half a stop of green), with `rolloff: 1`, which fades them toward white as a camera's curve does.",
            );
          const base = a.base === undefined ? GRADE_DEFAULTS : gradeArg(a.base, "base");
          return json(withSheets(await gradeFile(source(a.clip, "clip"), base, how), call));
        }
        const file = resolve(String(a.project));
        const clips = ids(a.clips);
        const reply = await gradeProject(file, places ?? how, clips, call?.progress);
        // Read once the grade is saved, and only for a whole project: a call on some clips comes after one.
        const notes = places || clips || how.white ? [] : noteLines();
        return json(withSheets(notes.length ? { colour_notes: notes, ...reply } : reply, call));
      },
    },
    {
      name: "color_match",
      description:
        "Give a clip the look of a reference: a film frame, a still or a video you like. Use it on footage, not on slides, screens or graphics. Reads the reference's shots and the clip, and fits a grade without banding dark gradients or greying vivid colours: settings you can change (tone, colour wheels, curves, saturation) and, for what those can't say, a LUT saved to the library. Tone isn't matched between log and Rec.709 footage. Nothing is saved to the project: the reply's `effect` is the clip's new `grade`, to send with edit's {op:'set', id, effects:[...the clip's other effects, effect]}; `set` replaces all of a clip's effects, so send the others along with it. The reply also compares the clip with the reference before and after, and says what was left out and why; `scopes` measures the result before it's saved. `strength` below 1 takes some of it back; `contentTolerance` up ignores what only some of the reference's shots show, such as a green field. Takes a few seconds.",
      inputSchema: INPUT.color_match,
      run: async (a) => {
        if (a.reference == null)
          throw new Error("color_match needs a `reference`; `color_grade` grades without one.");
        const mode = (a.mode ?? "editable") as MatchMode;
        if (!MATCH_MODES.includes(mode))
          throw new Error(`mode must be one of ${MATCH_MODES.join(", ")}`);
        const options = {
          mode,
          ...Object.fromEntries(
            (Object.keys(MATCH_RANGES) as (keyof typeof MATCH_RANGES)[]).flatMap((k) =>
              a[k] === undefined
                ? []
                : [[k, within(a[k], MATCH_RANGES[k].min, MATCH_RANGES[k].max, k)]],
            ),
          ),
        };
        const r = await match({
          reference: source(a.reference, "reference"),
          clip: source(a.clip, "clip"),
          base: a.base === undefined ? undefined : gradeArg(a.base, "base"),
          options,
        });
        return json({
          effect: { name: "grade", ...r.grade },
          lut: r.grade.lut ? { name: r.grade.lut, path: r.lutPath } : undefined,
          residual: r.residual,
          confidence: r.confidence,
          means: {
            residual:
              "ΔE2000, the settings alone against the full match: under 1, the settings are the match",
            confidence: "0 to 1: where it's low, check that estimate by eye",
          },
          checks: r.checks,
          notes: r.notes,
          before: metricWords(r.before),
          after: metricWords(r.after),
        });
      },
    },
    {
      name: "color_lut",
      description:
        "The LUT library and colour files. `list`: the library's names (a grade's `lut` takes one). `import {path, name?}`: a .cube (Resolve's 1D shaper and DOMAIN_MIN/MAX too), .3dl or Hald CLUT image (.png, .tif) is saved to the library as a 33-point .cube, replacing one of that name; a CDL (.cdl, .cc, .ccc, or an .edl's *ASC_SOP and *ASC_SAT lines) comes back as `cdl*` settings for each correction by its id, to put in a clip's `grade`. `export {grade, path, format}`: `cube` is the grade's colour part (not its finishing) at `size` points, `cdl` its CDL, refused with the reason when the grade sets more than slope, offset, power and saturation unless `force`. `hald {path, level?}`: an identity Hald CLUT image, for the user to grade in another app (Photoshop, Lightroom, a phone) and `import` back.",
      inputSchema: INPUT.color_lut,
      run: async (a) =>
        json(
          await lutJob({
            op: String(a.op),
            path: typeof a.path === "string" ? a.path : "",
            name: a.name === undefined ? undefined : String(a.name),
            grade: a.grade === undefined ? undefined : () => gradeArg(a.grade, "grade"),
            format: a.format,
            size: () => Math.round(within(a.size, 2, 65, "size", 33)),
            force: a.force === true,
            level: () => Math.round(within(a.level, 2, 12, "level", 8)),
          }),
        ),
    },
  ];
}

/** `color_grade`, `color_match`, a reference to a grade, and `color_lut`, the LUT library and interchange files (#565). */
export const colourTools: Tool[] = colourToolsWith(matchFiles);
