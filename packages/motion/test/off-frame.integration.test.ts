import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderHtml } from "../src/index.ts";
import { chrome } from "./find-chrome.ts";

const dir = mkdtempSync(join(tmpdir(), "off-frame-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const FONT =
  "@font-face { font-family: T; src: local('Helvetica'), local('Arial'), local('DejaVu Sans'), local('Liberation Sans'); }";
/** What the render of a 320x180 page of 1.5 s says about text off the frame. */
async function said(
  body: string,
  more: object = {},
  which = /runs off the frame/,
): Promise<string[]> {
  const page = join(dir, "page.html");
  writeFileSync(
    page,
    `<!doctype html><style>${FONT} body { margin: 0; font: 40px T; } p { margin: 0; position: absolute; white-space: nowrap; }</style><body>${body}</body>`,
  );
  const warnings: string[] = [];
  await renderHtml(page, {
    ...{ width: 320, height: 180, fps: 20, duration: 1.5 },
    ...{ chrome: chrome(), out: join(dir, "out.mp4"), onWarning: (w: string) => warnings.push(w) },
    ...more,
  });
  return warnings.filter((w) => which.test(w));
}
/** A page that runs \`code\` for each frame, with a canvas's context \`x\`, cleared, and the time \`t\`. */
const canvas = (code: string, before = "") =>
  `<canvas width="320" height="180" style="position:absolute;left:0;top:0"></canvas><script>
    const x = document.querySelector("canvas").getContext("2d");
    ${before}
    mockingbird.draw = (t) => { x.reset(); x.fillStyle = "#fff"; x.font = "40px T"; ${code} };
  </script>`;
const LONG = "A very tall title indeed";

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("text off the frame (#1124)", () => {
  test("a cut title is named once, with its side and its second", async () => {
    const named = [
      `Text runs off the frame: "${LONG}" (right, from 0.0 s). If that's meant, leave it.`,
    ];
    expect(await said(canvas(`x.fillText("${LONG}", 20, 90);`))).toEqual(named);
    expect(await said(`<p style="left:20px;top:60px">${LONG}</p>`)).toEqual(named);
    // One tab draws each frame, and none of them sees all.
    const once = canvas(`x.fillText("${LONG}", 20, 90);`, "mockingbird.everyFrame = false;");
    expect((await said(once))[0]).toContain(`"${LONG}" (right, from`);
  }, 60_000);

  test.each([
    ["fits", canvas(`x.fillText("Fits", 20, 90);`)],
    ["fits, as HTML at the very top", `<p style="left:0;top:0">Fits</p>`],
    ["slides in", canvas(`x.fillText("Slides", 330 - 300 * (1 - (1 - Math.min(1, t)) ** 3), 90);`)],
    [
      "slides in, by CSS",
      `<style>@keyframes i { from { left: -200px } }</style><p style="left:20px;top:60px;animation:i .8s ease-out both">Slides</p>`,
    ],
    ["slides out", canvas(`x.fillText("Slides", 20 + 400 * Math.max(0, t - 0.7) ** 2, 90);`)],
    ["runs by as a ticker", canvas(`x.fillText("${LONG} ${LONG}", 300 - 200 * t, 90);`)],
    [
      "is out of sight",
      canvas(`x.fillText("Off", 900, 90);`).concat('<p style="left:-900px;top:0">No</p>'),
    ],
    ["can't be seen", canvas(`x.globalAlpha = 0.01; x.fillText("${LONG}", 20, 90);`)],
    [
      "is cut by its own box",
      `<div style="position:absolute;left:20px;top:20px;width:100px;height:60px;overflow:hidden">${LONG.replaceAll(" ", "&nbsp;")}</div>`,
    ],
  ])(
    "one that %s isn't named",
    async (_, body) => {
      expect(await said(body)).toEqual([]);
    },
    60_000,
  );

  test("one that slides in and stays cut is named from when it stops", async () => {
    const [w] = await said(canvas(`x.fillText("Slides", 330 - 90 * Math.min(1, t / 0.5), 90);`));
    expect(w).toMatch(/"Slides" \(right, from 0\.[56] s\)/);
  }, 60_000);

  test("letters drawn one by one, outlined, and on a layer are one text", async () => {
    const each = `let at = 20; for (const c of "${LONG}") { y.fillText(c, at, 90); y.strokeText(c, at, 90); at += y.measureText(c).width; }`;
    const layer = `const l = new OffscreenCanvas(320, 180); const y = l.getContext("2d"); y.font = "40px T"; y.fillStyle = "#fff";`;
    // The layer is as wide as the frame, and drawn on it 30 to the right.
    expect(
      (await said(canvas(`y.clearRect(0, 0, 320, 180); ${each} x.drawImage(l, 30, 0);`, layer)))[0],
    ).toContain(`"${LONG}" (right`);
  }, 60_000);

  test.each(["left", "center", "right"])(
    "a thin letter's own room isn't a space: drawn one by one, from the %s (#1305)",
    async (align) => {
      const from = { left: "0", center: "w / 2", right: "w" }[align];
      // The frame cuts its last letter in half.
      const each = `x.font = "24px Menlo, 'DejaVu Sans Mono', monospace"; x.textAlign = "${align}"; const w = x.measureText("d").width;
        [..."Not ill, indeed"].forEach((c, i) => x.fillText(c, 320 - (14.5 - i) * w + ${from}, 90));`;
      expect((await said(canvas(each)))[0]).toContain('"indeed" (right');
    },
    60_000,
  );

  test("a canvas drawn onto its own glow and back, over and over, is one text", async () => {
    const glow = `x.fillText("${LONG}", 20, 90); for (let i = 0; i < 40; i++) { y.drawImage(x.canvas, 0, 0); x.drawImage(l, 0, 0); }`;
    const w = await said(
      canvas(glow, `const l = new OffscreenCanvas(320, 180); const y = l.getContext("2d");`),
    );
    expect(w).toEqual([
      `Text runs off the frame: "${LONG}" (right, from 0.0 s). If that's meant, leave it.`,
    ]);
  }, 60_000);

  test("one that was whole and comes back cut isn't named, and a counter is named once", async () => {
    const back = `if (t < 0.4) x.fillText("Fits", 20, 90); if (t > 0.7) x.fillText("Fits", 290, 90);`;
    expect(await said(canvas(back))).toEqual([]);
    const count = await said(
      canvas(`x.fillText((t < 0.7 ? 95 : 1205).toLocaleString("en") + " people here", 60, 90);`),
    );
    expect(count).toEqual([
      `Text runs off the frame: "95 people here" (right, from 0.0 s). If that's meant, leave it.`,
    ]);
  }, 60_000);

  test("a big number that's cut is named, whatever fitted before it", async () => {
    const grow = `x.fillText(t < 0.6 ? "7" : "$1,234,567,890", 150, 90);`;
    expect((await said(canvas(grow)))[0]).toContain('"$1,234,567,890" (right, from 0.6');
    // Cut small, whole, then cut big.
    const between = `x.fillText(t < 0.4 ? "12" : t < 0.8 ? "345" : "$1,234,567,890", t < 0.4 ? 300 : 150, 90);`;
    expect((await said(canvas(between)))[0]).toContain('"$1,234,567,890" (right');
  }, 60_000);

  test("a page with too many texts says it wasn't checked, once", async () => {
    const busy = canvas(`for (let i = 0; i < 1100; i++) x.fillText("w" + i, i % 300, 90);`);
    const notes = await said(busy, {}, /too many texts/);
    expect(notes).toEqual([
      "This page has too many texts to check for ones that run off the frame.",
    ]);
    expect(await said(canvas(`x.fillText("Fits", 20, 90);`), {}, /too many texts/)).toEqual([]);
  }, 60_000);

  test("marks that turn text around aren't in the answer", async () => {
    const w = await said(
      canvas(`x.fillText("\\u202eA very\\u00a0tall title\\u2069 indeed", 20, 90);`),
    );
    expect(w[0]).toContain(`"A very tall title indeed" (`);
  }, 60_000);

  // Counted, not timed: comparing two texts calls Math.abs, and noting one reads the canvas's transform.
  const COUNTED = `let calls = 0;
    const { abs } = Math;
    Math.abs = (v) => (calls++, abs(v));
    for (const { prototype: P } of [CanvasRenderingContext2D, OffscreenCanvasRenderingContext2D]) {
      const { getTransform } = P;
      P.getTransform = function () { calls++; return getTransform.call(this); };
    }`;
  const LAYER = `const l = new OffscreenCanvas(320, 180), y = l.getContext("2d");`;
  test.each([
    ["on a layer", 8000, LAYER, "", "x.drawImage(l, 0, 0);"],
    ["on a layer, fewer", 1500, LAYER, "", "x.drawImage(l, 0, 0);"],
    ["on a new layer each frame", 1500, "", LAYER, "x.drawImage(l, 0, 0);"],
    ["straight on the canvas", 8000, "const y = x;", "", ""],
  ])(
    "letters by the thousand %s take little work",
    async (_, letters, once, each, after) => {
      const rain = `${each} y.font = "8px T"; y.clearRect(0, 0, 320, 180);
      for (let i = 0; i < ${letters}; i++) y.fillText(i % 10, (i % 100) * 4, i / 40);
      ${after} if (t > 1.44) throw new Error("calls " + calls);`;
      const e = await said(canvas(rain, once + COUNTED), { tabs: 1 }).catch(String);
      const calls = Number(/calls (\d+)/.exec(String(e))?.[1]);
      expect(calls).toBeGreaterThan(0);
      expect(calls).toBeLessThan(1_000_000);
    },
    60_000,
  );

  test("a page with no script, and one drawn once as it loads, are looked at too", async () => {
    const drawn = `<canvas width="320" height="180"></canvas><script>const x = document.querySelector("canvas").getContext("2d"); x.font = "40px T"; x.fillText("${LONG}", 20, 90);</script>`;
    expect((await said(drawn))[0]).toContain(LONG);
  }, 60_000);
});
