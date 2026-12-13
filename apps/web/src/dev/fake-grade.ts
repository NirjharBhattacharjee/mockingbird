import { type Bar, checkGrade, type Grade, type HandOp } from "@mockingbird/wire";
import { stills } from "@/lib/grade";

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
    for (let k = 0; k < 3; k++) d[i + k] = (y + ((rgb[k] ?? 0) - y) * g.grade.saturation) * 255;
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
}
