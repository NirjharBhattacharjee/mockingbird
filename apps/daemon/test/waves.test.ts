import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { WorkspaceThread } from "@mockingbird/store";
import { compile, edit, load, type Project } from "@mockingbird/timeline";
import { WAVE_RATE } from "@mockingbird/wire";
import { place } from "../src/render/place.ts";
import { timeline, withRate } from "../src/workspace/timeline-view.ts";
import { canSound, peaks, unstuck, waveFile } from "../src/workspace/waves.ts";
import { cleanup, NO_PICTURE, NOT_PLAIN, setup } from "./workspace-setup.ts";

/** How loud a file is all along, and where the page draws it: what needs no ffmpeg. */

let dir = "";
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "mb-waves-"));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));
afterEach(cleanup);

const bytes = (samples: number[]) => new Uint8Array(Int16Array.from(samples).buffer);

test("each byte is the root of the loudest sample of its hundredth of a second, up or down", () => {
  const each = 4;
  const samples = [0, 0, 0, 0, 100, -32768, 5, 0, 0, 16384, 0, 0, 0, -8192];
  const want = [0, 255, 180, 128]; // 1, a half and a quarter; the last is only partly there
  const whole = peaks(WAVE_RATE * each);
  whole.add(bytes(samples));
  expect([...whole.end()]).toEqual(want);
  // However the pipe cuts it, inside a sample too.
  for (const size of [1, 3, 5, 7]) {
    const cut = peaks(WAVE_RATE * each);
    const all = bytes(samples);
    for (let i = 0; i < all.length; i += size) cut.add(all.subarray(i, i + size));
    cut.add(new Uint8Array());
    expect([...cut.end()]).toEqual(want);
  }
  expect(peaks().end()).toEqual(new Uint8Array());
});

test("one stuck with its pipe open gives up its turn once it's ended", async () => {
  const never = new Promise<string>(() => {});
  const stuck = { exited: Promise.reject<number>(new Error("made no progress")) };
  await expect(unstuck(stuck, never)).rejects.toThrow("made no progress");
  // One that ended before the last of its output was read still gives all of it.
  const late = Bun.sleep(20).then(() => "all of it");
  expect(await unstuck({ exited: Promise.resolve(0) }, late)).toBe("all of it");
});

test("only what can have a sound of its own is asked for one", () => {
  const can = ["a.mp4", "a.MOV", "a.ts", "a.m2ts", "a.mxf", "a.mka", "a.opus", "take 1.final.mp3"];
  expect(can.filter((f) => !canSound(`/x/${f}`))).toEqual([]);
  expect(["a.png", "a.HEIC", "a.gif", "a.bmp", "a.ttf"].filter((f) => canSound(`/x/${f}`))).toEqual(
    [],
  );
});

/** The page's timeline of `ops`, whose files are under `dir`, for a thread in `dir`. */
function drawn(name: string, ops: unknown[], change = (_: Project) => {}) {
  const file = join(dir, "videos", name, "project.json");
  mkdirSync(join(dir, "footage"), { recursive: true });
  for (const f of ["a.mp4", "pic.png", "song.mp3"]) writeFileSync(join(dir, "footage", f), "x");
  edit(file, ops);
  const { project } = load(file);
  change(project);
  const thread = { id: "t 1", dir } as WorkspaceThread;
  return { file, project, thread, tl: timeline(thread, name, file, project) };
}
const A = "../../footage/a.mp4";

test("a J or L cut's voice is drawn where the render plays it, at any speed", async () => {
  const clip = (from: number, to: number, more = {}) => ({
    ...{ op: "add", type: "clip", path: A, from, to },
    ...more,
  });
  const { file, project, thread, tl } = drawn("cuts", [
    clip(10, 14),
    clip(20, 24, { lead: 0.5 }), // a J cut: heard before it's seen
    clip(30, 36, { lead: -0.4, speed: 2 }), // an L cut into a fast clip
    clip(40, 43, { lead: 0.25, speed: 0.5 }),
    clip(50, 54),
    clip(60, 64, { transition: { type: "fade", duration: 1 } }),
    clip(70, 72),
  ]);
  const heard = tl.clips.map((c) => c.heard);
  expect(heard[1]).toMatchObject({ start: 3.5, from: 19.5 });
  // It gives the next one's 0.4 s of L cut to its end: 4 + 0.5 + 0.4.
  expect(heard[1]?.length).toBeCloseTo(4.9, 6);
  // Its sound starts 0.4 s of the video in, 0.8 s of its source, and gives 0.25 s to the next.
  expect(heard[2]?.start).toBeCloseTo(8.4, 6);
  expect(heard[2]?.from).toBeCloseTo(30.8, 6);
  // One next to no cut like that is heard just where it's seen, a transition's two sides too.
  expect(heard.slice(4)).toEqual([undefined, undefined, undefined]);
  expect(tl.clips.map((c) => c.over)).toEqual([...Array(5).fill(undefined), 1, undefined]);
  // Both sides of a cut have it, and they meet where one voice gives way to the other.
  expect(heard.slice(0, 4).map((h) => !!h)).toEqual([true, true, true, true]);
  for (const [i, h] of heard.slice(1, 4).entries()) {
    const before = heard[i] as NonNullable<typeof h>;
    expect(before.start + before.length).toBeCloseTo(h?.start as number, 6);
  }
  // None of it needs a frame rate; it's the same with one.
  expect(project.fps).toBeUndefined();
  for (const fps of [24, 29.97, 60]) {
    const rated = { ...project, fps };
    const again = await withRate(timeline(thread, "cuts", file, rated), file, rated);
    expect(again.clips.map((c) => c.heard)).toEqual(heard);
    for (const [i, c] of place(compile(project, dirname(file)).clips, fps).entries()) {
      const bar = tl.clips[i] as (typeof tl.clips)[number];
      const { start, length } = bar.heard ?? bar;
      // A frame for the cut and half of one for its sound, as `place` rounds them.
      expect(Math.abs(c.heard.from / fps - start)).toBeLessThanOrEqual(1.5 / fps + 1e-6);
      expect(Math.abs(c.heard.to / fps - start - length)).toBeLessThanOrEqual(1.5 / fps + 1e-6);
    }
  }
});

test("clips and sounds have their wave's address, and a sound how it's played", () => {
  const outside = join(mkdtempSync(join(dir, "else-")), "b.mp4");
  writeFileSync(outside, "x");
  // How a trim of the clip it's tied to leaves it.
  const skipped = (p: Project) => Object.assign(p.audio[1] as object, { skip: 2.5 });
  const ops = [
    { op: "add", type: "clip", path: A, from: 0, to: 4 },
    { op: "add", type: "clip", path: outside, from: 0, to: 4 },
    { op: "add", type: "clip", path: "../../footage/pic.png", from: 0, to: 1 },
    { op: "add", type: "clip", path: "../../footage/gone.mp4", from: 0, to: 1 },
    { op: "add", type: "audio", path: "../../footage/song.mp3", at: 0 },
    {
      ...{ op: "add", type: "audio", path: "../../footage/song.mp3", at: 1 },
      ...{ volume: 0, loop: true },
    },
    { op: "add", type: "audio", path: "../../footage/gone.mp3", at: 0 },
  ];
  const { tl } = drawn("bars", ops, skipped);
  const at = (f: string) => new RegExp(`^/api/threads/t%201/wave\\?file=footage%2F${f}&v=1-\\d+$`);
  const waves = tl.clips.map((c) => c.wave);
  expect(waves[0]).toMatch(at("a.mp4"));
  // This thread's folder holds it, so it's named from there.
  expect(waves[1]).toMatch(/^\/api\/threads\/t%201\/wave\?file=else-/);
  expect(waves.slice(2)).toEqual([undefined, undefined]); // a photo, and one that's gone
  const [plain, played, gone] = tl.sound ?? [];
  expect(plain?.wave).toMatch(at("song.mp3"));
  expect(["skip", "volume", "loop"].filter((k) => k in (plain ?? {}))).toEqual([]);
  expect(played).toMatchObject({ skip: 2.5, volume: 0, loop: true });
  expect(gone).toMatchObject({ missing: "gone.mp3" });
  expect(gone?.wave).toBeUndefined();
});

test("the wave's route takes only the thread's own files, and refuses in words", async () => {
  const { r, base, dir: folder, thread, file, video } = await setup();
  const get = async (url: string, token = r.token) => {
    const res = await fetch(base + url, { headers: { authorization: `Bearer ${token}` } });
    const { error = "" } = (await res.json().catch(() => ({}))) as { error?: string };
    expect(error).not.toMatch(NOT_PLAIN);
    return { status: res.status, error };
  };
  const wave = (name: string, k = "") =>
    get(`/api/threads/${thread}/wave?file=${encodeURIComponent(name)}${k}`);
  expect((await get(`/api/threads/${thread}/wave?file=footage%2Fa.mp4`, "no")).status).toBe(403);
  // Neither by its whole path nor a way out, unless the server signed it.
  const other = join(mkdtempSync(join(dir, "own-")), "b.mp4");
  writeFileSync(other, "not a video");
  expect((await wave(other)).status).toBe(400);
  expect((await wave(other, `&k=${"0".repeat(64)}`)).status).toBe(400);
  expect((await wave("../../b.mp4")).status).toBe(400);
  edit(file, [{ op: "add", type: "clip", path: other, from: 0, to: 1 }]);
  const signed = (await video()).timelines[0]?.clips.at(-1)?.wave ?? "";
  expect(signed).toContain("&k=");
  expect((await get(signed)).status).toBe(NO_PICTURE);

  expect(await wave("footage/none.mp4")).toMatchObject({ status: 410 });
  writeFileSync(join(folder, "pic.png"), "x");
  expect(await wave("pic.png")).toMatchObject({
    status: 400,
    error: "That file isn't a video or a sound.",
  });
  const path = process.env.PATH;
  process.env.PATH = "";
  try {
    const { status, error } = await wave("footage/a.mp4");
    expect(status).toBe(501);
    expect(error).toContain("ffmpeg");
    expect(await waveFile(dir, other)).toBeUndefined();
  } finally {
    process.env.PATH = path;
  }
}, 20_000);
