import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderHtml } from "../src/index.ts";
import { chrome } from "./find-chrome.ts";

const dir = mkdtempSync(join(tmpdir(), "page-setup-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const size = { width: 32, height: 32, fps: 10, duration: 0.8 };

function page(name: string, html: string): string {
  const path = join(dir, `${name}.html`);
  writeFileSync(path, `<!doctype html><body style="margin:0">${html}</body>`);
  return path;
}
/** How many frames of `video` are white in the middle, a frame a letter: `w`, or `.` for any other. */
const white = (video: string) => {
  const raw = Bun.spawnSync([
    ...["ffmpeg", "-v", "error", "-i", video, "-f", "rawvideo", "-pix_fmt", "gray", "-"],
  ]).stdout;
  return Array.from({ length: raw.length / 1024 }, (_, i) =>
    (raw[i * 1024 + 16 * 32 + 16] ?? 0) > 200 ? "w" : ".",
  ).join("");
};
/** Draws `path`: its frames, its sounds and its warnings. */
async function draw(path: string, more: object = {}) {
  const out = join(dir, "out.mp4");
  const warnings: string[] = [];
  let audio: unknown;
  await renderHtml(path, {
    ...{ ...size, chrome: chrome(), out, ...more },
    onLoad: (p) => {
      audio = p.audio;
    },
    onWarning: (w) => warnings.push(w),
  });
  return { shown: white(out), audio, warnings };
}

/** What a page does once it has waited: a square that grows, so it moves, and a sound. */
const paint = (set = "mockingbird.draw") => `
  const c = document.body.appendChild(document.createElement("canvas")); c.width = c.height = 32; const x = c.getContext("2d");
  mockingbird.audio = ["a.wav"];
  ${set} = (t) => { x.fillStyle = "#fff"; x.fillRect(0, 0, 20 + t * 10, 32); };`;
const wait = (ms: number) => `await new Promise((r) => setTimeout(r, ${ms}));`;

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("a page's setup (#985)", () => {
  const module = (code: string) => `<script type="module">${code}</script>`;
  test.each([
    [
      "in mockingbird.ready",
      () => `<script>mockingbird.ready = (async () => { ${wait(1000)} ${paint()} })();</script>`,
    ],
    ["with a module's own await", () => module(wait(1000) + paint())],
    ["in an async function", () => `<script>(async () => { ${wait(300)} ${paint()} })();</script>`],
    [
      "in a file beside it",
      () => {
        writeFileSync(join(dir, "main.js"), wait(300) + paint());
        return `<script type="module" src="main.js"></script>`;
      },
    ],
    [
      "in a file that one imports, by another name",
      () => {
        const code = `const { mockingbird: mb } = window; ${wait(300)} ${paint("mb.draw")}`;
        writeFileSync(join(dir, "slow.js"), code);
        writeFileSync(join(dir, "imports.js"), `import("./slow.js");`);
        return `<script type="module" src="imports.js"></script>`;
      },
    ],
    [
      "in the callback of a loader",
      () => {
        writeFileSync(join(dir, "model.json"), JSON.stringify(Array(200_000).fill(0.123456789)));
        return `<script>
          const loader = { load: (url, done) => { fetch(url).then((r) => r.json()).then((m) => setTimeout(done, 400, m)); } };
          loader.load("model.json", (model) => { ${paint()} });</script>`;
      },
    ],
    [
      "in a request's callback",
      () => `<script>const r = new XMLHttpRequest(); r.open("GET", "model.json");
        r.onload = () => { ${paint()} }; setTimeout(() => r.send(), 200);</script>`,
    ],
    [
      "once a worker answers",
      () => {
        const busy = `onmessage = (e) => { if (e.data) { const end = Date.now() + 800; while (Date.now() < end); postMessage(1); } };`;
        writeFileSync(join(dir, "decoder.js"), busy);
        return `<script>const w = new Worker("decoder.js"); w.postMessage(0); w.postMessage(1);
          w.onmessage = () => { ${paint()} };</script>`;
      },
    ],
    [
      "after a string that looks like a comment",
      () => module(`const p = "img//t/*.png"; ${wait(300)} ${paint()}`),
    ],
  ])(
    "slow, %s: drawn from the first frame, with its sound",
    async (name, html) => {
      const got = await draw(page(name, html()));
      expect(got).toEqual({ shown: "wwwwwwww", audio: ["a.wav"], warnings: [] });
    },
    60_000,
  );

  test("a draw that comes after the first frame fails, and says what to write", async () => {
    // An animation frame is the first frame, so what one starts can't be waited for.
    const html = `<script>requestAnimationFrame(async () => { ${wait(400)} ${paint()} });</script>`;
    await expect(draw(page("late", html), { duration: 60 })).rejects.toThrow(
      /set mockingbird\.draw after .* mockingbird\.ready = /,
    );
  }, 60_000);

  test("a clip that ends before it's drawn warns that it never moved", async () => {
    const html = module(wait(20_000) + paint());
    const { shown, warnings } = await draw(page("ended", html));
    expect(shown).toBe("........");
    expect(warnings).toEqual([expect.stringContaining("the page never moved")]);
    // One without a script is a still, and one with an animation moves.
    const box = `<div style="height:32px;background:#fff"></div>`;
    expect((await draw(page("still", box))).warnings).toEqual([]);
    const css = `<style>div{animation:a 1s}@keyframes a{to{transform:scale(.2)}}</style><script>let n = 0;</script>`;
    expect((await draw(page("css", box + css))).warnings).toEqual([]);
  }, 60_000);

  test("a page that sets draw from an animation frame still works", async () => {
    const html = `<script>requestAnimationFrame(() => requestAnimationFrame(() => { ${paint(`mockingbird["draw"]`)} }));</script>`;
    const { shown, warnings } = await draw(page("raf", html));
    expect(shown).toBe(".wwwwwww");
    expect(warnings).toEqual([expect.stringContaining("mockingbird.audio after its first frame")]);
  }, 60_000);

  test("a draw set in the first animation frame draws that frame", async () => {
    const html = `<script>requestAnimationFrame(() => { ${paint()} });</script>`;
    expect((await draw(page("in a frame", html))).shown).toBe("wwwwwwww");
  }, 60_000);

  test.each([
    [
      "a comment",
      `// no mockingbird.draw = needed\n/* or mockingbird.draw = (t) => {} */ await 0;`,
    ],
    ["a branch not taken", `if (mockingbird.width > 9999) mockingbird.draw = () => {};`],
    [
      "a branch not taken, with a frame loop",
      `const loop = () => requestAnimationFrame(loop); loop(); if (mockingbird.width > 9999) mockingbird.draw = () => {};`,
    ],
    ["nothing, with an interval", `setInterval(() => {}, 50);`],
    ["nothing, with a timer far off", `setTimeout(() => {}, 60_000);`],
    ["another object", `const ball = {}; ball.draw = () => {};`],
  ])(
    "a page that sets no draw, and names it in %s, starts at once",
    async (name, script) => {
      const css = `<style>div{height:32px;background:#fff;animation:a 1s}@keyframes a{to{transform:scale(.2)}}</style><div></div>`;
      const waited: number[] = [];
      // What the wait adds, against the same page with no script.
      for (const html of [css, `${css}<script type="module">${script}</script>`]) {
        const from = performance.now();
        expect((await draw(page(name, html))).warnings).toEqual([]);
        waited.push(performance.now() - from);
      }
      expect((waited[1] as number) - (waited[0] as number)).toBeLessThan(1500);
    },
    60_000,
  );

  test("a page that moves only in what a trim cut off isn't said to be still", async () => {
    const css = `<style>div{height:32px;background:#fff;animation:a .3s both}@keyframes a{from{transform:scale(.2)}}</style><div></div><script>let n = 0;</script>`;
    expect((await draw(page("trimmed", css), { start: 0.5 })).warnings).toEqual([]);
  }, 60_000);

  test("a missing picture that a script asked for is named", async () => {
    const html = `<script>const i = new Image(); i.onerror = () => { ${paint()} }; i.src = "gone.png";</script>`;
    const { shown, warnings } = await draw(page("picture", html));
    expect(shown).toBe("wwwwwwww");
    expect(warnings).toEqual([expect.stringMatching(/couldn't load file:.*gone\.png/)]);
  }, 60_000);

  test("a ready that fails gives its reason", async () => {
    const html = `<script>mockingbird.ready = Promise.reject(new Error("no model here"));</script>`;
    await expect(draw(page("failed", html))).rejects.toThrow(
      "mockingbird.ready failed: no model here",
    );
  }, 60_000);

  test("everyFrame is read after ready, and one that can't be used warns", async () => {
    const html = (first: string, after = "", inDraw = "") =>
      `<script>${first}; mockingbird.ready = (async () => { ${wait(50)} ${after}; let n = 0;
        const c = document.body.appendChild(document.createElement("canvas")); const x = c.getContext("2d");
        mockingbird.draw = () => { ${inDraw}; n++; x.fillStyle = n === mockingbird.frame + 1 ? "#fff" : "#000"; x.fillRect(0, 0, 32, 32); }; })();</script>`;
    // Drawn only where it's captured, by two tabs, a page has drawn fewer times than its frame.
    const { shown } = await draw(page("read", html("", "mockingbird.everyFrame = false")), {
      tabs: 2,
    });
    expect(shown).toBe("w.......");
    const said = async (name: string, ...how: [string, string?, string?]) =>
      (await draw(page(name, html(...how)), { tabs: 2 })).warnings;
    expect(await said("one", "mockingbird.everyFrame = 1")).toEqual([
      expect.stringContaining("everyFrame has to be true or false, so 1 was ignored"),
    ]);
    expect(await said("in draw", "", "", "mockingbird.everyFrame = false")).toEqual([
      expect.stringContaining("the page set mockingbird.everyFrame after its first frame"),
    ]);
  }, 60_000);

  test("what a page writes to console.error is a warning, once, and the rest of its console isn't", async () => {
    const html = `<script>console.warn("slow"); ${paint()} const draw = mockingbird.draw;
      mockingbird.draw = (t) => { draw(t); console.error("couldn't read", "scene.glb"); console.log("frame"); };</script>`;
    expect((await draw(page("console", html))).warnings).toEqual([
      "the page's console says: couldn't read scene.glb",
    ]);
  }, 60_000);

  test("a hint about a 2D canvas's speed isn't a warning", async () => {
    const html = `<script>${paint()} const draw = mockingbird.draw; mockingbird.draw = (t) => { for (let i = 0; i < 5; i++) x.getImageData(0, 0, 9, 9); draw(t); };</script>`;
    expect((await draw(page("hint", html))).warnings).toEqual([]);
  }, 60_000);
});
