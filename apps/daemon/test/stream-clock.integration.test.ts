import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { check } from "@mockingbird/timeline";
import { probeVideoMetadata } from "@mockingbird/video";
import { probe } from "../src/inspect/probe.ts";
import { seekable, startsAgain } from "../src/inspect/stream.ts";
import { sync } from "../src/inspect/sync.ts";
import { GRACE, trim } from "../src/install/cache.ts";
import { mcpTools } from "../src/mcp/tools.ts";
import { renderProject } from "../src/render/project.ts";
import { sourceWords } from "../src/transcript/words.ts";
import { inFootage } from "../src/workspace/hand-check.ts";
import { read } from "../src/workspace/probe.ts";
import { PADS } from "./beeps.ts";

/**
 * An MPEG-TS whose clock starts again is heard where its picture is (#1170): 8 s with a sentence at
 * 3 s, and 10 s with it at 5 s joined on, so it's said again at 13 s of 18.
 */
const KEYS = ["MOCKINGBIRD_HOME", "MOCKINGBIRD_ASR_MODEL", "MOCKINGBIRD_LANGUAGE"] as const;

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("sound on a clock that starts again", () => {
  const dir = mkdtempSync(join(tmpdir(), "mb-clock-"));
  const at = (name: string) => join(dir, name);
  const saved = KEYS.map((k) => process.env[k]);
  const tools = mcpTools(
    async () => ({}),
    () => {},
  );
  const call = (name: string, args: Record<string, unknown>) =>
    (tools.find((t) => t.name === name) as (typeof tools)[number]).run(args);
  const run = (...args: string[]) => {
    const p = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", "-y", ...args]);
    if (p.exitCode !== 0) throw new Error(p.stderr.toString());
  };
  const hello = join(import.meta.dir, "../../../bench/fixtures/hello.wav");

  beforeAll(() => {
    const home = at("home");
    mkdirSync(home);
    const real = process.env.MOCKINGBIRD_HOME ?? join(homedir(), ".mockingbird");
    for (const d of ["models", "bin"]) symlinkSync(join(real, d), join(home, d));
    process.env.MOCKINGBIRD_HOME = home;
    process.env.MOCKINGBIRD_ASR_MODEL = "ggml-base.en.bin";
    process.env.MOCKINGBIRD_LANGUAGE = "en";
    const said = (name: string, from: number, seconds: number, ...more: string[]) =>
      run(
        ...["-f", "lavfi", "-i", `testsrc2=s=320x180:r=30:d=${seconds}`, "-i", hello],
        ...["-filter_complex", `[1:a]adelay=${from * 1000}:all=1,apad=whole_dur=${seconds}[a]`],
        ...["-map", "0:v", "-map", "[a]", "-t", String(seconds), "-c:v", "libx264", "-g", "60"],
        ...["-preset", "ultrafast", "-c:a", "aac", ...more, "-f", "mpegts", at(name)],
      );
    said("one.ts", 3, 8);
    said("two.ts", 5, 10);
    writeFileSync(
      at("joined.ts"),
      Buffer.concat(["one.ts", "two.ts"].map((f) => readFileSync(at(f)))),
    );
    // A clock near the end of its 26.5 hours goes on from 0 partway.
    said("long.ts", 3, 8, "-output_ts_offset", "95440");
  }, 60_000);
  afterAll(() => {
    KEYS.forEach((k, i) => {
      if (saved[i] === undefined) delete process.env[k];
      else process.env[k] = saved[i];
    });
    rmSync(dir, { recursive: true, force: true });
  });

  const near = (t: number, want: number) => expect(Math.abs(t - want)).toBeLessThan(0.35);

  test("only that recording is read through a copy", async () => {
    const again = ["one.ts", "two.ts", "long.ts", "joined.ts", "p.json", "none.ts"];
    expect(await Promise.all(again.map((f) => startsAgain(at(f))))).toEqual([
      ...[false, false, false, true, false, false],
    ]);
    await call("transcribe", { path: at("one.ts"), from: 2, to: 8 });
    await call("pauses", { path: at("one.ts"), from: 2 });
    expect(existsSync(at("home/cache/streams"))).toBe(false);
  }, 120_000);

  test("the library says how long all of it plays, and makes no copy for that (#1232)", async () => {
    const { seconds } = (await read(at("joined.ts"))) ?? { seconds: 0 };
    expect((await read(at("one.ts")))?.seconds).toBeCloseTo(8.03, 1);
    expect(seconds).toBeGreaterThan(18);
    const copies = join(at("home"), "cache", "streams");
    expect(existsSync(copies)).toBe(false);
    // ffmpeg 8.0 counts a few frames of sound less where it writes no file (#1305).
    const { seconds: copied } = await probe(await seekable(at("joined.ts")));
    expect(Math.abs(copied - seconds)).toBeLessThan(PADS ? 0.1 : 0.005);
  });

  test("its pauses, loudness and length are the ones after the join", async () => {
    const pauses = await call("pauses", { path: at("joined.ts"), from: 9 });
    const [, start, end] = pauses.match(/^([\d.]+) ([\d.]+) [\d.]+$/m) ?? [];
    near(Number(start), 9);
    near(Number(end), 13);
    const clips = JSON.parse(pauses.split("clips: ")[1] as string) as { to: number }[];
    near(clips.at(-1)?.to ?? 0, 18);
    expect(await call("measure", { path: at("joined.ts") })).toMatch(/length 18.[01]s/);
    expect(await call("audio_stats", { path: at("joined.ts"), from: 13, to: 16 })).not.toMatch(
      /loudness: (silent|-70)/,
    );
    expect(await call("audio_stats", { path: at("joined.ts"), from: 9, to: 12.5 })).toMatch(
      /loudness: (silent|-70)/,
    );
  }, 60_000);

  test("a clip of it can be trimmed to any of its length by hand", async () => {
    const p = check({
      ...{ version: 1, size: "320x180", fps: 30, texts: [], inserts: [], audio: [] },
      clips: [{ id: "a", path: at("joined.ts"), from: 0, to: 5 }],
    });
    const trim = (to: number) =>
      inFootage(at("p.json"), p, [{ op: "trim", id: "a", to }], probeVideoMetadata);
    await trim(17);
    expect(trim(19)).rejects.toThrow("which is 18");
  });

  test("its words are at the times they're said", async () => {
    const words = await call("transcribe", {
      ...{ path: at("joined.ts"), from: 10, to: 18, words: true },
    });
    const [, first] = words.match(/\[00:([\d.]+)-00:[\d.]+\] hello/i) ?? [];
    near(Number(first), 13);
    const heard = await sourceWords(new Map([[at("joined.ts"), [{ from: 10, to: 18 }]]]), () => {});
    const said = heard.get(at("joined.ts"));
    near(said?.words[0]?.start ?? 0, 13);
    expect(said?.gaps.some((g) => g.from < 11 && Math.abs(g.to - 13) < 0.35)).toBe(true);
    const srt = await call("captions", {
      ...{ path: at("joined.ts"), clips: [{ from: 12, to: 18 }], lit: false },
    });
    expect(srt).toMatch(/00:00:0[01],\d+ --> .*\n.*hello/i);
  }, 180_000);

  test("its copy stays while its words are heard, however long that takes (#1233)", async () => {
    const path = at("held.ts");
    writeFileSync(path, readFileSync(at("joined.ts")));
    const streams = join(at("home"), "cache", "streams");
    const timers = spyOn(globalThis, "setInterval");
    let trims = 0;
    // Two hours after the first stretch another engine clears old copies; the second is still to hear.
    const later = (done: number) => {
      if (!done || trims++) return;
      const old = new Date(Date.now() - 2 * GRACE);
      for (const f of readdirSync(streams)) utimesSync(join(streams, f), old, old);
      for (const [mark, every] of timers.mock.calls) {
        if (every === GRACE / 6) (mark as () => void)();
      }
      trim(streams, 0, Date.now(), GRACE);
    };
    const spans = [
      { from: 2, to: 5 },
      { from: 12, to: 16 },
    ];
    try {
      const heard = await sourceWords(new Map([[path, spans]]), () => {}, {}, later);
      expect(trims).toBeGreaterThan(0);
      near(heard.get(path)?.words.find((w) => w.start > 10)?.start ?? 0, 13);
    } finally {
      timers.mockRestore();
    }
  }, 120_000);

  test("one that dropped is lined up by the sound a render of it has", async () => {
    // Cut off partway through the sentence, and on again with 2 s of sound before its picture.
    run("-i", at("two.ts"), "-ss", "0.5", "-c", "copy", "-f", "mpegts", at("rest.ts"));
    const one = readFileSync(at("one.ts"));
    const start = one.subarray(0, Math.round(one.length * 0.6));
    writeFileSync(at("dropped.ts"), Buffer.concat([start, readFileSync(at("rest.ts"))]));
    const { seconds } = await probe(await seekable(at("dropped.ts")));
    const p = check({
      ...{ version: 1, size: "320x180", fps: 30, texts: [], inserts: [], audio: [] },
      clips: [{ id: "a", path: at("dropped.ts"), from: 0, to: Math.floor(seconds) }],
    });
    writeFileSync(at("p.json"), JSON.stringify(p));
    await renderProject(at("p.json"), () => {}, at("cut.mp4"), true);
    const [, other] = await sync([at("cut.mp4"), at("dropped.ts")]);
    expect(Math.abs(other?.offset ?? 9)).toBeLessThan(0.05);
    expect(other?.score).toBeGreaterThan(0.9);
  }, 60_000);
});
