import { resolve } from "node:path";
import {
  checkGrade,
  GRADE_DEFAULTS,
  MATCH_MODES,
  MATCH_RANGES,
  type MatchMode,
} from "@mockingbird/grade";
import { inputMatrix } from "@mockingbird/grade/bake";
import { balance, scaleBalance } from "@mockingbird/grade/balance";
import { footageWords } from "@mockingbird/grade/footage";
import { userLuts } from "../guide.ts";
import { samples } from "../inspect/samples.ts";
import { seconds, within } from "../mcp/args.ts";
import type { Tool } from "../mcp/types.ts";
import { requireFile } from "../runtime.ts";
import { INPUT } from "./colour.schema.ts";
import { exportGrade, haldFile, importFile } from "./files.ts";
import { listLuts } from "./library.ts";
import { type MatchRequest, matchFiles, type Source } from "./match.ts";
import { balanceWords, metricWords } from "./report.ts";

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

const json = (v: unknown) => JSON.stringify(v, null, 2);

/** The colour tools, with the match that `color_match` runs given, so a test can stand in for it. */
export function colourToolsWith(match: (r: MatchRequest) => ReturnType<typeof matchFiles>): Tool[] {
  return [
    {
      name: "color_match",
      description:
        "Give a clip the look of a reference: a film frame, a still or a video you like. Reads the reference's shots and the clip, and fits a grade: first a few global numbers (white balance, black point, median, colourfulness, skin's hue), then the reference's colour distribution only as far as it brings the clip closer without banding its dark gradients or greying its vivid colours; as settings you can change (tone, colour wheels, curves, saturation) and, for what those can't say, a LUT saved to the library. Tone isn't matched between log and Rec.709 footage. Nothing is saved to the project: the reply's `effect` is the clip's new `grade`, to send with edit's {op:'set', id, effects:[...the clip's other effects, effect]}. Also `residual` (ΔE2000 between the settings alone and the full match: small means the settings are the match), `confidence` of each estimate (low where the reference's shots disagree, so check those by eye), `checks` of the LUT, and `before` and `after` in words, the clip against the reference: distance in JNDs (under 1 isn't noticeable), then each zone's colour and lightness, skin and palette. `notes` says what was left out and why. Measure the result with `scopes` (its `grade`, and `reference`) and look at a frame of it beside the reference before you save it. `strength` below 1 takes some of it back; `contentTolerance` up ignores what only some of the reference's shots show, such as a green field. Takes a few seconds. Leave out `reference` to balance the clip instead: white balance (`temperature`, `tint`, past their range `gainR`/`gainB`), the black point (`liftM`), exposure, skin's hue (a `hueHue` bump) and saturation, each fitted by grading the clip and measuring it again, kept only where it helps; `footage` says whether it reads as log, and on log or can't-tell footage exposure, black point and saturation are held back. The clip is read through `base` and the settings add to it; its `effect` is `base` with them over it, and `strength` takes some back.",
      inputSchema: INPUT.color_match,
      run: async (a) => {
        if (a.reference == null) {
          const off = ["mode", "smoothness", "contentTolerance", "skinLock"].filter(
            (k) => a[k] !== undefined,
          );
          if (off.length)
            throw new Error(
              `${off.join(", ")} only apply with a \`reference\`; balancing takes \`strength\`.`,
            );
          const clip = source(a.clip, "clip");
          const base = a.base === undefined ? GRADE_DEFAULTS : gradeArg(a.base, "base");
          const strength = within(a.strength, 0, 1, "strength", 1);
          // The frames decoded as the render decodes them: Apple Log is BT.2020 (gradeFilter).
          const r = balance(
            await samples(clip.path, {
              from: clip.from,
              to: clip.to,
              frames: 30,
              matrix: inputMatrix(base.input),
            }),
            base,
          );
          const settings = scaleBalance(r.settings, base, strength);
          const g = checkGrade({ ...base, ...settings });
          if (!g.ok) throw new Error(`The balance made a grade that doesn't check: ${g.error}`);
          return json({
            effect: {
              name: "grade",
              ...Object.fromEntries(
                Object.entries(g.grade).filter(
                  ([k, v]) => v !== GRADE_DEFAULTS[k as keyof typeof GRADE_DEFAULTS],
                ),
              ),
            },
            settings,
            footage: footageWords(r.footage),
            ...(r.skipped.length ? { held_back: r.skipped } : {}),
            before: balanceWords(r.before),
            after: balanceWords(r.after),
          });
        }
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

/** `color_match`, a reference to a grade, and `color_lut`, the LUT library and interchange files (#565). */
export const colourTools: Tool[] = colourToolsWith(matchFiles);
