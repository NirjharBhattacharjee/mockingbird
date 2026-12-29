import { describe, expect, spyOn, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AudioDecodeError, encodeWav, loadAudio } from "../src/index.ts";
import * as wav from "../src/wav.ts";

const hello = join(import.meta.dir, "../../../bench/fixtures/hello.wav");

describe("loadAudio", () => {
  test("reads a 16 kHz mono WAV without running ffmpeg", async () => {
    const audio = await loadAudio(hello, { ffmpeg: "/nonexistent/ffmpeg" });
    expect(audio.sampleRate).toBe(16000);
    expect(audio.samples.length).toBeGreaterThan(16000 * 3);
  });

  test("knows a WAV whose size bytes read as UTF-8", async () => {
    // RIFF size 0x9FC2: bytes C2 9F decode as one character, which used to shift "WAVE".
    const samples = new Int16Array((0x9fc2 - 36) / 2);
    const dir = await mkdtemp(join(tmpdir(), "mockingbird-wav-"));
    try {
      const file = join(dir, "size.wav");
      await Bun.write(file, encodeWav({ sampleRate: 16000, samples }));
      const audio = await loadAudio(file, { ffmpeg: "/nonexistent/ffmpeg" });
      expect(audio.samples.length).toBe(samples.length);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("reads only the header of a WAV that ffmpeg has to convert (#1357)", async () => {
    const dir = await mkdtemp(join(tmpdir(), "mockingbird-wav-"));
    const whole = spyOn(wav, "readWavFile");
    try {
      const file = join(dir, "other.wav");
      const plain = encodeWav({ sampleRate: 48000, samples: new Int16Array(100) });
      // A recorder's padding first, of an odd size.
      const padded = Buffer.concat([
        plain.subarray(0, 12),
        Buffer.from([0x4a, 0x55, 0x4e, 0x4b, 3, 0, 0, 0, 1, 2, 3, 0]),
        plain.subarray(12),
      ]);
      const stereo = encodeWav({ sampleRate: 16000, samples: new Int16Array(100) });
      new DataView(stereo.buffer).setUint16(22, 2, true);
      for (const bytes of [plain, padded, stereo]) {
        await Bun.write(file, bytes);
        await expect(loadAudio(file, { ffmpeg: "/nonexistent/ffmpeg" })).rejects.toThrow(
          AudioDecodeError,
        );
      }
      expect(whole).not.toHaveBeenCalled();
      // At the asked rate it's read as it is, and one with no format goes to ffmpeg as before.
      await Bun.write(file, plain);
      const options = { ffmpeg: "/nonexistent/ffmpeg", sampleRate: 48000 };
      expect((await loadAudio(file, options)).samples.length).toBe(100);
      await Bun.write(file, plain.subarray(0, 12));
      await expect(loadAudio(file, options)).rejects.toThrow(AudioDecodeError);
    } finally {
      whole.mockRestore();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("reports a missing file as a filesystem error", async () => {
    await expect(loadAudio("/nonexistent/recording.wav")).rejects.toThrow(/ENOENT|No such file/);
  });

  test("reports a missing ffmpeg as AudioDecodeError", async () => {
    await expect(
      loadAudio(join(import.meta.dir, "load.test.ts"), { ffmpeg: "/nonexistent/ffmpeg" }),
    ).rejects.toThrow(AudioDecodeError);
  });
});

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("loadAudio with ffmpeg (integration)", () => {
  test("converts a 44.1 kHz stereo AAC file to 16 kHz mono", async () => {
    const dir = await mkdtemp(join(tmpdir(), "mockingbird-"));
    try {
      const m4a = join(dir, "hello.m4a");
      const convert = Bun.spawnSync([
        ...["ffmpeg", "-nostdin", "-v", "error", "-i", hello],
        ...["-c:a", "aac", "-ar", "44100", "-ac", "2", m4a],
      ]);
      expect(convert.exitCode).toBe(0);

      const audio = await loadAudio(m4a);
      expect(audio.sampleRate).toBe(16000);
      const seconds = audio.samples.length / 16000;
      expect(seconds).toBeGreaterThan(4.3);
      expect(seconds).toBeLessThan(4.8);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("reports an unreadable file as AudioDecodeError", async () => {
    await expect(loadAudio(join(import.meta.dir, "load.test.ts"))).rejects.toThrow(
      AudioDecodeError,
    );
  });
});
