import { expect, test } from "bun:test";
import { levelGains, levelledNote, levelNote } from "../src/render/loudness.ts";

test("render's result says the loudness it found and reached (#359)", () => {
  expect(levelledNote({ measured: -28.04, reached: -14.02, clamped: false })).toBe(
    ", sound -28.0 LUFS, brought to -14.0 LUFS",
  );
  expect(levelledNote({ measured: -55.7, reached: -25.7, clamped: true })).toBe(
    ", sound -55.7 LUFS, brought to -25.7 LUFS (gain clamped at +30 dB)",
  );
  expect(levelledNote({ measured: -Infinity, reached: -70, clamped: false })).toBe(
    ", no sound loud enough to level",
  );
});

test("a project's level names the sources it skipped or clamped (#359)", async () => {
  const loud: Record<string, number> = { "/a.mp4": -20, "/c.mp4": -55, "/mute.mp4": -Infinity };
  const paths = ["/a.mp4", "/c.mp4", "/mute.mp4", "/a.mp4"];
  const gains = await levelGains(paths, -14, async (p) => loud[p] ?? -Infinity);
  expect(levelNote(paths, gains, -14)).toBe(
    "level skipped mute.mp4: silent or under -60 LUFS; level gain clamped at 30 dB for c.mp4 (-55.0 LUFS, +30 dB)",
  );
  expect(levelNote(["/a.mp4"], gains, -14)).toBe("");
});
