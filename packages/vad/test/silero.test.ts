import { describe, expect, test } from "bun:test";
import { toFloat32 } from "@mockingbird/audio";
import { detectSpeech, type SileroVad, trimToSpeech, WINDOW_SAMPLES } from "../src/index.ts";

describe("trimToSpeech", () => {
  const audio = { samples: Int16Array.from({ length: 16000 }, (_, i) => i), sampleRate: 16000 };

  test("keeps the silence between two stretches of speech", () => {
    const trimmed = trimToSpeech(
      audio,
      [
        { startSample: 4000, endSample: 5000 },
        { startSample: 9000, endSample: 10000 },
      ],
      { padMs: 0 },
    );
    expect(trimmed.samples.length).toBe(6000);
    expect(trimmed.samples[0]).toBe(4000);
  });

  test("pads either side, so Whisper hears the speech in context", () => {
    const trimmed = trimToSpeech(audio, [{ startSample: 8000, endSample: 9000 }], { padMs: 100 });
    // 100ms is 1600 samples at 16kHz.
    expect(trimmed.samples.length).toBe(1000 + 2 * 1600);
    expect(trimmed.samples[0]).toBe(8000 - 1600);
  });

  test("padding stops at the ends of the recording", () => {
    const trimmed = trimToSpeech(audio, [{ startSample: 100, endSample: 15900 }], { padMs: 700 });
    expect(trimmed.samples.length).toBe(16000);
  });

  test("no speech means no audio", () => {
    expect(trimToSpeech(audio, []).samples.length).toBe(0);
  });
});

describe("detectSpeech", () => {
  test("hands the model each window converted alone, not a slice of a whole-file copy", async () => {
    const samples = Int16Array.from(
      { length: WINDOW_SAMPLES * 5 + 100 },
      (_, i) => (i * 37) % 30000,
    );
    const whole = toFloat32(samples);
    const seen: Float32Array[] = [];
    const vad = {
      reset() {},
      async probability(window: Float32Array) {
        seen.push(window);
        return 0.9;
      },
    } as unknown as SileroVad;

    const segments = await detectSpeech(vad, { sampleRate: 16000, samples });

    expect(seen).toHaveLength(5);
    seen.forEach((window, n) => {
      expect(window).toEqual(whole.subarray(n * WINDOW_SAMPLES, (n + 1) * WINDOW_SAMPLES));
      // Its own 2 KB buffer: a subarray of a file-sized Float32Array would hold the file.
      expect(window.buffer.byteLength).toBe(WINDOW_SAMPLES * 4);
    });
    // Speech from the start to the file's end (padding clamps at both).
    expect(segments).toEqual([{ startSample: 0, endSample: samples.length }]);
  });
});
