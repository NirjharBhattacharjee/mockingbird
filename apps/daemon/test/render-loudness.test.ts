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
  expect(levelledNote({ measured: -22, reached: -22, clamped: false, off: true })).toBe(
    ", sound left at -22.0 LUFS",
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

test("a source needing 30 dB after rounding to 0.1 is not called clamped (#508)", async () => {
  const measured: Record<string, number> = { "/just.mp4": -44.04, "/over.mp4": -44.06 };
  const paths = ["/just.mp4", "/over.mp4"];
  const gains = await levelGains(paths, -14, async (p) => measured[p] ?? -Infinity);
  expect(gains.get("/just.mp4")?.db).toBe(30);
  expect(levelNote(["/just.mp4"], gains, -14)).toBe("");
  expect(levelNote(["/over.mp4"], gains, -14)).toBe(
    "level gain clamped at 30 dB for over.mp4 (-44.1 LUFS, +30 dB)",
  );
});

test("level measures up to four sources at once, each once, in order (#330)", async () => {
  let running = 0;
  let most = 0;
  const asked: string[] = [];
  const paths = ["/1.mp4", "/2.mp4", "/1.mp4", "/3.mp4", "/4.mp4", "/5.mp4", "/6.mp4"];
  const gains = await levelGains(paths, -14, async (p) => {
    asked.push(p);
    most = Math.max(most, ++running);
    await Bun.sleep(5);
    running--;
    return -20 - Number(p[1]);
  });
  expect(most).toBe(4);
  expect(asked.sort()).toEqual(["/1.mp4", "/2.mp4", "/3.mp4", "/4.mp4", "/5.mp4", "/6.mp4"]);
  expect([...gains.keys()]).toEqual(["/1.mp4", "/2.mp4", "/3.mp4", "/4.mp4", "/5.mp4", "/6.mp4"]);
  expect(gains.get("/6.mp4")).toEqual({ measured: -26, db: 12 });
});

test("level brings each source to the target once, within 30 dB (#265)", async () => {
  const loud: Record<string, number> = {
    "/a.mp4": -39.7,
    "/b.mp4": -14.2,
    "/c.mp4": -55,
    "/mute.mp4": -Infinity,
    "/card.mp4": -70,
  };
  const seen: string[] = [];
  const paths = ["/a.mp4", "/b.mp4", "/a.mp4", "/c.mp4", "/mute.mp4", "/card.mp4"];
  const gains = await levelGains(paths, -16, async (p) => {
    seen.push(p);
    return loud[p] ?? -Infinity;
  });
  // Each source measured once.
  expect(seen).toEqual(["/a.mp4", "/b.mp4", "/c.mp4", "/mute.mp4", "/card.mp4"]);
  expect(gains.get("/a.mp4")).toEqual({ measured: -39.7, db: 23.7 });
  expect(gains.get("/b.mp4")?.db).toBe(-1.8);
  expect(gains.get("/c.mp4")?.db).toBe(30);
  // Silence, or a card with no sound, is left alone.
  expect(gains.has("/mute.mp4")).toBe(false);
  expect(gains.has("/card.mp4")).toBe(false);
});
