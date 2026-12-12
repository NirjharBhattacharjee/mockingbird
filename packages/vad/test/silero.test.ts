import { describe, expect, test } from "bun:test";
import { toFloat32 } from "@mockingbird/audio";
import { detectSpeech, type SileroVad, WINDOW_SAMPLES } from "../src/index.ts";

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
