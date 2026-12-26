import { describe, expect, test } from "bun:test";
import {
  cuts,
  fades,
  frames,
  heardText,
  loudness,
  musicUnder,
  offPause,
  parseAudioStats,
  parseDetect,
  spec,
  streams,
  words,
} from "./checks.ts";

const LOG = `[Parsed_freezedetect_1 @ 0x1] lavfi.freezedetect.freeze_start: 2.5
[Parsed_blackdetect_0 @ 0x2] black_start:4 black_end:5.033 black_duration:1.033
[Parsed_freezedetect_1 @ 0x1] lavfi.freezedetect.freeze_duration: 0.4
[Parsed_freezedetect_1 @ 0x1] lavfi.freezedetect.freeze_end: 2.9
[Parsed_freezedetect_1 @ 0x1] lavfi.freezedetect.freeze_start: 18`;

// audioStats' text for a clean -14 LUFS voice with music 21 dB under it.
const STATS = `/x.mp4, 0:00.0 to 0:20.0
loudness: -14.2 LUFS integrated, range 3.1 LU, true peak -1.6 dBTP
sample peak: -2.0 dBFS
noise floor: -70.0 dBFS (the quietest tenth; under -60 is clean)
speech: 80% of it, at -18.0 dBFS
between phrases: -39.0 dBFS, 21.0 dB under the voice (music under speech: aim for 18 to 24; ducking lowers it further under words)`;

describe("parseDetect", () => {
  test("reads black and frozen stretches, a freeze open at the end running to it", () => {
    expect(parseDetect(LOG, 20)).toEqual({
      black: [{ start: 4, end: 5.033 }],
      frozen: [
        { start: 2.5, end: 2.9 },
        { start: 18, end: 20 },
      ],
    });
  });
  test("an empty log is a clean video", () => {
    expect(parseDetect("", 10)).toEqual({ black: [], frozen: [] });
  });
});

describe("parseAudioStats", () => {
  test("reads loudness, peaks and the gap under the voice", () => {
    expect(parseAudioStats(STATS)).toEqual({
      integrated: -14.2,
      truePeak: -1.6,
      samplePeak: -2,
      under: 21,
      noSpeech: undefined,
    });
  });
  test("says why the speech lines are missing", () => {
    const text = STATS.replace(/speech:[\s\S]*/, "speech: not measured, the VAD model is missing");
    expect(parseAudioStats(text).noSpeech).toBe("not measured, the VAD model is missing");
    expect(parseAudioStats(text).under).toBeUndefined();
  });
  test("far under and a silent file", () => {
    expect(parseAudioStats(STATS.replace("21.0 dB", "far")).under).toBe(Infinity);
    const silent =
      "loudness: silent integrated, range silent, true peak silent\nsample peak: silent";
    expect(parseAudioStats(silent).integrated).toBeUndefined();
  });
});

describe("verdicts", () => {
  test("streams", () => {
    expect(streams("short", { video: true, audio: true }).verdict).toBe("pass");
    expect(streams("short", { video: true, audio: false }).measured).toBe("no sound");
    expect(streams("demo", { video: true, audio: false }).verdict).toBe("report");
  });
  test("a short off 1080x1920 or 15 to 180 s is reported; others are skipped", () => {
    const v = (kind: "short" | "long", size: string, seconds: number) =>
      spec(kind, { size, seconds }).map((c) => c.verdict);
    expect(v("short", "1080x1920", 30)).toEqual(["pass", "pass"]);
    expect(v("short", "1920x1080", 14.9)).toEqual(["report", "report"]);
    expect(v("short", "1080x1080", 30)).toEqual(["report", "pass"]);
    expect(v("short", "1080x1920", 181)).toEqual(["pass", "report"]);
    expect(v("long", "1920x1080", 600)).toEqual(["skipped", "skipped"]);
  });
  test("loudness: clipped or silent fails; off -14 ±1 or a true peak over -1 is reported", () => {
    const a = parseAudioStats(STATS);
    expect(loudness(a).verdict).toBe("pass");
    expect(loudness({ ...a, integrated: -15.1 }).verdict).toBe("report");
    expect(loudness({ ...a, integrated: -13 }).verdict).toBe("pass");
    expect(loudness({ ...a, integrated: -23.4 }, -23).verdict).toBe("pass");
    expect(loudness(a, -23).measured).toContain("aim -23 ±1");
    expect(loudness({ ...a, integrated: -31 }, "off").verdict).toBe("pass");
    expect(loudness({ ...a, truePeak: -0.9 }, "off").verdict).toBe("report");
    expect(loudness({ ...a, truePeak: -0.9 }).verdict).toBe("report");
    expect(loudness({ ...a, samplePeak: 0 }).verdict).toBe("fail");
    expect(loudness({}).verdict).toBe("fail");
  });
  test("music under voice: 18 dB or more passes, closer is reported, no VAD skips", () => {
    expect(musicUnder({ under: 18 }).verdict).toBe("pass");
    expect(musicUnder({ under: Infinity }).measured).toStartWith("far");
    expect(musicUnder({ under: 17.9 }).verdict).toBe("report");
    expect(musicUnder({ noSpeech: "none" }).verdict).toBe("skipped");
  });
  test("a freeze of 0.5 s is reported, a shorter one passes", () => {
    const freeze = (end: number) => frames({ black: [], frozen: [{ start: 1, end }] })[1]?.verdict;
    expect(freeze(1.5)).toBe("report");
    expect(freeze(1.49)).toBe("pass");
  });
  test("black: a fadeblack is reported, black off one fails, and with no project it's reported", () => {
    // 4 s, then a clip that fades in over its last second at double speed, then a plain fade.
    const at = fades([
      { from: 0, to: 4 },
      { from: 0, to: 8, speed: 2, transition: { type: "fadeblack", duration: 1 } },
      { from: 0, to: 4, transition: { type: "fade", duration: 1 } },
    ]);
    expect(at).toEqual([{ start: 3, end: 4 }]);
    const black = (list: [number, number][], f?: typeof at) =>
      frames({ black: list.map(([start, end]) => ({ start, end })), frozen: [] }, f)[0];
    expect(black([[3.17, 3.4]], at)?.verdict).toBe("report");
    expect(black([[6.2, 6.24]], at)?.verdict).toBe("fail");
    // It starts in the fade and runs on: a clip that never came.
    expect(black([[3.17, 5]], at)?.verdict).toBe("fail");
    expect(black([[3.17, 3.4]], [])?.verdict).toBe("fail");
    expect(black([[3.17, 3.4]])?.verdict).toBe("report");
    expect(black([], at)?.verdict).toBe("pass");
    // Only the black that fails is named.
    const both = black(
      [
        [3.17, 3.4],
        [6.2, 6.24],
      ],
      at,
    );
    expect(both?.measured).toBe("1 at 6.20 s-6.24 s (no fadeblack there)");
  });
});

describe("cuts in pauses", () => {
  const pauses = [{ start: 2, end: 2.5 }];
  test("distance to the nearest pause", () => {
    expect(offPause(2.2, pauses)).toBe(0);
    expect(offPause(1.9, pauses)).toBeCloseTo(0.1);
    expect(offPause(3, pauses)).toBeCloseTo(0.5);
    expect(offPause(3, [])).toBe(Infinity);
  });
  test("an edge more than 0.1 s off a pause fails; an unmeasured one doesn't count", () => {
    const edge = (off?: number) => ({ clip: "a", side: "from" as const, at: 1, off });
    expect(cuts([edge(0), edge(0.1)]).verdict).toBe("pass");
    const bad = cuts([edge(0), edge(0.4), edge(Infinity)]);
    expect(bad.verdict).toBe("fail");
    expect(bad.measured).toContain("1 of 3 edges");
    expect(bad.measured).toContain("no pause near");
    expect(cuts([edge(undefined)]).verdict).toBe("skipped");
  });
});

describe("words", () => {
  test("strips transcribe's header and timestamps", () => {
    const t = "/x.wav (1 min, 5 words, 5 a minute)\n\n[00:00] Hello world.\n[00:21] Yes please.";
    expect(heardText(t)).toBe("Hello world. Yes please.");
  });
  test("WER sums edits over the whole text and names the words not heard", () => {
    const c = words("Hello world. Yes please.", "hello word yes please");
    expect(c.verdict).toBe("report");
    expect(c.measured).toStartWith("WER 25.0% (1 edits over 4 words)");
    expect(c.measured).toContain("not heard: world");
    expect(words("", "x").verdict).toBe("skipped");
  });
});
