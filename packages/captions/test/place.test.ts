import { describe, expect, test } from "bun:test";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  CAPTION_PRESETS,
  captionStyle,
  drawCaptions,
  findFont,
  fontChoices,
  type Line,
  libraryFace,
  libraryFonts,
  lineOf,
  linePage,
} from "../src/index.ts";

/** A text placed anywhere, with its own size and font, and the library's fonts (#396). */

const look = { side: 1080, height: 1920, style: CAPTION_PRESETS.classic, han: [], fonts: [] };

test("a text set as the captions are is its words alone, so it's drawn as it always was", () => {
  expect(lineOf({ text: "Hello" })).toBe("Hello");
  expect(lineOf({ text: "Hello", x: 0.5, size: 1 })).toBe("Hello");
  expect(linePage(lineOf({ text: "Hello", x: 0.5, size: 1 }), look)).toBe(linePage("Hello", look));
  expect(lineOf({ text: "Hello", x: 0.2 })).toEqual({ text: "Hello", x: 0.2 });
  expect(lineOf({ text: "Hello", font: "Anton" })).toMatchObject({ font: "Anton" });
});

test("the page a line is drawn from: centred as wide as the picture, or a block with its middle at x", () => {
  const plain = linePage("Hello", look);
  // 7.5% of a tall video's width, in the style's font, the whole width with its margins.
  expect(plain).toContain('font:700 81px/normal \\"Inter\\",\\"Noto Sans Bengali\\"');
  expect(plain).toContain("width:1080px;box-sizing:border-box;padding:");
  expect(plain).not.toContain("marginLeft");

  const placed = linePage({ text: "Hello", x: 0.25, size: 2, font: "Brand Sans.ttf" }, look);
  // Twice the letters, its own family before the style's, and no wider than its words.
  expect(placed).toContain('font:700 162px/normal \\"Brand Sans.ttf\\",\\"Inter\\",');
  expect(placed).toContain("width:max-content;max-width:");
  // Its middle a quarter of the way across, and never off either side.
  expect(placed).toContain("Math.max(0, Math.min(1080 - wide, 270 - wide / 2))");
  // Bigger alone stays centred, the way a caption is.
  const big = linePage({ text: "Hello", size: 2 }, look);
  expect(big).toContain("font:700 162px/normal");
  expect(big).toContain("width:1080px");
  expect(big).not.toContain("marginLeft");
});

test("a project's library is the nearest assets/fonts, and a font is found by its name", () => {
  const dir = mkdtempSync(join(tmpdir(), "captions-library-"));
  try {
    const fonts = join(dir, "assets", "fonts");
    mkdirSync(fonts, { recursive: true });
    for (const f of ["Brand Sans.ttf", "Poster.woff2", "Inter.otf", "notes.txt"]) {
      writeFileSync(join(fonts, f), "");
    }
    const file = join(dir, "videos", "talk", "project.json");
    const library = libraryFonts(file);
    expect(library.map((f) => f.name)).toEqual(["Brand Sans", "Inter", "Poster"]);
    // From the project's folder too, and not from anywhere above a stranger's file.
    expect(libraryFonts(join(dir, "project.json"))).toEqual(library);
    expect(libraryFonts(join(dir, "a", "b", "c", "d", "project.json"))).toEqual([]);

    expect(findFont("anton", library)).toEqual({ family: "Anton" });
    expect(findFont(" Brand Sans ", library)).toEqual({
      family: "Brand Sans.ttf",
      file: join(fonts, "Brand Sans.ttf"),
    });
    expect(findFont("poster.WOFF2", library)?.file).toBe(join(fonts, "Poster.woff2"));
    // A pinned family wins over a file of its name, so what's set in Inter draws as it did.
    expect(findFont("Inter", library)).toEqual({ family: "Inter" });
    expect(findFont("Futura", library)).toBeUndefined();
    expect(findFont("Brand Sans")).toBeUndefined();
    expect(fontChoices(library)).toEndWith(
      "Charis SIL, and from the project's assets/fonts Brand Sans, Inter, Poster",
    );

    // A caption style takes a library font with its file, and still refuses one that isn't there.
    expect(captionStyle({ font: "brand sans" }, "style", library)).toMatchObject({
      font: "Brand Sans.ttf",
      fontFile: join(fonts, "Brand Sans.ttf"),
    });
    expect(captionStyle({ font: "Anton" }, "style", library).fontFile).toBeUndefined();
    expect(() => captionStyle({ font: "Futura" }, "style", library)).toThrow(
      /style\.font is one of Inter, .* assets\/fonts Brand Sans, Inter, Poster/,
    );
    // Read where the library isn't known, any name is kept for whoever draws to find.
    expect(captionStyle({ font: "Futura" }, "style", "any").font).toBe("Futura");
    expect(() => captionStyle({ font: " " }, "style", "any")).toThrow(/font is one of/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** MOCKINGBIRD_CHROME, or the one `mockingbird models pull chrome` put in ~/.mockingbird/bin. */
const home = process.env.MOCKINGBIRD_HOME ?? join(homedir(), ".mockingbird");
function findChrome(): string | undefined {
  if (process.env.MOCKINGBIRD_CHROME) return process.env.MOCKINGBIRD_CHROME;
  const bin = join(home, "bin");
  for (const version of existsSync(bin) ? readdirSync(bin) : []) {
    if (!version.startsWith("chrome-headless-shell-")) continue;
    for (const build of readdirSync(join(bin, version))) {
      const program = join(bin, version, build, "chrome-headless-shell");
      if (existsSync(program)) return program;
    }
  }
}

/** Where a picture's ink is: the box round every pixel that isn't clear, read by ffmpeg. */
function ink(file: string) {
  const size = Bun.spawnSync([
    ...["ffprobe", "-v", "error", "-show_entries", "stream=width,height"],
    ...["-of", "csv=p=0", file],
  ]).stdout.toString();
  const [width = 0, height = 0] = size.trim().split(",").map(Number);
  const raw = Bun.spawnSync([
    ...["ffmpeg", "-loglevel", "error", "-i", file],
    ...["-f", "rawvideo", "-pix_fmt", "rgba", "-"],
  ]).stdout;
  let [left, right, top, bottom] = [width, -1, height, -1];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if ((raw[(y * width + x) * 4 + 3] ?? 0) < 128) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  return { width, left, right, middle: (left + right) / 2, tall: bottom - top + 1, raw };
}

const stills = process.env.MOCKINGBIRD_STILLS;

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("a placed text (integration)", () => {
  const chrome = findChrome();
  const pinned = (file: string, family: string) => ({
    family,
    url: pathToFileURL(join(home, "fonts", file)).href,
    weight: "100 900",
    style: "normal",
  });
  const inter = pinned("Inter[opsz,wght].ttf", "Inter");

  test("its middle is where x says, it stays inside the picture, and size makes it bigger", async () => {
    const dir = mkdtempSync(join(tmpdir(), "captions-place-"));
    try {
      const lines: Line[] = [
        "Hello",
        { text: "Hello", x: 0.25 },
        { text: "Hello", x: 0.75 },
        { text: "Hello", x: 0 },
        { text: "Hello", x: 1 },
        { text: "Hello", size: 2 },
        { text: "Hello there", x: 0.25, size: 2 },
      ];
      const drawn = await drawCaptions(lines, dir, 1080, 1920, { chrome, fonts: [inter] });
      if (!("files" in drawn)) throw new Error(drawn.error);
      expect(drawn.unloaded).toEqual([]);
      const [mid, left, right, first, last, big, wide] = drawn.files.map(ink);
      if (stills) {
        mkdirSync(stills, { recursive: true });
        for (const [i, f] of drawn.files.entries()) copyFileSync(f, join(stills, `line-${i}.png`));
      }
      // Every picture is as wide as the video, so ffmpeg lays each the same way.
      for (const p of [mid, left, right, first, last, big, wide]) expect(p?.width).toBe(1080);
      expect(mid?.middle).toBeCloseTo(540, -1);
      expect(left?.middle).toBeCloseTo(270, -1);
      expect(right?.middle).toBeCloseTo(810, -1);
      // At a side the whole word stays in the picture, an outline's width from the edge.
      expect(first?.left ?? -1).toBeGreaterThanOrEqual(0);
      expect(first?.left ?? 99).toBeLessThan(30);
      expect(last?.right ?? 0).toBeGreaterThan(1050);
      expect(last?.right ?? 9999).toBeLessThan(1080);
      // Twice the letters, still centred.
      expect((big?.tall ?? 0) / (mid?.tall ?? 1)).toBeCloseTo(2, 0);
      expect(big?.middle).toBeCloseTo(540, -1);
      // Too wide to sit with its middle at a quarter, it stops at the left side.
      expect(wide?.left ?? 99).toBeLessThan(40);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  test("a library font draws the text set in it, and a file Chrome can't read is passed over and named", async () => {
    const dir = mkdtempSync(join(tmpdir(), "captions-font-"));
    try {
      // A pinned font under a name of the project's own stands in for the user's file.
      const poster = join(dir, "Poster.ttf");
      copyFileSync(join(home, "fonts", "Bangers-Regular.ttf"), poster);
      const broken = join(dir, "Broken.ttf");
      writeFileSync(broken, "not a font");
      const fonts = [inter, libraryFace("Poster.ttf", poster), libraryFace("Broken.ttf", broken)];
      const drawn = await drawCaptions(
        ["Hello", { text: "Hello", font: "Poster.ttf" }, { text: "Hello", font: "Broken.ttf" }],
        dir,
        1080,
        1920,
        { chrome, fonts },
      );
      if (!("files" in drawn)) throw new Error(drawn.error);
      const [plain, own, lost] = drawn.files.map(ink);
      expect(own?.raw.equals(plain?.raw as Buffer)).toBe(false);
      // The damaged file's text is drawn in the captions' font, and the result says which it was.
      expect(lost?.raw.equals(plain?.raw as Buffer)).toBe(true);
      expect(drawn.unloaded).toEqual(["Broken.ttf"]);
      if (stills) copyFileSync(drawn.files[1] as string, join(stills, "line-library-font.png"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
