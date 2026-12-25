import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderHtml } from "@mockingbird/motion";
import { THEMES } from "../../../plugin/skills/motion-graphics/kit/themes.ts";
import { findChrome } from "../src/install/chrome.ts";
import { KIT_URL } from "../src/motion/kit.ts";
import { pinnedFonts } from "./pinned-fonts.ts";

/**
 * #800: a chapter card has no black frame from its first frame to its last. The exit fades the card
 * out, and what shows through is what's under it. The kit can't see that, so a card rendered on its
 * own as an insert says `alone: true` and gets the theme's backdrop painted under it. Without the
 * option the card only fades, and over a bright fill, a video the page doesn't draw, or as a
 * transparent overlay, it ramps smoothly into what's there.
 */

/** ffmpeg's `-vf` on a file, run to the end; the run must succeed, or its numbers mean nothing. */
function ffmpeg(file: string, vf: string, ...extra: string[]) {
  const r = Bun.spawnSync([
    ...["ffmpeg", "-hide_banner", "-nostats", "-i", file, "-an", "-vf", vf],
    ...extra,
    ...["-f", "null", "-"],
  ]);
  expect(r.exitCode).toBe(0);
  return r;
}

/** The mean luma of every frame, 0 to 255, optionally of the alpha plane. */
function lumas(file: string, alphaPlane = false): number[] {
  const vf = `${alphaPlane ? "alphaextract,format=gray," : ""}signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-`;
  const r = Bun.spawnSync([
    ...["ffmpeg", "-hide_banner", "-nostats", "-i", file, "-an", "-vf", vf],
    ...["-f", "null", "-"],
  ]);
  expect(r.exitCode).toBe(0);
  return [...r.stdout.toString().matchAll(/YAVG=([\d.]+)/g)].map((x) => Number(x[1]));
}

/** The biggest change from one frame to the next. */
const biggestStep = (y: number[]) =>
  Math.max(...y.slice(1).map((v, i) => Math.abs(v - (y[i] as number))));

/**
 * Renders a page that draws `before`, then a chapter card in `theme` that is out at 1 s, and half a
 * second more: `alone` is the card's option, `alpha` keeps the page transparent, `video` lays it over a file.
 */
async function render(
  theme: string,
  before: string,
  {
    alone = false,
    alpha = false,
    video,
  }: { alone?: boolean; alpha?: boolean; video?: string } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), "chapter-black-"));
  const page = join(dir, "card.html");
  // kit's page() draws a video itself, on the card's own canvas. `video` without it is a page that
  // leaves the video to ffmpeg, which lays the page over it: the kit sees only a transparent canvas.
  const draw = `const k = kit(ctx, t, m, THEMES.${theme});
  k.chapter({ num: "02", title: ["The turn"], at: 0, out: 1, alone: ${alone} });`;
  const script = video
    ? `const m = mockingbird, ctx = Object.assign(document.createElement("canvas"), { width: m.width, height: m.height });
document.body.append(ctx);
const c = ctx.getContext("2d");
mockingbird.draw = (t) => { c.reset(); const ctx = c; ${draw} };`
    : `page((ctx, t, m) => {
  ${before}
  ${draw}
});`;
  writeFileSync(
    page,
    `<!doctype html><body style="margin:0"><script type="module">
import { kit, page, THEMES } from ${JSON.stringify(KIT_URL)};
${script}
</script></body>`,
  );
  const out = join(dir, alpha ? "card.mov" : "card.mp4");
  await renderHtml(page, {
    chrome: findChrome() as string,
    out,
    width: 640,
    height: 360,
    fps: 30,
    duration: 1.5,
    fonts: pinnedFonts(),
    alpha,
    video,
  });
  return out;
}

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("chapter card (integration)", () => {
  // blackdetect calls a frame black when 98% of its pixels are at or under luma 16 + 0.10 * 219 = 37.9.
  const BLACK_SHARE = 98;
  /** The most pixels, as a percentage, that any frame has at or under that luma. */
  const darkest = (file: string) => {
    const r = ffmpeg(file, "blackframe=amount=0:threshold=38");
    const shares = [...r.stderr.toString().matchAll(/pblack:(\d+)/g)].map((x) => Number(x[1]));
    expect(shares.length).toBeGreaterThan(40); // a frame each: a log that wasn't read must not pass
    return Math.max(...shares);
  };
  for (const theme of Object.keys(THEMES)) {
    test(`${theme}: no black frame from entry to exit`, async () => {
      const out = await render(theme, "", { alone: true });
      const dark = darkest(out);
      console.log(
        `${theme}: at most ${dark}% of a frame is that dark, ${BLACK_SHARE - dark} under blackdetect's ${BLACK_SHARE}%`,
      );
      const r = ffmpeg(out, "blackdetect=d=0");
      expect(r.stderr.toString().match(/black_start:[\d.]+/g) ?? []).toEqual([]);
      expect(dark).toBeLessThan(BLACK_SHARE);
    }, 60_000);
  }

  test("without alone, a card over a bright fill in the same page: fades into it, with no pop in the last frame", async () => {
    const out = await render(
      "night",
      'ctx.fillStyle = "#f0f0f0"; ctx.fillRect(0, 0, m.width, m.height);',
    );
    const y = lumas(out);
    // The card fades from dark to the bright fill; each step is a fraction of that, the last the biggest.
    expect(biggestStep(y)).toBeLessThan(60);
    expect(y.at(-1)).toBeGreaterThan(150);
  }, 60_000);

  test("without alone, a transparent overlay fades to nothing, with no backdrop filled in", async () => {
    const out = await render("night", "", { alpha: true });
    const a = lumas(out, true);
    console.log(`alpha: biggest step ${biggestStep(a).toFixed(0)}, last ${a.at(-1)?.toFixed(0)}`);
    expect(biggestStep(a)).toBeLessThan(60);
    expect(a.at(-1)).toBeLessThan(120); // still fading on the last frame, not filled in
  }, 60_000);

  test("without alone, a page over a video it doesn't draw fades into the video, with no pop", async () => {
    // The page is laid over the file by ffmpeg, so the kit has no way to see the video.
    const clip = join(import.meta.dir, "..", "..", "..", "bench", "fixtures", "clip.mp4");
    const out = await render("night", "", { video: clip });
    const under = lumas(clip);
    const y = lumas(out);
    console.log(
      `over a video: biggest step ${biggestStep(y).toFixed(0)}, last ${y.at(-1)?.toFixed(0)}, video ${under.at(-1)?.toFixed(0)}`,
    );
    expect(biggestStep(y)).toBeLessThan(60);
    expect(y.at(-1)).toBeGreaterThan(80); // the video is coming through, not a backdrop over it
  }, 60_000);

  test("the explainer template's standalone chapter, with alone: true, has no black frame", async () => {
    const dir = mkdtempSync(join(tmpdir(), "chapter-template-"));
    const template = readFileSync(
      join(import.meta.dir, "../../../plugin/skills/motion-graphics/templates/explainer.html"),
      "utf8",
    );
    // The page's own scenes stay in the file, under another name; the chapter it draws is this one.
    const scenes = `[{ kind: "chapter", at: 0, out: 1, num: "02", lines: [[{ text: "The turn" }]], alone: true }]; const UNUSED = [`;
    const page = template
      .replace('from "KIT"', `from ${JSON.stringify(KIT_URL)}`)
      .replace("const SCENES = [", `const SCENES = ${scenes}`);
    expect(page).toContain("alone: true");
    writeFileSync(join(dir, "explainer.html"), page);
    const out = join(dir, "explainer.mp4");
    await renderHtml(join(dir, "explainer.html"), {
      chrome: findChrome() as string,
      out,
      width: 640,
      height: 360,
      fps: 30,
      duration: 1.5,
      fonts: pinnedFonts(),
    });
    const r = ffmpeg(out, "blackdetect=d=0");
    expect(r.stderr.toString().match(/black_start:[\d.]+/g) ?? []).toEqual([]);
  }, 60_000);
});
