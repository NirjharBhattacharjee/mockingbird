import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { wrap } from "../../motion/test/stand-in-chrome.ts";
import {
  CAPTION_PRESETS,
  captionStyle,
  drawCaptions,
  hanOrder,
  parseSrt,
  pieces,
} from "../src/index.ts";
import { keptLines } from "../src/kept.ts";

describe("parseSrt", () => {
  test("reads each cue's times and text", () => {
    const srt =
      "1\n00:00:00,000 --> 00:00:01,250\nStop watching\n\n2\n00:00:01,250 --> 00:01:02,5\ntutorials\nnow\n";
    expect(parseSrt(srt)).toEqual([
      { start: 0, end: 1.25, text: "Stop watching" },
      { start: 1.25, end: 62.5, text: "tutorials\nnow" },
    ]);
  });

  test("takes CRLF, short times, missing numbers and tags", () => {
    expect(parseSrt("00:01.5 --> 00:02.000\r\n<i>hi</i> there\r\n")).toEqual([
      { start: 1.5, end: 2, text: "hi there" },
    ]);
  });

  test("lights each word of a cue whose words carry their start (#354)", () => {
    const srt = "1\n00:00:01,000 --> 00:00:02,000\nsay <00:00:01,300>**this** <00:00:01,600>now";
    expect(parseSrt(srt)).toEqual([
      { start: 1, end: 1.3, text: "*say* **this** now" },
      // A word already marked keeps its own marks.
      { start: 1.3, end: 1.6, text: "say **this** now" },
      { start: 1.6, end: 2, text: "say **this** *now*" },
    ]);
  });

  test("keeps word times inside the cue and in order (#527)", () => {
    const inside = (srt: string) => {
      const out = parseSrt(srt);
      for (const [i, c] of out.entries()) {
        expect(c.start).toBeGreaterThanOrEqual(1);
        expect(c.end).toBeLessThanOrEqual(2);
        if (i) expect(c.start).toBeGreaterThanOrEqual(out[i - 1]?.end ?? 0);
      }
      return out;
    };
    // After the end: the last word has no time left, the others keep theirs.
    expect(inside("1\n00:00:01,000 --> 00:00:02,000\na <00:00:01,500>b <00:00:05,000>c")).toEqual([
      { start: 1, end: 1.5, text: "*a* b c" },
      { start: 1.5, end: 2, text: "a *b* c" },
    ]);
    // Before the start: the first word has no time left.
    expect(inside("1\n00:00:01,000 --> 00:00:02,000\na <00:00:00,200>b <00:00:01,500>c")).toEqual([
      { start: 1, end: 1.5, text: "a *b* c" },
      { start: 1.5, end: 2, text: "a b *c*" },
    ]);
    // Out of order: the later tag can't go back before the earlier one.
    expect(inside("1\n00:00:01,000 --> 00:00:02,000\na <00:00:01,600>b <00:00:01,200>c")).toEqual([
      { start: 1, end: 1.6, text: "*a* b c" },
      { start: 1.6, end: 2, text: "a b *c*" },
    ]);
  });

  test("leaves out cues it can't use", () => {
    const srt =
      "1\nno time here\n\n2\n00:00:02,000 --> 00:00:01,000\nbackwards\n\n3\n00:00:03,000 --> 00:00:04,000\n";
    expect(parseSrt(srt)).toEqual([]);
  });
});

/** Width and height from a PNG's header. */
const pngSize = (file: string) => {
  const bytes = readFileSync(file);
  expect(bytes.subarray(1, 4).toString()).toBe("PNG");
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
};

/** MOCKINGBIRD_CHROME, or the one `mockingbird models pull chrome` put in ~/.mockingbird/bin. */
function findChrome(): string | undefined {
  if (process.env.MOCKINGBIRD_CHROME) return process.env.MOCKINGBIRD_CHROME;
  const bin = join(process.env.MOCKINGBIRD_HOME ?? join(homedir(), ".mockingbird"), "bin");
  for (const version of existsSync(bin) ? readdirSync(bin) : []) {
    if (!version.startsWith("chrome-headless-shell-")) continue;
    for (const build of readdirSync(join(bin, version))) {
      const program = join(bin, version, build, "chrome-headless-shell");
      if (existsSync(program)) return program;
    }
  }
}

test("splits a caption into paragraphs of words, *marked* ones lit", () => {
  expect(pieces("say *this*\nnow")).toEqual([
    [
      { text: "say", lit: false },
      { text: "this", lit: true },
    ],
    [{ text: "now", lit: false }],
  ]);
});

test("Han characters take the shapes of the caption's language (#224)", () => {
  expect(hanOrder("ja", ["直"])).toEqual(["JP", "SC", "KR"]);
  // Kana in the captions outweigh a zh setting: the captions are Japanese.
  expect(hanOrder("zh", ["です"])).toEqual(["JP", "SC", "KR"]);
  expect(hanOrder("zh", ["骨"])).toEqual(["SC", "JP", "KR"]);
  expect(hanOrder("ko", [])).toEqual(["KR", "JP", "SC"]);
  // Not one of the three: the captions decide.
  expect(hanOrder("auto", ["骨", "です"])).toEqual(["JP", "SC", "KR"]);
  expect(hanOrder("en", ["한국어"])).toEqual(["KR", "JP", "SC"]);
  expect(hanOrder(undefined, ["你好"])).toEqual(["SC", "JP", "KR"]);
});

test("draws nothing without a Chrome, and says so", async () => {
  expect(await drawCaptions(["hi"], tmpdir(), 1080)).toEqual({
    error: "no Chrome; `mockingbird models pull chrome` gets it",
  });
});

test("says why a Chrome that won't start drew nothing", async () => {
  const drawn = await drawCaptions(["hi"], tmpdir(), 1080, undefined, {
    chrome: "/nonexistent/chrome",
  });
  expect("error" in drawn && drawn.error).toStartWith("drawing in Chrome failed: ");
});

test("a kept line is Chrome's: an updated Chrome draws it again (#567)", () => {
  const dir = mkdtempSync(join(tmpdir(), "captions-kept-"));
  try {
    const chrome = join(dir, "chrome");
    const cache = { dir: join(dir, "kept"), salt: "test" };
    writeFileSync(chrome, "version 1");
    const [before] = keptLines(["a line"], chrome, cache);
    expect(keptLines(["a line"], chrome, cache)[0]?.file).toBe(before?.file);
    writeFileSync(chrome, "version 2, a little longer");
    expect(keptLines(["a line"], chrome, cache)[0]?.file).not.toBe(before?.file);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("drawCaptions (integration)", () => {
  const chrome = findChrome();
  const draw = (texts: string[], dir: string, side: number, height?: number) =>
    drawCaptions(texts, dir, side, height, { chrome }).then((d) =>
      "files" in d ? d.files : undefined,
    );

  test("a line kept from before isn't drawn again, and Chrome starts only for a new one (#567)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "captions-test-"));
    const cache = { dir: join(dir, "kept"), salt: "test" };
    try {
      const first = await drawCaptions(["Stop watching", "the second line"], dir, 1080, undefined, {
        chrome,
        cache,
      });
      expect("files" in first && first.files.every((f) => f.startsWith(dir))).toBe(true);
      // Starting Chrome now would fail: `false` takes its place.
      const again = await drawCaptions(["Stop watching", "the second line"], dir, 1080, undefined, {
        ...{ chrome, cache, wrap: ["false"] },
      });
      expect("files" in again && again.files.every((f) => f.startsWith(cache.dir))).toBe(true);
      expect(readdirSync(cache.dir).filter((f) => f.endsWith(".png"))).toHaveLength(2);
      const changed = await drawCaptions(["Stop watching", "a new line"], dir, 1080, undefined, {
        chrome,
        cache,
      });
      const [kept, drawn] = "files" in changed ? changed.files : [];
      expect(kept?.startsWith(cache.dir)).toBe(true);
      expect(drawn).toBe(join(dir, "caption-1.png"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("draws one PNG per caption, as wide as the video, taller when it wraps", async () => {
    const dir = mkdtempSync(join(tmpdir(), "captions-test-"));
    try {
      const files = await draw(
        ["Stop watching", "a caption long enough that it has to wrap 👍🏽"],
        dir,
        1080,
      );
      expect(files).toHaveLength(2);
      const [short, long] = (files ?? []).map(pngSize);
      expect(short?.width).toBe(1080);
      expect(long?.width).toBe(1080);
      // Two lines, which share the outline's padding.
      expect(long?.height ?? 0).toBeGreaterThan(1.5 * (short?.height ?? 0));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a wide video gets subtitle-sized text: 5% of its height, not 7.5% of its width", async () => {
    const dir = mkdtempSync(join(tmpdir(), "captions-test-"));
    try {
      const [tall] = ((await draw(["Stop watching"], dir, 1080)) ?? []).map(pngSize);
      const [wide] = ((await draw(["Stop watching"], dir, 1920, 1080)) ?? []).map(pngSize);
      expect(wide?.width).toBe(1920);
      // 54 px text against 81 px, with the same share of outline.
      expect((wide?.height ?? 0) / (tall?.height ?? 1)).toBeCloseTo(54 / 81, 1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("breaks text with no spaces between characters instead of cutting it off", async () => {
    const dir = mkdtempSync(join(tmpdir(), "captions-test-"));
    try {
      const japanese = "チュートリアルを見るのをやめて今日から自分で何かを作り始めましょう";
      const [one, many] = ((await draw(["見る", japanese], dir, 1080)) ?? []).map(pngSize);
      expect(many?.height ?? 0).toBeGreaterThan(1.5 * (one?.height ?? 0));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("draws a word written *like this* in another colour, in the same place", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mockingbird-captions-"));
    try {
      const [plain, lit] = (await draw(["say this", "say *this*"], dir, 1080)) ?? [];
      const bytes = (file?: string) => readFileSync(file ?? "");
      expect(bytes(lit).equals(bytes(plain))).toBe(false);
      // The same size: the asterisks aren't drawn, and the line doesn't move.
      expect(bytes(lit).readUInt32BE(16)).toBe(bytes(plain).readUInt32BE(16));
      expect(bytes(lit).readUInt32BE(20)).toBe(bytes(plain).readUInt32BE(20));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a caption is text, never markup", async () => {
    const dir = mkdtempSync(join(tmpdir(), "captions-test-"));
    try {
      const [markup, text] =
        (await draw(['<img src="x" onerror="1">', "&lt;img src=&quot;x&quot;&gt;"], dir, 1080)) ??
        [];
      // Drawn as the characters typed: both are wide lines of text, not an empty picture.
      expect(pngSize(markup ?? "").height).toBeGreaterThan(80);
      expect(pngSize(text ?? "").height).toBeGreaterThan(80);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("gives up instead of throwing when it can't draw", async () => {
    expect(await draw(["hi"], "/nonexistent/folder", 1080)).toBeUndefined();
  });
});

// Windows can't hand a Bun script the pipes.
test.skipIf(process.platform === "win32")(
  "a Chrome that crashes as the page loads is said at once, not after 15 s (#1357)",
  async () => {
    const started = performance.now();
    expect(
      await drawCaptions(["hi"], tmpdir(), 1080, undefined, { chrome: "crashes", wrap }),
    ).toEqual({ error: expect.stringContaining("the computer ran short of memory") });
    expect(performance.now() - started).toBeLessThan(5000);
  },
);

test("a caption style is a preset, or fields laid over one", () => {
  expect(captionStyle(undefined)).toEqual(CAPTION_PRESETS.classic);
  expect(captionStyle("creator")).toEqual(CAPTION_PRESETS.creator);
  const s = captionStyle({ preset: "subtitle", font: "Anton", active: "#39E508", upper: true });
  expect(s).toMatchObject({ font: "Anton", active: "#39E508", upper: true, maxChars: 42 });
  // Capitals get tracking unless it's given.
  expect(s.tracking).toBe(0.06);
  expect(captionStyle({ upper: true, tracking: 0 }).tracking).toBe(0);
});

test("a caption style refuses what it doesn't know", () => {
  expect(() => captionStyle("loud")).toThrow(/no preset "loud"/);
  expect(() => captionStyle({ font: "Futura" })).toThrow(/font is one of Inter/);
  expect(() => captionStyle({ fill: "red;background:url(x)" })).toThrow(/fill is a colour/);
  expect(() => captionStyle({ outline: 2 })).toThrow(/outline is a number from 0 to 0.5/);
  expect(() => captionStyle({ colour: "red" })).toThrow(/no field colour/);
  // A null or a string isn't quietly made a number, a colour or a switch.
  expect(() => captionStyle({ fill: null })).toThrow(/fill is a colour/);
  expect(() => captionStyle({ tracking: null })).toThrow(/tracking is a number/);
  expect(() => captionStyle({ weight: "900" })).toThrow(/weight is a number/);
  expect(() => captionStyle({ shadow: "false" })).toThrow(/shadow is true or false/);
  expect(captionStyle({ fill: "hsl(50 100% 50%)" }).fill).toBe("hsl(50 100% 50%)");
});

test("keywords and marks inside a word (#276)", () => {
  expect(pieces("a **big** deal")[0]).toEqual([
    { text: "a", lit: false },
    { text: "big", lit: false, key: true },
    { text: "deal", lit: false },
  ]);
  // Chinese has no spaces: the mark splits the word, and the pieces join with none.
  expect(pieces("这是*一*个")[0]).toEqual([
    { text: "这是", lit: false },
    { text: "一", lit: true, glue: true },
    { text: "个", lit: false, glue: true },
  ]);
});

test("pop, keyword and look are checked (#276)", () => {
  expect(captionStyle({ preset: "classic", pop: 1.2, keyword: "#00FF88" })).toMatchObject({
    pop: 1.2,
    keyword: "#00FF88",
  });
  expect(() => captionStyle({ pop: 2 })).toThrow(/pop is a number from 1 to 1.4/);
  expect(() => captionStyle({ look: "Art Deco!" })).toThrow(/look is a motion style's id/);
  // Restrained by default: classic and subtitle don't pop.
  expect(CAPTION_PRESETS.classic).not.toHaveProperty("pop");
  expect(CAPTION_PRESETS.subtitle).not.toHaveProperty("pop");
});
