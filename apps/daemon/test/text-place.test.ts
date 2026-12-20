import { afterEach, describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { captionStyle } from "@mockingbird/captions";
import { compile, edit, load } from "@mockingbird/timeline";
import { captionFontWarning, projectFonts, unloaded } from "../src/captions/burn.ts";
import { lookCaptions } from "../src/captions/style.ts";
import { mcpTools } from "../src/mcp/tools.ts";

/** A text placed anywhere, with its own size and font, drawn by render (#396). */

const saved = { home: process.env.MOCKINGBIRD_HOME, chrome: process.env.MOCKINGBIRD_CHROME };
const dirs: string[] = [];
afterEach(() => {
  for (const [k, v] of [
    ["MOCKINGBIRD_HOME", saved.home],
    ["MOCKINGBIRD_CHROME", saved.chrome],
  ] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** A project folder with `fonts` in its library, in a home of its own, and its video's project file. */
function project(fonts: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "mb-text-place-"));
  dirs.push(dir);
  process.env.MOCKINGBIRD_HOME = join(dir, "home");
  mkdirSync(join(dir, "home"));
  mkdirSync(join(dir, "film", "assets", "fonts"), { recursive: true });
  for (const [name, from] of Object.entries(fonts)) {
    if (from) copyFileSync(from, join(dir, "film", "assets", "fonts", name));
    else writeFileSync(join(dir, "film", "assets", "fonts", name), "");
  }
  return { dir, file: join(dir, "film", "videos", "talk", "project.json") };
}

test("render finds each font, and one that has gone is a warning, never a failure", () => {
  const { dir, file } = project({ "Brand Sans.ttf": "", "Poster.otf": "" });
  // Any program stands in for Chrome: without one nothing is drawn and nothing is warned about.
  process.env.MOCKINGBIRD_CHROME = process.execPath;
  const title = { op: "add", type: "text", text: "Hello", from: 0, to: 1 };
  edit(file, [
    { op: "add", type: "clip", path: "a.mp4", from: 0, to: 4 },
    { ...title, font: "brand sans", x: 0.2, size: 2 },
    { ...title, font: "Poster" },
    { ...title, font: "Anton" },
    title,
    { op: "set", captions: { style: { preset: "creator", font: "Poster" } } },
  ]);
  const fonts = join(dir, "film", "assets", "fonts");
  const cut = () => compile(load(file).project, join(file, ".."));

  const all = projectFonts(file, cut());
  // A library font comes with its file, under a family no pinned font has.
  expect(all.texts[0]).toMatchObject({
    font: "Brand Sans.ttf",
    fontFile: join(fonts, "Brand Sans.ttf"),
    x: 0.2,
    size: 2,
  });
  expect(all.style).toMatchObject({ font: "Poster.otf", fontFile: join(fonts, "Poster.otf") });
  // A text that says nothing is passed on untouched.
  expect(all.texts[3]).toEqual({ text: "Hello", from: 0, to: 1 });
  // This home has no fonts pulled, so the pinned one is drawn in the captions' font.
  expect(all.texts[2]?.font).toBeUndefined();
  expect(all.warning).toBe(
    ". Warning: the font Anton isn't downloaded, so the text set in it is drawn in the captions' font; run `mockingbird models pull chrome`",
  );

  rmSync(join(fonts, "Poster.otf"));
  const gone = projectFonts(file, cut());
  expect(gone.texts[1]).toEqual({ text: "Hello", from: 0, to: 1 });
  expect(gone.texts[0]?.fontFile).toBe(join(fonts, "Brand Sans.ttf"));
  // The captions fall back to their style's own font, with the rest of the style kept.
  expect(gone.style).toMatchObject({ font: "Montserrat", upper: true });
  expect(gone.style.fontFile).toBeUndefined();
  expect(gone.warning).toContain(
    ". Warning: the captions' font, Poster, isn't in the project's assets/fonts any more, so they're drawn in their style's own font",
  );
  expect(gone.warning).toContain(
    ". Warning: the font Poster isn't in the project's assets/fonts any more, so the text set in it is drawn in the captions' font",
  );

  // With no Chrome render already says nothing was drawn.
  process.env.MOCKINGBIRD_CHROME = join(dir, "no-chrome");
  expect(projectFonts(file, cut()).warning).toBe("");
});

test("a font file Chrome couldn't read is named in render's result", () => {
  expect(unloaded({ files: [], unloaded: [] })).toBe("");
  expect(unloaded({ error: "no Chrome" })).toBe("");
  expect(unloaded({ files: [], unloaded: ["Broken.ttf"] })).toBe(
    ". Warning: Chrome couldn't load the font Broken.ttf, so what's set in it is drawn in the next font it can use",
  );
});

/** Where the ink is in a stretch of a video's frame at `at` seconds: the box round what's nearly white. */
function white(video: string, at: number, rows: [number, number], size: [number, number]) {
  const [width, height] = size;
  const raw = Bun.spawnSync([
    ...["ffmpeg", "-loglevel", "error", "-ss", String(at), "-i", video],
    ...["-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "gray", "-"],
  ]).stdout;
  let [left, right, top, bottom] = [width, -1, height, -1];
  for (let y = Math.round(rows[0] * height); y < rows[1] * height; y++) {
    for (let x = 0; x < width; x++) {
      if ((raw[y * width + x] ?? 0) < 235) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  return { middle: (left + right) / 2 / width, tall: bottom - top + 1, wide: right - left + 1 };
}

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("a placed text (integration)", () => {
  test("render draws a text where it's put, bigger, and in a font from the project's library", async () => {
    // The real Chrome and fonts, in a home of its own so the user's cache and data are never touched.
    const real = saved.home ?? join(homedir(), ".mockingbird");
    const { dir, file } = project({ "Poster.ttf": join(real, "fonts", "Bangers-Regular.ttf") });
    for (const d of ["bin", "fonts"]) symlinkSync(join(real, d), join(dir, "home", d));
    mkdirSync(join(dir, "film", "footage"));
    // A dark, plain picture, so the only white in a frame is the text.
    Bun.spawnSync([
      ...[
        "ffmpeg",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=c=0x203040:s=360x640:r=30:d=4",
      ],
      ...["-f", "lavfi", "-i", "sine=frequency=440:duration=4"],
      ...["-shortest", "-pix_fmt", "yuv420p", join(dir, "film", "footage", "plain.mp4")],
    ]);
    const tool = (name: string) =>
      mcpTools(
        async () => ({}),
        () => {},
      ).find((t) => t.name === name) as { run: (a: Record<string, unknown>) => Promise<string> };
    const stills = process.env.MOCKINGBIRD_STILLS;
    const keep = (video: string, at: number, name: string) => {
      if (!stills) return;
      mkdirSync(stills, { recursive: true });
      Bun.spawnSync([
        ...["ffmpeg", "-loglevel", "error", "-y", "-ss", String(at), "-i", video],
        ...["-frames:v", "1", join(stills, name)],
      ]);
    };
    const text = { op: "add", type: "text", text: "Hello" };
    await tool("edit").run({
      project: file,
      ops: [
        { op: "add", type: "clip", path: "../../footage/plain.mp4", from: 0, to: 4 },
        { ...text, from: 0, to: 2 },
        { ...text, from: 2, to: 4 },
        { op: "set", captions: null },
        { op: "set", look: { skipped: true } },
      ],
    });
    const size: [number, number] = [360, 640];
    const before = (await tool("render").run({ project: file })).split(" (")[0] as string;
    const plain = white(before, 1, [0.5, 0.9], size);
    expect(plain.middle).toBeCloseTo(0.5, 1);
    keep(before, 1, "text-before.png");

    // The first text to the top left and bigger, the second into the library's font.
    const outline = await tool("edit").run({
      project: file,
      ops: [
        { op: "set", id: "t1", x: 0.3, y: 0.15, size: 1.6 },
        { op: "set", id: "t2", font: "Poster" },
      ],
    });
    expect(outline).toContain('text "Hello" y 0.15 x 0.3 size 1.6');
    const made = await tool("render").run({ project: file });
    expect(made).not.toContain("Warning");
    const after = made.split(" (")[0] as string;
    const moved = white(after, 1, [0, 0.4], size);
    expect(moved.middle).toBeCloseTo(0.3, 1);
    expect(moved.tall / plain.tall).toBeCloseTo(1.6, 0);
    // Nothing is left where it was.
    expect(white(after, 1, [0.5, 0.9], size).wide).toBeLessThan(1);
    // In the library's font the same word is another shape, in the same place.
    const set = white(after, 3, [0.5, 0.9], size);
    expect(set.middle).toBeCloseTo(0.5, 1);
    expect(Math.abs(set.wide - plain.wide)).toBeGreaterThan(4);
    keep(after, 1, "text-placed.png");
    keep(after, 3, "text-library-font.png");

    // The font's file taken away: the render still comes out, in the captions' font, and says so.
    rmSync(join(dir, "film", "assets", "fonts", "Poster.ttf"));
    const lost = await tool("render").run({ project: file });
    expect(lost).toContain(
      "Warning: the font Poster isn't in the project's assets/fonts any more, so the text set in it is drawn in the captions' font",
    );
    expect(white(lost.split(" (")[0] as string, 3, [0.5, 0.9], size).wide).toBe(plain.wide);
  }, 240_000);
});

test("captions in a font that isn't downloaded are drawn anyway, with a warning (#276)", () => {
  const saved = { home: process.env.MOCKINGBIRD_HOME, chrome: process.env.MOCKINGBIRD_CHROME };
  process.env.MOCKINGBIRD_HOME = mkdtempSync(join(tmpdir(), "no-fonts-"));
  process.env.MOCKINGBIRD_CHROME = process.execPath;
  try {
    const style = captionStyle("creator");
    expect(captionFontWarning("1\n00:00:00,000 --> 00:00:01,000\nhi", style)).toMatch(
      /Montserrat, isn't downloaded.*models pull chrome/,
    );
    expect(captionFontWarning(undefined, style)).toBe("");
  } finally {
    for (const [k, v] of [
      ["MOCKINGBIRD_HOME", saved.home],
      ["MOCKINGBIRD_CHROME", saved.chrome],
    ] as const) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test("a caption style with a look takes that style's font and accent (#276)", () => {
  // art-deco's title is Montserrat, a caption font; its accent is gold.
  expect(lookCaptions({ look: "art-deco", preset: "creator" })).toMatchObject({
    preset: "creator",
    font: "Montserrat",
    active: expect.stringMatching(/^#[0-9a-f]{6}$/),
  });
  // A field given still wins.
  expect(lookCaptions({ look: "art-deco", font: "Anton" })).toMatchObject({ font: "Anton" });
  expect(() => lookCaptions({ look: "no-such-style" })).toThrow('no style "no-such-style"');
  // comic's accent is near black, which would vanish on the outline: the preset's stays.
  expect(lookCaptions({ look: "comic", preset: "creator" })).not.toHaveProperty("active");
  expect(lookCaptions("creator")).toBe("creator");
  // pill keeps its dark word and takes the accent behind it; subtitle lights nothing.
  const pill = lookCaptions({ look: "art-deco", preset: "pill" });
  expect(pill).toMatchObject({ pill: expect.stringMatching(/^#[0-9a-f]{6}$/) });
  expect(pill).not.toHaveProperty("active");
  expect(lookCaptions({ look: "art-deco", preset: "subtitle" })).not.toHaveProperty("active");
});
