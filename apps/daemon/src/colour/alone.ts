/**
 * A clip graded on its own numbers, with no reference: `color_match` without
 * one. A film grade (docs/COLOUR_FILM.md), or with `film: "off"` only a
 * neutral balance (docs/COLOUR_BALANCE.md).
 */
import { checkGrade, GRADE_DEFAULTS, type Grade } from "@mockingbird/grade";
import { inputDecode } from "@mockingbird/grade/bake";
import { balance, scaleBalance } from "@mockingbird/grade/balance";
import { filmGrade, type Mood } from "@mockingbird/grade/film";
import { footage, footageStats, footageWords } from "@mockingbird/grade/footage";
import { samples } from "../inspect/samples.ts";
import type { Source } from "./match.ts";
import { balanceWords, filmWords } from "./report.ts";

/** What `film` takes: a mood, or no film grade. */
export type Film = Mood | "off";

/** `grade` as an effect: what isn't at its default. */
function effect(grade: Grade) {
  const g = checkGrade(grade);
  if (!g.ok) throw new Error(`The fit made a grade that doesn't check: ${g.error}`);
  const set = Object.entries(g.grade).filter(
    ([k, v]) => v !== GRADE_DEFAULTS[k as keyof typeof GRADE_DEFAULTS],
  );
  return { name: "grade", ...Object.fromEntries(set) };
}

/** `clip`'s new grade, fitted from up to 30 of its frames, and what it measured before and after. */
export async function gradeAlone(clip: Source, base: Grade, film: Film, strength: number) {
  // The frames decoded as the render decodes them: Apple Log is BT.2020 (gradeFilter).
  const s = await samples(clip.path, {
    from: clip.from,
    to: clip.to,
    frames: 30,
    decode: inputDecode(base.input),
  });
  if (film === "off") {
    const r = balance(s, base);
    const settings = scaleBalance(r.settings, base, strength);
    return {
      effect: effect({ ...base, ...settings }),
      film,
      settings,
      footage: footageWords(r.footage),
      ...(r.skipped.length ? { held_back: r.skipped } : {}),
      before: balanceWords(r.before),
      after: balanceWords(r.after),
    };
  }
  const r = filmGrade(s, base, film, strength);
  const kind = base.input === "rec709" ? footage(footageStats(s)) : undefined;
  return {
    effect: effect(r.grade),
    film,
    ...(kind ? { footage: footageWords(kind) } : {}),
    ...(kind && kind.kind !== "display"
      ? {
          warning:
            "Fitted as Rec.709. If the camera shot log, set base's `input` and run it again.",
        }
      : {}),
    before: filmWords(r.before),
    after: filmWords(r.after),
  };
}
