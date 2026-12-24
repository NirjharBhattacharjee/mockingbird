import { resolve } from "node:path";
import {
  checkGrade,
  GRADE_DEFAULTS,
  MATCH_MODES,
  MATCH_RANGES,
  type MatchMode,
} from "@mockingbird/grade";
import { FILM_LIGHTS } from "@mockingbird/grade/film";
import { userLuts } from "../guide.ts";
import { seconds, within } from "../mcp/args.ts";
import type { Tool } from "../mcp/types.ts";
import { requireFile } from "../runtime.ts";
import { INPUT } from "./colour.schema.ts";
import { exportGrade, haldFile, importFile } from "./files.ts";
import { type Ask, FILMS } from "./grade.ts";
import { listLuts } from "./library.ts";
import { type MatchRequest, matchFiles, type Source } from "./match.ts";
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

/** `clips`: nothing for all of them. Anything else that isn't a list of ids would grade them all too. */
function ids(value: unknown): string[] | undefined {
  if (value == null) return;
  if (Array.isArray(value) && value.length && value.every((v) => typeof v === "string"))
    return value;
  throw new Error(`clips is a list of ids, such as ["c2"]; leave it out to grade them all.`);
}

const json = (v: unknown) => JSON.stringify(v, null, 2);

/** The colour tools, with the match that `color_match` runs given, so a test can stand in for it. */
export function colourToolsWith(match: (r: MatchRequest) => ReturnType<typeof matchFiles>): Tool[] {
  return [
    {
      name: "color_grade",
      description:
        "Grade footage as a film's colourist would. Give it a `project` and one call grades every clip and saves it as one edit. It reads each clip's light, tones and faces, lets cuts from one take share a tone curve and a white balance so a jump cut doesn't show, and fits each shot's faces and vignette on their own, aimed at where finished films put blacks, faces and colour. It isn't a filter: two pictures get two grades, made of `grade` settings a person can change. Night stays dark. Returns `sheets`: open them, each numbered pair is a clip before and after, and judge them, since only you can see whether an orange picture is a lamp or a camera set wrong. `scenes` says which clips are in each, what was measured before and after, and `doubts`: what the numbers can't settle, and the setting that would. Then grade the clips that need it again, with `clips` and `light`, `white` or `relight`. Screens, slides, drawings and clips whose grade somebody made or changed by hand are left alone and listed with the reason; name one in `clips` to grade it anyway. A clip's `input` (its camera's log), exposure, temperature, tint and finishing are kept and built on, so set `input` first for log footage. To match a film frame or another clip instead, use `color_match`.",
      inputSchema: INPUT.color_grade,
      run: async (a, call) => {
        const one = <T extends string>(k: string, of: readonly T[]): T | undefined => {
          if (a[k] === undefined) return;
          if (!of.includes(a[k] as T)) throw new Error(`${k} must be one of ${of.join(", ")}`);
          return a[k] as T;
        };
        const part = (k: string, most: number) =>
          a[k] === undefined ? undefined : within(a[k], 0, most, k);
        const how: Order = {
          ...{ film: one("film", [...FILMS, "all"]), light: one("light", FILM_LIGHTS) },
          ...{ strength: part("strength", 1), relight: part("relight", 2.5) },
          white: a.white == null ? undefined : point(a.white),
        };
        if ((a.project === undefined) === (a.clip === undefined))
          throw new Error("Give a `project`, or a `clip` that's in none.");
        if (a.clip !== undefined) {
          const base = a.base === undefined ? GRADE_DEFAULTS : gradeArg(a.base, "base");
          return json(await gradeFile(source(a.clip, "clip"), base, how));
        }
        return json(
          await gradeProject(resolve(String(a.project)), how, ids(a.clips), call?.progress),
        );
      },
    },
    {
      name: "color_match",
      description:
        "Give a clip the look of a reference: a film frame, a still or a video you like. Reads the reference's shots and the clip, and fits a grade: first a few global numbers (white balance, black point, median, colourfulness, skin's hue), then the reference's colour distribution only as far as it brings the clip closer without banding its dark gradients or greying its vivid colours; as settings you can change (tone, colour wheels, curves, saturation) and, for what those can't say, a LUT saved to the library. Tone isn't matched between log and Rec.709 footage. Nothing is saved to the project: the reply's `effect` is the clip's new `grade`, to send with edit's {op:'set', id, effects:[...the clip's other effects, effect]}. Also `residual` (ΔE2000 between the settings alone and the full match: small means the settings are the match), `confidence` of each estimate (low where the reference's shots disagree, so check those by eye), `checks` of the LUT, and `before` and `after` in words, the clip against the reference: distance in JNDs (under 1 isn't noticeable), then each zone's colour and lightness, skin and palette. `notes` says what was left out and why. Measure the result with `scopes` (its `grade`, and `reference`) and look at a frame of it beside the reference before you save it. `strength` below 1 takes some of it back; `contentTolerance` up ignores what only some of the reference's shots show, such as a green field. Takes a few seconds.",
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
      run: async (a) => {
        const needPath = () => {
          if (typeof a.path !== "string" || !a.path) throw new Error(`${a.op} needs a \`path\`.`);
          return resolve(a.path);
        };
        switch (a.op) {
          case "list":
            return json({ luts: listLuts(), folder: userLuts() });
          case "import": {
            const r = await importFile(
              requireFile(needPath(), "File"),
              a.name === undefined ? undefined : String(a.name),
            );
            return json(
              r.kind === "lut"
                ? { ...r, use: `{name: "grade", lut: "${r.name}"}, with lutMix to take some back` }
                : {
                    ...r,
                    use: "each one's settings in a clip's grade effect: edit {op:'set', id, effects:[..., {name:'grade', ...settings}]}",
                  },
            );
          }
          case "export": {
            if (a.format !== "cube" && a.format !== "cdl")
              throw new Error("export needs `format`: cube or cdl.");
            if (a.grade === undefined) throw new Error("export needs the `grade` to write.");
            const done = exportGrade(gradeArg(a.grade, "grade"), needPath(), a.format, {
              size: Math.round(within(a.size, 2, 65, "size", 33)),
              force: a.force === true,
            });
            return json({
              wrote: done.path,
              ...(done.left.length ? { left_out: done.left } : {}),
            });
          }
          case "hald": {
            const level = Math.round(within(a.level, 2, 12, "level", 8));
            return json({
              wrote: haldFile(needPath(), level),
              level,
              how: "Grade this image in another app with the look you want, save it as a PNG at the same size with no scaling or compression artefacts, then `import` it.",
            });
          }
          default:
            throw new Error("op must be list, import, export or hald.");
        }
      },
    },
  ];
}

/** `color_grade`, `color_match`, a reference to a grade, and `color_lut`, the LUT library and interchange files (#565). */
export const colourTools: Tool[] = colourToolsWith(matchFiles);
