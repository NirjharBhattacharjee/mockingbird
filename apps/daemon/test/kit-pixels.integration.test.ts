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

  /** Renders `draws`, one a frame at 10 fps over a black page, and returns each frame's green, row by row. `after` runs last in the page's script. */
  async function frames(name: string, draws: string[], options = "{}", after = "") {
    const page = join(dir, `${name}.html`);
    const out = join(dir, `${name}.mp4`);
    writeFileSync(
      page,
      `<!doctype html><body style="margin:0;background:#000"><script type="module">
import { kit, page, THEMES } from ${JSON.stringify(KIT_URL)};
const draws = [${draws.map((d) => `(k, ctx, t) => { ${d} }`).join(",\n")}];
page((ctx, t, m) => draws[m.frame](kit(ctx, t, m, THEMES.night), ctx, t), ${options});
${after}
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

  test("motion blur keeps a dark gradient's shades", async () => {
    const draw = `const g = ctx.createLinearGradient(0, 0, k.W, 0);
      g.addColorStop(0, "#000"); g.addColorStop(1, "rgb(0,0,30)");
      ctx.fillStyle = g; ctx.fillRect(0, 0, k.W, k.H);`;
    // Counted on the page's canvas, since the encoder rounds shades too: the frame is painted
    // that bright, 8 a shade.
    const count = `const { draw } = mockingbird;
mockingbird.draw = async (t) => {
  await draw(t);
  const c = [...document.querySelectorAll("canvas")].at(-1).getContext("2d");
  const { data } = c.getImageData(0, 180, ${W}, 1);
  const shades = new Set(data.filter((_, i) => i % 4 === 2)).size;
  c.fillStyle = "rgb(0," + shades * 8 + ",0)";
  c.fillRect(0, 0, ${W}, ${H});
};`;
    const shades = async (name: string, options: string) =>
      Math.round(((await frames(name, [draw], options, count))[0]?.[180 * W + 320] ?? 0) / 8);
    expect(await shades("shades", "{}")).toBe(31);
    expect(await shades("shades-blurred", "{ blur: true }")).toBe(31);
  }, 60_000);

  test("a turned, stretched or half-hidden counter isn't cut off", async () => {
    // Laid down whole, as it was before only the number's part was, it's the same picture. The two
    // are compared on the page: the frame comes out white where they match and has ink, or black.
    const draws = [
      "ctx.translate(320, 180); ctx.rotate(0.6); ctx.translate(-320, -180);",
      "ctx.translate(320, 180); ctx.rotate(Math.PI / 2); ctx.scale(1.2, 0.7); ctx.translate(-320, -180);",
      "ctx.translate(-150, 120);",
      "",
    ].map(
      (turn) => `const shot = () => {
        ctx.clearRect(0, 0, k.W, k.H);
        k.layer(() => { ${turn} k.counter({ at: -9, to: 8642, prefix: "Åj", suffix: "g%", size: 330 }); });
        return ctx.getImageData(0, 0, k.W, k.H).data;
      };
      const part = shot();
      const lay = ctx.drawImage;
      ctx.drawImage = (c) => lay.call(ctx, c, 0, 0);
      const whole = shot();
      delete ctx.drawImage;
      const same = whole.every((v, i) => Math.abs(v - part[i]) <= 2);
      ctx.fillStyle = same && whole.filter((v) => v > 200).length > 2000 ? "#fff" : "#000";
      ctx.fillRect(0, 0, k.W, k.H);`,
    );
    const all = await frames("counter", draws);
    expect(all.map((f) => (f[0] ?? 0) > 200)).toEqual([true, true, true, true]);
  }, 60_000);

  test("kinetic type draws Bangla, Hindi and joined emoji as the browser does", async () => {
    for (const [name, text] of [
      ["bangla", "বাংলা গান"],
      ["hindi", "हिन्दी गीत"],
      ["emoji", "👍🏽 👩‍👩‍👧"],
    ]) {
      const plain = `ctx.font = k.font(150, 900); ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillStyle = "#fff"; ctx.fillText("${text}", k.W / 2, k.H / 2);`;
      const [whole, typed] = (await frames(name as string, [
        plain,
        `k.kinetic({ text: "${text}", at: -9, size: 150, color: "#fff", mode: "glitch" });`,
      ])) as [Uint8Array, Uint8Array];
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

  // Drawn letter by letter, Arabic's don't join, and the words come out back to front (#1061).
  test.each([
    ["Arabic", "قمر جميل فوق النهر"],
    ["Persian", "پرنده‌ای کنار گل"],
    ["Urdu", "ٹھنڈی ہوا چلتی ہے"],
    ["Hebrew", "ירח, מעל הנהר!"],
    ["Arabic with Latin and digits", "قمر Luna 7 و 2026 نجمة!"],
    ["Latin with Arabic", "Luna قمر 2026 جميل ok"],
  ])(
    "%s has the letters and order of one fillText in every kind of type",
    async (name, text) => {
      const line = JSON.stringify(text);
      // Which way the line runs is its first letter's, as with dir="auto".
      const way = name.startsWith("Latin") ? "ltr" : "rtl";
      const plain = (font: string) =>
        `ctx.font = ${font}; ctx.direction = "${way}"; ctx.textAlign = "left"; ctx.textBaseline = "middle"; ctx.fillStyle = "#fff"; ctx.fillText(${line}, (k.W - ctx.measureText(${line}).width) / 2, k.H / 2);`;
      const mono = "k.font(150, 500, k.theme.mono)";
      const [big, ...kinetic] = await frames(`${name}-kinetic`, [
        plain("k.font(150, 900)"),
        ...["scatter", "type", "glitch"].map(
          (mode) =>
            `k.kinetic({ text: ${line}, at: -30.05, size: 150, color: "#fff", mode: "${mode}" });`,
        ),
      ]);
      const [small, kicker] = await frames(`${name}-kicker`, [
        plain("k.font(150, 600, k.theme.mono)").replaceAll(line, `${line}.toUpperCase()`),
        `k.kicker({ text: ${line}, at: -9, y: k.H / 2, size: 150, color: "#fff" });`,
      ]);
      const [typed, typewriter] = await frames(`${name}-typed`, [
        plain(mono),
        // Its cursor is off at this moment.
        `ctx.font = ${mono}; const x = (k.W - ctx.measureText(${line}).width) / 2;
       kit(ctx, 9.6, k.m, THEMES.night).typewriter({ text: ${line}, at: 0, x, y: k.H / 2, size: 150, color: "#fff" });`,
      ]);
      for (const [kind, whole, got] of [
        ["scatter", big, kinetic[0]],
        ["type", big, kinetic[1]],
        ["glitch", big, kinetic[2]],
        ["kicker", small, kicker],
        ["typewriter", typed, typewriter],
      ] as [string, Uint8Array, Uint8Array][]) {
        const ink = whole.filter((v) => v > 128).length;
        const off = whole.filter((v, i) => Math.abs(v - (got[i] as number)) > 128).length;
        expect(ink).toBeGreaterThan(500);
        expect({ kind, off: off / ink < 0.02 ? "a little" : off / ink }).toEqual({
          kind,
          off: "a little",
        });
      }
    },
    60_000,
  );

  test("Arabic comes on a word at a time, from the right", async () => {
    const at = (t: number) =>
      `kit(ctx, ${t}, k.m, THEMES.night).kicker({ text: "قمر جميل فوق النهر", at: 0, y: k.H / 2, size: 90, color: "#fff" });`;
    // The line at 0.05, 0.14, 0.22 and 5 s: one more of its four words each time.
    const seen = (await frames("words", [0.05, 0.14, 0.22, 5].map(at))) as Uint8Array[];
    const left = seen.map((f) =>
      f.reduce((min, v, i) => (v > 100 ? Math.min(min, i % W) : min), W),
    );
    expect(left).toEqual([...left].sort((a, b) => b - a));
    expect(new Set(left).size).toBe(4);
  }, 60_000);
});
