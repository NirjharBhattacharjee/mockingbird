import {
  type Bar,
  type ColourReference,
  checkGrade,
  type Grade,
  type HandOp,
  MATCH_RANGES,
  type Matched,
  type ThreadVideo,
} from "@mockingbird/wire";
import { colour, stills } from "@/lib/grade";
import { still } from "./fake-picture";

/**
 * The fake server's colour: it saves a clip's grade as the engine would and
 * answers the still route by tinting the clip's canned frame in the page. The
 * maths is a rough stand-in so the controls visibly do something; the
 * engine's LUT is the real grade.
 */

/** A clip's `grade` op, as the server checks and saves it. */
export function gradeClip(clip: Bar, op: Extract<HandOp, { op: "grade" }>): string {
  // A browser test sets window.fakeGradeOps to a list to see each op the page sends.
  (globalThis as { fakeGradeOps?: unknown[] }).fakeGradeOps?.push(structuredClone(op));
  if (op.grade === null) {
    delete clip.grade;
    return `Took the grade off ${clip.label}.`;
  }
  const checked = checkGrade(op.grade);
  if (!checked.ok) throw new Error(`That grade can't be used: ${checked.error}.`);
  clip.grade = checked.grade;
  return `Graded ${clip.label}.`;
}

/**
 * The agent grading in its turn, as its colour tool would: a browser test sets
 * window.agentGrade to `{ clip id: grade }` for the next message's turn to save on the
 * thread's first video as it ends. `window.agentStep` is the same, saved at once in a turn that's
 * going, which `window.holdFake` keeps from ending. True when there was one to save.
 */
export function agentGrades(v: ThreadVideo, when: "agentGrade" | "agentStep" = "agentGrade") {
  const g = globalThis as Partial<Record<typeof when, Record<string, Partial<Grade>>>>;
  const grades = g[when];
  if (!grades) return false;
  for (const [id, grade] of Object.entries(grades)) {
    const clip = v.timelines[0]?.clips.find((c) => c.id === id);
    const checked = checkGrade(grade);
    if (clip && checked.ok) clip.grade = checked.grade;
  }
  delete g[when];
  return true;
}

const LOOKS: Record<string, [number, number, number, number]> = {
  // A tint to multiply by, and how much contrast to add.
  clean: [1, 1, 1, 0.05],
  punchy: [1.04, 1, 0.98, 0.25],
  "warm-film": [1.1, 1, 0.84, 0.08],
  "teal-orange": [1.08, 0.98, 1.05, 0.15],
  faded: [1, 1, 1, -0.3],
};

/** The rough grade of one 0-to-1 channel value. */
function tone(g: Grade, v: number, c: 0 | 1 | 2): number {
  const ch = (["R", "G", "B"] as const)[c];
  // Log footage looks flat; a log input gives back some contrast.
  if (g.input !== "rec709") v = Math.min(1, Math.max(0, (v - 0.45) * 1.15 + 0.45));
  v *= 2 ** g.exposure;
  v += c === 0 ? g.temperature / 400 : c === 2 ? -g.temperature / 400 : -g.tint / 400;
  v = v * g[`gain${ch}`] * g.gainM + g[`lift${ch}`] * (1 - v) * 0.5 + g.liftM * (1 - v) * 0.5;
  v = Math.max(0, v) ** (1 / (g[`gamma${ch}`] * g.gammaM));
  v += g[`offset${ch}`] + g.offsetM;
  v = (v - g.pivot) * g.contrast + g.pivot;
  // The tone settings, as a push at their end of the range.
  v +=
    (g.highlights * v ** 2 +
      g.whites * v ** 4 +
      g.shadows * (1 - v) ** 2 +
      g.blacks * (1 - v) ** 4) /
    400;
  v = v * g[`cdlSlope${ch}`] + g[`cdlOffset${ch}`];
  const look = LOOKS[g.look];
  if (look) {
    const t = (v - 0.5) * (1 + look[3]) + 0.5;
    v = v + (t * (look[c] as number) - v) * g.lookMix;
  }
  return v;
}

async function fakeStill(still: string, raw: Partial<Grade> | undefined, w: number) {
  const g = checkGrade(raw ?? {});
  if (!g.ok) throw new Error(g.error);
  const img = new Image();
  img.src = still;
  await img.decode();
  const h = Math.round((w * img.naturalHeight) / img.naturalWidth);
  const canvas = Object.assign(document.createElement("canvas"), { width: w, height: h });
  const c = canvas.getContext("2d");
  if (!c) throw new Error("No canvas here.");
  c.drawImage(img, 0, 0, w, h);
  const px = c.getImageData(0, 0, w, h);
  const d = px.data;
  for (let i = 0; i < d.length; i += 4) {
    const rgb = [0, 1, 2].map((k) => tone(g.grade, (d[i + k] ?? 0) / 255, k as 0 | 1 | 2));
    const y = 0.2126 * (rgb[0] ?? 0) + 0.7152 * (rgb[1] ?? 0) + 0.0722 * (rgb[2] ?? 0);
    for (let k = 0; k < 3; k++)
      d[i + k] = (y + ((rgb[k] ?? 0) - y) * (g.grade.saturation + g.grade.vibrance / 200)) * 255;
  }
  c.putImageData(px, 0, 0);
  // As a real request takes a moment.
  await new Promise((r) => setTimeout(r, 30));
  return await new Promise<Blob>((ok, no) =>
    canvas.toBlob((b) => (b ? ok(b) : no(new Error("No picture."))), "image/jpeg", 0.9),
  );
}

// Only on the fake server (`?fake`, as main.tsx picks it): the page always loads this file,
// and on the real one the engine makes every graded still.
if (typeof document !== "undefined" && new URLSearchParams(location.search).has("fake")) {
  stills.get = fakeStill;
  Object.assign(colour, fakeColour());
}

/** What the colour tab asks of the engine besides stills: the LUT library, a reference dropped on the tab, and a match. */
function fakeColour(): typeof colour {
  const luts = ["moody-teal", "match-3fa2c81d94b0"];
  const references: ColourReference[] = [
    {
      name: "Golden hour.jpg",
      path: "references/Golden hour.jpg",
      dropped: true,
      still: still({ hue: 30 }) ?? "",
    },
  ];
  const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
  return {
    info: async () => structuredClone({ luts, references }),
    reference: async (_thread, file) => {
      await pause(60);
      // As the engine does: a picture or a video, nothing else.
      if (!/\.(png|jpe?g|webp|gif|mp4|mov|m4v|mkv|webm|avi)$/i.test(file.name)) {
        throw new Error("Drop a picture or a video.");
      }
      const path = `references/${file.name}`;
      const dropped = file.type.startsWith("image/")
        ? URL.createObjectURL(file)
        : (still({ hue: 330 }) ?? "");
      const r: ColourReference = { name: file.name, path, dropped: true, still: dropped };
      references.push(r);
      return r;
    },
    match: async (_thread, ask) => {
      await pause(300);
      if (!references.some((r) => r.path === ask.reference))
        throw new Error("That reference isn't in this project any more. Pick it again.");
      const s = ask.strength ?? MATCH_RANGES.strength.default;
      const grade: Partial<Grade> = {
        temperature: Math.round(18 * s),
        tint: Math.round(-4 * s),
        contrast: Math.round((1 + 0.16 * s) * 1000) / 1000,
        saturation: Math.round((1 + 0.12 * s) * 1000) / 1000,
        highlights: Math.round(-14 * s),
        lut: "match-3fa2c81d94b0",
        lutMix: s,
      };
      return {
        grade,
        residual: { mean: 1.1, p95: 2.4, max: 4 },
        confidence: { blacks: 0.9, whites: 0.8, skin: 0.6, saturation: 0.7 },
        checks: { monotone: true, folds: 0, maxSlope: 3.1, maxShift: 0.08 },
        notes: ["The colour transfer is mixed in at 100% over the global match."],
        before: { sw: 11.8 } as Matched["before"],
        after: { sw: 11.8 * (1 - 0.74 * s) } as Matched["after"],
      };
    },
  };
}
