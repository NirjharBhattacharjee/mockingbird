import { describe, expect, test } from "bun:test";
import {
  cuts,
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
  test("a short is 1080x1920 and 15 to 180 s; others are skipped", () => {
    const v = (kind: "short" | "long", size: string, seconds: number) =>
      spec(kind, { size, seconds }).map((c) => c.verdict);
    expect(v("short", "1080x1920", 30)).toEqual(["pass", "pass"]);
    expect(v("short", "1920x1080", 14.9)).toEqual(["fail", "fail"]);
    expect(v("short", "1080x1920", 181)).toEqual(["pass", "fail"]);
    expect(v("long", "1920x1080", 600)).toEqual(["skipped", "skipped"]);
  });
  test("loudness: -14 ±1, true peak ≤ -1, sample peak under full scale", () => {
    const a = parseAudioStats(STATS);
    expect(loudness(a).verdict).toBe("pass");
    expect(loudness({ ...a, integrated: -15.1 }).verdict).toBe("fail");
    expect(loudness({ ...a, integrated: -13 }).verdict).toBe("pass");
    expect(loudness({ ...a, truePeak: -0.9 }).verdict).toBe("fail");
    expect(loudness({ ...a, samplePeak: 0 }).verdict).toBe("fail");
    expect(loudness({}).verdict).toBe("fail");
  });
  test("music under voice: 18 dB or more passes, closer fails, no VAD skips", () => {
    expect(musicUnder({ under: 18 }).verdict).toBe("pass");
    expect(musicUnder({ under: Infinity }).measured).toStartWith("far");
    expect(musicUnder({ under: 17.9 }).verdict).toBe("fail");
    expect(musicUnder({ noSpeech: "none" }).verdict).toBe("skipped");
  });
  test("any black frame fails; a 0.5 s freeze fails only in a short", () => {
    const scan = parseDetect(LOG, 20);
    expect(frames("short", scan).map((c) => c.verdict)).toEqual(["fail", "fail"]);
    expect(frames("long", scan).map((c) => c.verdict)).toEqual(["fail", "skipped"]);
    expect(frames("demo", scan).map((c) => c.verdict)).toEqual(["fail", "report"]);
    const short = frames("short", { black: [], frozen: [{ start: 1, end: 1.49 }] });
    expect(short.map((c) => c.verdict)).toEqual(["pass", "pass"]);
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
