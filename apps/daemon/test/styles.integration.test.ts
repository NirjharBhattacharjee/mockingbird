import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderHtml } from "@mockingbird/motion";
import { findChrome, fontFaces } from "../src/models.ts";
import { KIT_URL, STYLES_URL } from "../src/motion/kit.ts";

/**
 * Every motion style's finished explainer, checked by measuring it: no frame
 * comes out blank, every word and number shows, and each stands out from what
 * is right under it. Each text is drawn twice, once as it is and once with its
 * letters left out (fillText and strokeText do nothing, but its tag or panel
 * still draws), so the pixels that differ are its letters. MOCKINGBIRD_STILLS
 * keeps a still of each style, for a person to look at.
 */
const W = 960;
const H = 540;
/** The texts templates/styles.html draws, in order: title, four labels, two numbers. */
const TEXTS = ["title", "Data", "Neural net", "92%", "Prediction", "Fix the error", "97%"];
/**
 * A style's frames: 0 has none of its text; 1 to 7 each text alone; 8 to 14
 * each text alone without its letters; the last has all of it.
 */
const PER = TEXTS.length * 2 + 2;
/**
 * The least contrast a text may have with what's under it, as WCAG measures
 * it. 3:1 is WCAG's floor for large text, and on a phone these are all large.
 */
const MIN_CONTRAST = 3;
/** How far a pixel's grey has to move to count as changed. */
const CHANGED = 24;

const motion = join(import.meta.dir, "../../../plugin/skills/motion-graphics");
const stills = process.env.MOCKINGBIRD_STILLS;

/** WCAG relative luminance of an 8-bit grey value. */
const lum = (v: number) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

const median = (values: number[]) => {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] as number;
};

/**
 * The contrast between a text's letters and what's under them: of the pixels
 * the letters changed, the half they changed most (the strokes, not their
 * soft edges), with the median grey of each frame there. `null` when the text
 * drew no letters (a style that builds its numbers from lines), and 0 when it
 * changed nothing at all.
 */
export function contrast(base: Uint8Array, text: Uint8Array, noLetters: Uint8Array): number | null {
  if (!text.some((v, i) => Math.abs(v - (base[i] as number)) >= CHANGED)) return 0;
  const moved: [number, number][] = [];
  for (let i = 0; i < text.length; i++) {
    const d = Math.abs((text[i] as number) - (noLetters[i] as number));
    if (d >= CHANGED) moved.push([d, i]);
  }
  if (moved.length < 20) return null;
  const strokes = moved.sort((a, b) => b[0] - a[0]).slice(0, Math.ceil(moved.length / 2));
  const ink = lum(median(strokes.map(([, i]) => text[i] as number)));
  const under = lum(median(strokes.map(([, i]) => noLetters[i] as number)));
  return (Math.max(ink, under) + 0.05) / (Math.min(ink, under) + 0.05);
}

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("motion styles (integration)", () => {
  test("every style draws every text legibly and no frame is blank", async () => {
    const dir = mkdtempSync(join(tmpdir(), "styles-check-"));
    // MOCKINGBIRD_STYLES=a,b checks only those styles, while one is being worked on.
    const only = process.env.MOCKINGBIRD_STYLES?.split(",");
    const ids = Object.keys((await import(join(motion, "styles/index.ts"))).STYLES).filter(
      (id) => !only || only.includes(id),
    );
    const template = readFileSync(join(motion, "templates/styles.html"), "utf8");
    const n = TEXTS.length;
    const page = template
      .replace('from "KIT"', `from ${JSON.stringify(KIT_URL)}`)
      .replace('from "STYLES"', `from ${JSON.stringify(STYLES_URL)}`)
      .replace(
        "const look = style(STYLE, ctx, t, m);",
        `// Styles keep what they drew in globalThis.__*; start every frame without
        // it, so a frame with letters left out can't reuse letters drawn before.
        for (const key of Object.keys(globalThis)) if (key.startsWith("__")) delete globalThis[key];
        const full = style(${JSON.stringify(ids)}[Math.floor(m.frame / ${PER})], ctx, 9, m);
        const f = m.frame % ${PER};
        const all = f === ${PER - 1};
        const only = f > ${n} ? f - ${n} : f;
        let k = 0;
        const say = (draw) => (...a) => {
          if (!all && ++k !== only) return;
          globalThis.__noLetters = !all && f > ${n};
          try { return draw(...a); } finally { globalThis.__noLetters = false; }
        };
        const look = { ...full, title: say(full.title), label: say(full.label), stat: say(full.stat) };`,
      )
      .replace(
        "import { page }",
        `for (const P of [CanvasRenderingContext2D.prototype, OffscreenCanvasRenderingContext2D.prototype])
        for (const name of ["fillText", "strokeText"]) {
          const real = P[name];
          P[name] = function (...a) { if (!globalThis.__noLetters) real.apply(this, a); };
        }
      import { page }`,
      );
    writeFileSync(join(dir, "styles.html"), page);
    const out = join(dir, "styles.mp4");
    await renderHtml(join(dir, "styles.html"), {
      chrome: findChrome() as string,
      out,
      width: W,
      height: H,
      fps: 1,
      duration: ids.length * PER,
      fonts: fontFaces(),
    });
    const raw = Bun.spawnSync([
      "ffmpeg",
      "-v",
      "error",
      "-i",
      out,
      "-f",
      "rawvideo",
      "-pix_fmt",
      "gray",
      "-",
    ]).stdout;
    const frame = (f: number) => raw.subarray(f * W * H, (f + 1) * W * H);
    expect(raw.length).toBe(ids.length * PER * W * H);

    const problems: string[] = [];
    for (const [s, id] of ids.entries()) {
      const at = s * PER;
      const base = frame(at);
      const mean = base.reduce((a, v) => a + v, 0) / base.length;
      const spread = Math.sqrt(base.reduce((a, v) => a + (v - mean) ** 2, 0) / base.length);
      if (spread < 4)
        problems.push(`${id}: the frame is blank (one flat grey ${Math.round(mean)})`);
      for (const [k, name] of TEXTS.entries()) {
        const c = contrast(base, frame(at + 1 + k), frame(at + 1 + n + k));
        if (c === 0) problems.push(`${id}: "${name}" doesn't show`);
        else if (c !== null && c < MIN_CONTRAST)
          problems.push(`${id}: "${name}" contrast ${c.toFixed(1)}:1`);
      }
      if (stills) {
        mkdirSync(stills, { recursive: true });
        const pick = `select=eq(n\\,${at + PER - 1})`;
        Bun.spawnSync([
          "ffmpeg",
          "-v",
          "error",
          "-y",
          "-i",
          out,
          "-vf",
          pick,
          "-frames:v",
          "1",
          join(stills, `${id}.png`),
        ]);
      }
    }
    expect(problems).toEqual([]);
  }, 600_000);
});
