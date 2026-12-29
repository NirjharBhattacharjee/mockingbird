import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Project } from "../../../packages/timeline/src/index.ts";
import { buildPage, dockShows, launch, type Page, removeDir, rendered } from "./browser.ts";
import { ffmpeg } from "./pixels.ts";

/**
 * A clip, a cut or a word pressed shows its own clip, never the one beside it (#1145): real
 * renders of clips that start between frames, one colour each, and the colour the player shows.
 */

const COLOURS = ["ff0000", "00ff00", "0000ff", "ffff00", "00ffff", "ff00ff", "ffffff"];
const LENGTHS = [1.013, 0.771, 0.529, 1.137, 0.683, 0.913, 1.021];
const RATES = { "24": 24, "29.97": 30000 / 1001, "30": 30, "60": 60 };

const root = mkdtempSync(join(tmpdir(), "web-right-clip-"));
const footage = join(root, "projects", "Colours", "footage");
/** Two words a clip, 10 ms from its start and its end: `a0` and `b0` in the first. */
const heard = (path: string) => {
  const i = Number(path.match(/(\d)\.mp4$/)?.[1]);
  const word = (w: string, at: number) => ({
    word: ` ${w}${i}`,
    start: at - 0.005,
    end: at + 0.005,
  });
  return [word("a", 1.01), word("b", 1 + (LENGTHS[i] as number) - 0.01)];
};

const CLIPS = `[...document.querySelectorAll('[data-row="Clips"] [data-bar]')]`;

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the clip pressed is the one shown", () => {
  let chrome: Awaited<ReturnType<typeof launch>>;
  let server: { url: string; stop: () => Promise<void> | void };
  let page: Page;
  let file: string;
  const saved = process.env.MOCKINGBIRD_PROJECTS;

  beforeAll(async () => {
    process.env.MOCKINGBIRD_PROJECTS = join(root, "projects");
    const { startServer } = await import("../../daemon/src/workspace/server.ts");
    const { scripted } = await import("../../../packages/agents/src/index.ts");
    const { edit, load, wordList } = await import("../../../packages/timeline/src/index.ts");
    server = await startServer({
      home: join(root, "home"),
      agents: [scripted()],
      page: buildPage(),
      draft: () => ({ done: Promise.resolve(), stop() {} }),
      ask: async ({ args }) =>
        wordList(load(args.project as string).project, args.project as string, heard),
    });
    chrome = await launch();
    page = await chrome.open("about:blank");
    await page.view({ width: 1440, height: 900 });
    await page.goto(server.url);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    await page.click("New project");
    await page.type('[role="dialog"] input', "Colours");
    await page.click("Create", '[role="dialog"] button');
    await page.until(`document.body.innerText.includes("Nothing is on the timeline yet.")`);
    mkdirSync(footage, { recursive: true });
    for (const [i, c] of COLOURS.entries()) {
      const source = `color=0x${c}:size=320x180:rate=60:duration=4`;
      ffmpeg(...["-f", "lavfi", "-i", source, "-pix_fmt", "yuv420p", join(footage, `${i}.mp4`)]);
    }
    const threads = join(root, "home", "threads");
    const [found] = new Bun.Glob("**/videos/*/project.json").scanSync(threads);
    file = join(threads, found ?? "");
    edit(file, [
      ...LENGTHS.map((l, i) => ({
        ...{ op: "add" as const, type: "clip" as const, path: `../../footage/${i}.mp4` },
        ...{ from: 1, to: 1 + l },
      })),
      { op: "set", captions: { perCue: 1 } },
    ]);
  }, 120_000);
  afterAll(async () => {
    try {
      await chrome?.close();
      await server?.stop();
    } finally {
      if (saved === undefined) delete process.env.MOCKINGBIRD_PROJECTS;
      else process.env.MOCKINGBIRD_PROJECTS = saved;
      await removeDir(root);
    }
  });

  /** The video at `fps`, rendered, and the page opened on it. Without its captions, which Whisper would be asked for. */
  const open = async (fps: number, width: number) => {
    const { edit, load } = await import("../../../packages/timeline/src/index.ts");
    const { renderProject } = await import("../../daemon/src/render/project.ts");
    edit(file, [{ op: "set", fps }]);
    const dir = dirname(file);
    for (const f of readdirSync(dir)) if (f.endsWith(".mp4")) rmSync(join(dir, f));
    const plain = join(dir, "plain.json");
    const { captions: _, ...rest } = load(file).project as Project;
    writeFileSync(plain, JSON.stringify(rest));
    await renderProject(plain, () => {}, join(dir, `${dir.split(/[\\/]/).at(-1)}-render-1.mp4`));
    rmSync(plain);
    await page.view({ width, height: 900 });
    await page.eval("window.old = true; location.reload()");
    await page.until(`!window.old && document.documentElement.dataset.ready === "true"`);
    // The dock is kept on the tab the test before left it on.
    if (width >= 1024) await dockShows(page, "Timeline");
  };

  /**
   * The clip whose colour the player shows, once the seek has landed. On Linux in CI one read got
   * the frame of the seek before, so a colour that isn't clip `want`'s is read again for two
   * seconds: the page seeks once a press, and one that was lost or wrong still is after that.
   */
  const shown = async (want: number) => {
    const read = () =>
      page.eval<number[]>(`(async () => {
        const v = document.querySelector("video");
        const tick = () => new Promise((r) => setTimeout(r, 20));
        do await tick(); while (v.seeking || v.readyState < 2);
        const c = document.createElement("canvas");
        c.width = c.height = 1;
        const x = c.getContext("2d");
        x.drawImage(v, 0, 0, 1, 1);
        return [...x.getImageData(0, 0, 1, 1).data].slice(0, 3);
      })()`);
    for (const end = Date.now() + 2000; ; ) {
      const got = COLOURS.indexOf((await read()).map((n) => (n > 127 ? "ff" : "00")).join(""));
      if (got === want) return got;
      if (Date.now() < end) continue;
      const at = await page.eval<number>(`document.querySelector("video").currentTime`);
      console.error(`Clip ${want} was pressed, clip ${got} shows, and the player is at ${at} s.`);
      return got;
    }
  };

  /** The clip the Colour tab says it's on, once the page has drawn the seek. */
  const graded = () =>
    page.eval<string>(`(async () => {
      for (let n = 0; n < 3; n++) await new Promise(requestAnimationFrame);
      return [...document.querySelectorAll("h3")].find((h) => h.textContent.startsWith("Colour of"))?.textContent;
    })()`);

  const each = LENGTHS.map((_, i) => i);
  /** What shows after each clip is pressed by the keyboard, at its first pixel and at its last. */
  const pressed = async () => {
    const got: Record<string, number[]> = { key: [], first: [], last: [] };
    for (const i of each) {
      // From another clip each time, so a press that did nothing isn't right by chance.
      const away = `document.querySelector("video").currentTime = ${i ? 0.1 : 3};`;
      for (const [how, x] of [
        ["key", undefined],
        ["first", "b.left + 0.5"],
        ["last", "b.right - 0.5"],
      ] as const) {
        await page.eval(`(() => {
          ${away}
          const el = ${CLIPS}[${i}];
          const b = el.getBoundingClientRect();
          if (!b.width) throw new Error("the timeline isn't on screen");
          el.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: ${x ? 1 : 0}, clientX: ${x ?? 0} }));
        })()`);
        got[how]?.push(await shown(i));
      }
    }
    return got;
  };

  for (const [name, fps] of Object.entries(RATES)) {
    test(`at ${name} frames a second`, async () => {
      await open(fps, 1440);
      await page.until(`${CLIPS}.length === ${LENGTHS.length} && ${rendered("")}`, 20_000);
      expect(await pressed()).toEqual({ key: each, first: each, last: each });

      // The captions' words, each said beside a cut.
      await page.eval(`document.querySelector('[data-row="Captions"] button').click()`);
      await page.until(`document.querySelector('[data-word="b6"]')`);
      const said: number[] = [];
      for (const i of each) {
        for (const w of ["a", "b"]) {
          await page.eval(`document.querySelector("video").currentTime = ${i ? 0.1 : 3}`);
          await page.eval(`document.querySelector('[data-word="${w}${i}"]').click()`);
          said.push(await shown(i));
        }
      }
      expect(said).toEqual(each.flatMap((i) => [i, i]));

      // The colour tab's strip.
      await dockShows(page, "Colour");
      await page.until(`document.querySelectorAll('[aria-label="Clips"] button').length === 7`);
      const strip: [number, string][] = [];
      for (const i of each) {
        await page.eval(`document.querySelector("video").currentTime = ${i ? 0.1 : 3}`);
        await page.eval(`document.querySelectorAll('[aria-label="Clips"] button')[${i}].click()`);
        strip.push([await shown(i), await graded()]);
      }
      expect(strip).toEqual(each.map((i) => [i, `Colour of ${i}`]));
    }, 120_000);
  }

  // Lengths that put cuts both a frame before their times and a frame after, so a short clip shows
  // before its own start, or still shows past the next one's.
  test("a clip of one frame, and Colour grades the one pressed", async () => {
    const { edit } = await import("../../../packages/timeline/src/index.ts");
    const short = [1.065, 0.633, 0.975, 0.044, 0.477, 1.017, 1.025];
    const trims = (to: number[]) =>
      edit(
        file,
        to.map((l, i) => ({ op: "trim", id: `c${i + 1}`, to: 1 + l })),
      );
    trims(short);
    try {
      await open(24, 1440);
      await page.until(`${CLIPS}.length === ${short.length} && ${rendered("")}`, 20_000);
      expect(await pressed()).toEqual({ key: each, first: each, last: each });
      await dockShows(page, "Colour");
      await page.until(`document.querySelectorAll('[aria-label="Clips"] button').length === 7`);
      for (const how of [`${CLIPS}`, `document.querySelectorAll('[aria-label="Clips"] button')`]) {
        const got: [number, string][] = [];
        for (const i of each) {
          await page.eval(`document.querySelector("video").currentTime = ${i ? 0.1 : 1.6}`);
          await page.eval(`${how}[${i}].click()`);
          got.push([await shown(i), await graded()]);
        }
        expect(got).toEqual(each.map((i) => [i, `Colour of ${i}`]));
      }
    } finally {
      trims(LENGTHS);
    }
  }, 120_000);

  test("on a phone's screen", async () => {
    await open(30, 390);
    await page.click("Tabs", "header button");
    await page.until(`${CLIPS}.length === ${LENGTHS.length} && ${rendered("")}`, 20_000);
    expect(await pressed()).toEqual({ key: each, first: each, last: each });
  }, 120_000);
});
