import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GRADE_DEFAULTS, type Grade } from "@mockingbird/grade";
import { graded } from "@mockingbird/grade/bake";
import { listLuts } from "../src/colour/library.ts";
import { matchFiles, type Source, Unreadable } from "../src/colour/match.ts";
import { colourTools } from "../src/colour/tools.ts";
import { LOOKS, userLuts } from "../src/guide.ts";

const CLIP = join(import.meta.dir, "..", "..", "..", "bench", "fixtures", "clip.mp4");

/** The reference match from files (docs/COLOUR.md §8), on the fixture clip graded with a free look. */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("colour match (integration)", () => {
  let dir = "";
  const saved = process.env.MOCKINGBIRD_HOME;
  const ffmpeg = (...args: string[]) => {
    const made = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", "-y", ...args]);
    if (made.exitCode !== 0) throw new Error(made.stderr.toString());
  };

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mb-match-"));
    process.env.MOCKINGBIRD_HOME = join(dir, "home");
  });
  afterAll(() => {
    if (saved === undefined) delete process.env.MOCKINGBIRD_HOME;
    else process.env.MOCKINGBIRD_HOME = saved;
    rmSync(dir, { recursive: true, force: true });
  });

  /** `CLIP` through `look` at full strength, as a file. */
  const reference = (look: string, still = false) => {
    const out = join(dir, `${look}.${still ? "png" : "mp4"}`);
    const vf = graded({ ...GRADE_DEFAULTS, look, lookMix: 1 } as Grade, LOOKS);
    ffmpeg(
      "-i",
      CLIP,
      "-an",
      "-vf",
      vf,
      ...(still ? ["-frames:v", "1"] : ["-c:v", "libx264", "-crf", "12"]),
      out,
    );
    return out;
  };

  test("a file that can't be read is named by the error, with what ffprobe said (#958)", async () => {
    const broken = join(dir, "broken.mp4");
    writeFileSync(broken, "not really a video");
    for (const [reference, clip] of [
      [broken, CLIP],
      [CLIP, broken],
    ] as const) {
      const error = await matchFiles({
        reference: { path: reference },
        clip: { path: clip },
      }).catch((e) => e);
      expect(error).toBeInstanceOf(Unreadable);
      expect(error.path).toBe(broken);
      expect(error.message).toContain(`couldn't read ${broken}`);
    }
  });

  test("footage that's only sound, or ends before the clip starts, is told apart (#1109)", async () => {
    const sound = join(dir, "sound.mp4");
    ffmpeg("-f", "lavfi", "-i", "sine=duration=1", "-c:a", "aac", sound);
    const why = (reference: Source, clip: Source) =>
      matchFiles({ reference, clip }).catch((e) => [e.path, e.why]);
    expect(await why({ path: CLIP }, { path: sound })).toEqual([sound, "sound"]);
    expect(await why({ path: sound }, { path: CLIP })).toEqual([sound, "sound"]);
    expect(await why({ path: CLIP }, { path: CLIP, from: 60, to: 61 })).toEqual([CLIP, "past"]);
    // Sound that outlasts the picture: the file goes on, but there are no frames there.
    const long = join(dir, "long.mp4");
    ffmpeg(
      ...["-f", "lavfi", "-i", "testsrc=duration=1:size=64x64"],
      ...["-f", "lavfi", "-i", "sine=duration=3", "-c:a", "aac", long],
    );
    expect(await why({ path: CLIP }, { path: long, from: 2 })).toEqual([long, "past"]);
  });

  test("a graded copy of the clip as reference: one LUT saved, the grade returned, the clip brought close", async () => {
    const r = await matchFiles({
      reference: { path: reference("teal-orange") },
      clip: { path: CLIP },
    });
    expect(r.grade.lut).toMatch(/^match-[0-9a-f]{12}$/);
    expect(r.lutPath).toBe(join(userLuts(), `${r.grade.lut}.cube`));
    expect(existsSync(r.lutPath as string)).toBe(true);
    expect(listLuts()).toEqual([r.grade.lut as string]);
    expect(r.after.sw).toBeLessThan(1);
    // Colour bars are the hard case (every grey clipped, every colour at the gamut edge): closer, not close.
    expect(r.after.sw).toBeLessThan(r.before.sw);
    expect(r.checks.folds).toBe(0);
    expect(r.checks.monotone).toBe(true);
  }, 120_000);

  test("a still as reference, and a base's correction kept", async () => {
    const base = { ...GRADE_DEFAULTS, exposure: 0.2 } as Grade;
    const r = await matchFiles({
      reference: { path: reference("warm-film", true) },
      clip: { path: CLIP, from: 0, to: 1 },
      base,
      options: { mode: "exact" },
    });
    expect(r.grade.exposure).toBe(0.2);
    expect(r.grade.lut).toMatch(/^match-/);
    expect(r.after.sw).toBeLessThan(r.before.sw);
  }, 120_000);

  test("without a reference it grades like film; with film off it only balances, a tungsten cast coming out as a cooler temperature (#575)", async () => {
    const warm = join(dir, "warm.mp4");
    ffmpeg(
      "-i",
      CLIP,
      "-an",
      "-vf",
      "colorchannelmixer=rr=1.22:bb=0.78",
      "-c:v",
      "libx264",
      "-crf",
      "12",
      warm,
    );
    const tool = colourTools.find((t) => t.name === "color_match") as (typeof colourTools)[number];
    const run = async (args: Record<string, unknown>) =>
      JSON.parse(
        String(await tool.run({ clip: { path: warm }, base: { exposure: 0.1 }, ...args })),
      );
    const film = await run({});
    expect(film).toMatchObject({ film: "natural", effect: { name: "grade", exposure: 0.1 } });
    expect(film.effect.curve).toStartWith("0/0 ");
    expect(film.effect.look).toBeUndefined();
    expect(film.after.length).toBeGreaterThan(3);
    const out = await run({ film: "off" });
    expect(out).toMatchObject({ film: "off", effect: { name: "grade" } });
    expect(out.effect.temperature).toBeLessThan(0);
    expect(out.footage).toStartWith("footage: Rec.709");
    const total = (words: string[]) => Number(words.at(-1)?.split(" ").at(-1));
    expect(total(out.after)).toBeLessThan(total(out.before));
  }, 120_000);
});
