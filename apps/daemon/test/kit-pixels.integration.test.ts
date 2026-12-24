import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderHtml } from "@mockingbird/motion";
import { findChrome } from "../src/install/chrome.ts";
import { fontFaces } from "../src/install/fonts.ts";
import { KIT_URL } from "../src/motion/kit.ts";

/** What the kit draws, read back from rendered pages, where only the picture shows a bug (#939). */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("kit pixels (integration)", () => {
  const [W, H] = [640, 360];
  const dir = mkdtempSync(join(tmpdir(), "kit-pixels-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  /** Renders `draws`, one a frame at 10 fps over a black page, and returns each frame's green, row by row. */
  async function frames(name: string, draws: string[], options = "{}") {
    const page = join(dir, `${name}.html`);
    const out = join(dir, `${name}.mp4`);
    writeFileSync(
      page,
      `<!doctype html><body style="margin:0;background:#000"><script type="module">
import { kit, page, THEMES } from ${JSON.stringify(KIT_URL)};
const draws = [${draws.map((d) => `(k, ctx, t) => { ${d} }`).join(",\n")}];
page((ctx, t, m) => draws[m.frame](kit(ctx, t, m, THEMES.night), ctx, t), ${options});
</script></body>`,
    );
    await renderHtml(page, {
      chrome: findChrome() as string,
      out,
      width: W,
      height: H,
      fps: 10,
      duration: draws.length / 10,
      fonts: fontFaces(),
    });
    const args = ["-v", "error", "-i", out, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"];
    const raw = Bun.spawnSync(["ffmpeg", ...args]).stdout;
    const size = W * H * 3;
    return draws.map((_, i) => {
      const frame = raw.subarray(i * size, (i + 1) * size);
      return Uint8Array.from({ length: W * H }, (_, p) => frame[p * 3 + 1] as number);
    });
  }

  /** Whether two brightnesses match but for the encoder's rounding. */
  const near = (a: number, b: number) => Math.abs(a - b) <= 4;

  test("a blurred camera layer in a fade leaves the rest of the frame alone", async () => {
    const draw = (aperture: number) => `
      ctx.fillStyle = "#c8c8c8"; ctx.fillRect(0, 0, k.W, k.H);
      const cam = k.view({ aperture: ${aperture} });
      k.layer(() => { k.fade(0.3); cam.layer(1, () => { ctx.fillStyle = "#000"; ctx.fillRect(0, 0, k.W / 2, k.H); }); });`;
    const [sharp, soft] = (await frames("defocus", [draw(0), draw(8)])) as [Uint8Array, Uint8Array];
    const row = (H / 2) * W;
    // Clear of the edge between them: the layer on the left, the background on the right.
    for (const x of [150, 500])
      expect({
        x,
        soft: soft[row + x],
        same: near(soft[row + x] ?? 0, sharp[row + x] ?? 0),
      }).toEqual({ x, soft: soft[row + x], same: true });
    expect(near(soft[row + 500] ?? 0, 200)).toBe(true);
  }, 60_000);

  test("motion blur averages a see-through page as it does a painted one", async () => {
    // The box moves 40 px between samples and is 160 wide: a ramp up, whole, and a ramp down.
    const box = 'ctx.fillStyle = "#fff"; ctx.fillRect(240 + (t - 0.1) * 2400, 100, 160, 160);';
    for (const [name, under] of [
      ["clear", ""],
      ["painted", 'ctx.fillStyle = "#000"; ctx.fillRect(0, 0, k.W, k.H);'],
    ] as const) {
      const [, frame] = await frames(name, ["", under + box], "{ blur: true }");
      const ramp = Array.from({ length: 9 }, (_, i) => frame?.[180 * W + 100 + i * 40] ?? -1);
      const want = [0, 64, 128, 191, 255, 191, 128, 64, 0];
      expect({ name, ramp, ok: ramp.every((v, i) => near(v, want[i] as number)) }).toEqual({
        name,
        ramp,
        ok: true,
      });
    }
  }, 60_000);

  test("kinetic type draws Bangla, Hindi and joined emoji as the browser does", async () => {
    for (const [name, text] of [
      ["bangla", "বাংলা গান"],
      ["hindi", "हिन्दी गीत"],
      ["emoji", "👍🏽 👩‍👩‍👧"],
    ]) {
      const plain = `ctx.font = k.font(150, 900); ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillStyle = "#fff"; ctx.fillText("${text}", k.W / 2, k.H / 2);`;
      const [, whole, typed] = (await frames(name as string, [
        plain, // The first frame that asks for a font can be drawn before it's there.
        plain,
        `k.kinetic({ text: "${text}", at: -9, size: 150, color: "#fff", mode: "glitch" });`,
      ])) as [Uint8Array, Uint8Array, Uint8Array];
      const ink = whole.filter((v) => v > 128).length;
      const off = whole.filter((v, i) => Math.abs(v - (typed[i] as number)) > 128).length;
      expect(ink).toBeGreaterThan(500);
      // Letters land on fractions of a pixel, so a few edges differ.
      expect({ name, off: off / ink < 0.05 ? "a little" : off / ink }).toEqual({
        name,
        off: "a little",
      });
    }
  }, 60_000);
});
