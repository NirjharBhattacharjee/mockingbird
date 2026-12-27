import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderHtml } from "@mockingbird/motion";
import { findChrome } from "../src/install/chrome.ts";
import { KIT_URL, STYLES_URL } from "../src/motion/kit.ts";
import { pinnedFonts } from "./pinned-fonts.ts";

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
 * each text alone without its letters; 15 has all of it; 16 is 0 without
 * letters, which shows where the style's own words (a header, a readout) are.
 */
const PER = TEXTS.length * 2 + 3;
/**
 * The least contrast a text may have with what's under it, as WCAG measures
 * it. 3:1 is WCAG's floor for large text, and on a phone these are all large.
 */
const MIN_CONTRAST = 3;
/** Texts a style builds from lines rather than letters, so it has none to leave out. */
const LINE_TEXT: Record<string, string[]> = {
  "cross-stitch": TEXTS,
  "etch-sketch": TEXTS,
  "vector-arcade": TEXTS,
  "string-art": ["92%"],
  "light-painting": ["92%"],
};
/** How far a pixel's red, green or blue has to move to count as changed. */
const CHANGED = 24;

const motion = join(import.meta.dir, "../../../plugin/skills/motion-graphics");
const stills = process.env.MOCKINGBIRD_STILLS;

/** One frame's pixels, three bytes (red, green, blue) each. */
type Frame = Uint8Array;
const linear = (v: number) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
/** WCAG relative luminance of pixel `i`. */
const lum = (f: Frame, i: number) =>
  0.2126 * linear(f[3 * i] as number) +
  0.7152 * linear(f[3 * i + 1] as number) +
  0.0722 * linear(f[3 * i + 2] as number);
/** How far pixel `i` moved between two frames, in its most-changed channel. */
const moved = (a: Frame, b: Frame, i: number) =>
  Math.max(
    Math.abs((a[3 * i] as number) - (b[3 * i] as number)),
    Math.abs((a[3 * i + 1] as number) - (b[3 * i + 1] as number)),
    Math.abs((a[3 * i + 2] as number) - (b[3 * i + 2] as number)),
  );

const median = (values: number[]) => {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] as number;
};

/**
 * The WCAG contrast between a text's letters and what's under them: of the
 * pixels the letters changed inside the box the text drew in, leaving out the
 * style's own words (where `base` and `bare`, base without letters, differ),
 * the sixth they changed most (the strokes, not their soft edges, which are
 * more of a letter on Linux, where it's drawn thinner: #1305), with the
 * median luminance of each frame there. `null` when the text drew no
 * letters, and 0 when it changed nothing at all.
 */
export function contrast(base: Frame, bare: Frame, text: Frame, noLetters: Frame): number | null {
  let [x0, y0, x1, y1] = [W, H, -1, -1];
  for (let i = 0; i < W * H; i++) {
    if (moved(text, base, i) < CHANGED) continue;
    const [x, y] = [i % W, Math.floor(i / W)];
    [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
  }
  if (x1 < 0) return 0;
  const letters: [number, number][] = [];
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      const i = y * W + x;
      const d = moved(text, noLetters, i);
      if (d >= CHANGED && moved(base, bare, i) < CHANGED) letters.push([d, i]);
    }
  if (letters.length < 20) return null;
  const strokes = letters.sort((a, b) => b[0] - a[0]).slice(0, Math.ceil(letters.length / 6));
  const ink = median(strokes.map(([, i]) => lum(text, i)));
  const under = median(strokes.map(([, i]) => lum(noLetters, i)));
  return (Math.max(ink, under) + 0.05) / (Math.min(ink, under) + 0.05);
}

/** A frame's spread of luminance, 0-255: near 0 when it's one flat colour. */
function spread(f: Frame): number {
  const l = Array.from({ length: W * H }, (_, i) => lum(f, i) * 255);
  const mean = l.reduce((a, v) => a + v, 0) / l.length;
  return Math.sqrt(l.reduce((a, v) => a + (v - mean) ** 2, 0) / l.length);
}

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("motion styles (integration)", () => {
  test("every style draws every text legibly and no frame is blank", async () => {
    const dir = mkdtempSync(join(tmpdir(), "styles-check-"));
    // MOCKINGBIRD_STYLES=a,b checks only those styles, while one is being worked on.
    const only = process.env.MOCKINGBIRD_STYLES?.split(",");
    const known = Object.keys((await import(join(motion, "styles/index.ts"))).STYLES);
    expect(only?.filter((id) => !known.includes(id)) ?? []).toEqual([]);
    const ids = known.filter((id) => !only || only.includes(id));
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
        const all = f === ${PER - 2};
        const only = f === ${PER - 1} ? 0 : f > ${n} ? f - ${n} : f;
        // A frame without letters goes without for all of it: some styles queue
        // their letters and draw them in finish().
        globalThis.__noLetters = (f > ${n} && f <= ${2 * n}) || f === ${PER - 1};
        let k = 0;
        const say = (draw) => (...a) => (all || ++k === only ? draw(...a) : undefined);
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
      fonts: pinnedFonts(),
    });
    // The frames as RGB, a style's worth at a time: all of them at once would be gigabytes.
    const ffmpeg = Bun.spawn(
      ["ffmpeg", "-v", "error", "-i", out, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
      {
        stdout: "pipe",
      },
    );
    const size = W * H * 3;
    const reader = ffmpeg.stdout.getReader();
    // Bytes read past the end of the last style, which start the next one.
    let held = new Uint8Array(0);
    async function next(bytes: number): Promise<Uint8Array> {
      const got = new Uint8Array(bytes);
      let filled = Math.min(held.length, bytes);
      got.set(held.subarray(0, filled));
      held = held.subarray(filled);
      while (filled < bytes) {
        const { value, done } = await reader.read();
        if (done) throw new Error(`the render ended early, ${filled} of ${bytes} bytes`);
        const take = Math.min(value.length, bytes - filled);
        got.set(value.subarray(0, take), filled);
        filled += take;
        held = value.subarray(take);
      }
      return got;
    }

    const problems: string[] = [];
    try {
      for (const id of ids) {
        const style = await next(size * PER);
        const frame = (f: number): Frame => style.subarray(f * size, (f + 1) * size);
        const base = frame(0);
        for (const [which, f] of [
          ["without text", base],
          ["with all its text", frame(PER - 2)],
        ] as const)
          if (spread(f) < 4) problems.push(`${id}: the frame ${which} is blank`);
        for (const [k, name] of TEXTS.entries()) {
          const c = contrast(base, frame(PER - 1), frame(1 + k), frame(1 + n + k));
          if (c === 0) problems.push(`${id}: "${name}" doesn't show`);
          else if (c === null) {
            // Only a style that builds this text from lines may draw no letters.
            if (!LINE_TEXT[id]?.includes(name)) problems.push(`${id}: "${name}" drew no letters`);
          } else if (c < MIN_CONTRAST) problems.push(`${id}: "${name}" contrast ${c.toFixed(1)}:1`);
        }
        if (stills) {
          mkdirSync(stills, { recursive: true });
          const all = frame(PER - 2);
          const png = Bun.spawn(
            [
              "ffmpeg",
              "-v",
              "error",
              "-y",
              "-f",
              "rawvideo",
              "-pix_fmt",
              "rgb24",
              "-s",
              `${W}x${H}`,
              "-i",
              "-",
              join(stills, `${id}.png`),
            ],
            { stdin: "pipe" },
          );
          png.stdin.write(all);
          await png.stdin.end();
          await png.exited;
        }
      }
      expect(held.length).toBe(0);
      expect((await reader.read()).done).toBe(true);
    } catch (error) {
      // A failure partway would leave ffmpeg blocked on its pipe.
      ffmpeg.kill();
      throw error;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    expect(await ffmpeg.exited).toBe(0);
    expect(problems).toEqual([]);
  }, 600_000);
});
