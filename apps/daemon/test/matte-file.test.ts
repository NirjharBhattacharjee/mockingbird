import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SubjectMatte } from "@mockingbird/matte";
import { cancellable } from "@mockingbird/motion/children";
import { inspectTools } from "../src/inspect/tools.ts";
import { MODNET_FILE } from "../src/install/download.ts";
import { renders } from "../src/workspace/renders.ts";

const track = inspectTools.find((t) => t.name === "track") as (typeof inspectTools)[7];
const [W, H, FPS] = [320, 180, 10];

const ff = (...args: string[]) => {
  const p = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", "-y", ...args]);
  if (p.exitCode) throw new Error(p.stderr.toString());
  return p.stdout;
};
/** How bright each frame of a video is, 0 to 255, as a player shows it. */
const greys = (file: string) => {
  const rgb = ff("-i", file, "-vf", "crop=2:2,format=rgb24", "-f", "rawvideo", "-");
  return Array.from({ length: rgb.length / 12 }, (_, i) => rgb[i * 12] as number);
};

/** Real ffmpeg, and a matte that is the frame's own red: no model (#976). */
describe.skipIf(!Bun.which("ffmpeg"))("track writes the person's matte", () => {
  let dir = "";
  let src = "";
  const saved = { ...process.env };
  const load = spyOn(SubjectMatte, "load");
  const model = () => join(dir, "models", MODNET_FILE.file);
  beforeAll(() => {
    dir = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-matte-file-")));
    process.env.MOCKINGBIRD_HOME = dir;
    delete process.env.MOCKINGBIRD_THREAD;
    mkdirSync(join(dir, "models"));
    writeFileSync(model(), "not a model");
    load.mockResolvedValue({
      matte: async (rgb: Uint8Array, width: number, height: number) =>
        Uint8Array.from({ length: width * height }, (_, i) => rgb[i * 3] as number),
    } as unknown as SubjectMatte);
    // Each frame is 8 levels brighter than the last, from black, so a frame's grey says which it is.
    src = join(dir, "talk.mp4");
    const ramp = `color=black:s=${W}x${H}:r=${FPS}:d=3,format=gbrp,geq=r='8*N':g='8*N':b='8*N'`;
    ff("-f", "lavfi", "-i", ramp, "-crf", "4", "-pix_fmt", "yuv420p", src);
  });
  afterAll(() => {
    load.mockRestore();
    process.env = saved;
    rmSync(dir, { recursive: true, force: true });
  });
  /** The frames of the source a matte's are, by how bright each is. */
  const shown = (file: string) => greys(file).map((g) => Math.round(g / 8));
  const run = (args: object) => track.run({ path: src, ...args });

  test("its frames are the stretch's, each a keyframe, as big as the picture", async () => {
    const matte = join(dir, "a-matte.mp4");
    const heard: number[] = [];
    const call = { progress: (done: number) => heard.push(done) };
    const said = await track.run({ path: src, from: 1, to: 2, matte }, call);
    expect(said).toContain(`${matte}: the person from 1 to 2 s`);
    expect(shown(matte)).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
    const entries = "stream=width,height:packet=flags";
    const probed = Bun.spawnSync([
      ...["ffprobe", "-v", "error", "-show_entries", entries, "-of", "json", matte],
    ]);
    const { streams, packets } = JSON.parse(probed.stdout.toString());
    expect(streams[0]).toMatchObject({ width: W, height: H });
    expect(packets.every((p: { flags: string }) => p.flags.startsWith("K"))).toBe(true);
    expect(heard.at(-1)).toBe(1);
  });

  test("a time between two frames starts on the one a clip cut there opens on", async () => {
    const matte = join(dir, "b-matte.mp4");
    await run({ from: 1.06, to: 1.36, matte });
    expect(shown(matte)).toEqual([11, 12, 13]);
  });

  test("off a grid of frames, it holds the frame on screen", async () => {
    // Frames 0 to 4, then nothing until frame 15.
    const gaps = join(dir, "screen.mkv");
    const cut = "select='lt(n,5)+gte(n,15)'";
    ff("-i", src, "-vf", cut, "-fps_mode", "passthrough", "-crf", "4", gaps);
    const matte = join(dir, "c-matte.mp4");
    await track.run({ path: gaps, from: 1.2, to: 1.8, matte });
    const frames = shown(matte);
    expect(frames[0]).toBe(4);
    expect(frames.at(-1)).toBe(17);
    expect(frames.filter((f) => f === 4).length / frames.length).toBeCloseTo(0.5, 1);
  });

  test("without the model it says how to get it, writes nothing, and a box is still followed", async () => {
    rmSync(model());
    const matte = join(dir, "d-matte.mp4");
    try {
      await expect(run({ from: 0, to: 1, matte })).rejects.toThrow(
        "mockingbird models pull modnet",
      );
      expect(existsSync(matte)).toBe(false);
      const box = { x: 0.4, y: 0.4, w: 0.1, h: 0.1 };
      expect(JSON.parse(await run({ from: 0, to: 1, box })).points.length).toBeGreaterThan(4);
    } finally {
      writeFileSync(model(), "not a model");
    }
  });

  test("cancelled, it leaves no file", async () => {
    const matte = join(dir, "e-matte.mp4");
    const stop = new AbortController();
    const call = { progress: () => stop.abort() };
    const made = cancellable(stop.signal, () =>
      track.run({ path: src, from: 0, to: 3, matte }, call),
    );
    await expect(made).rejects.toThrow();
    expect(existsSync(matte)).toBe(false);
  });

  test("a file that's there, another kind of name, or a box as well is refused", async () => {
    const there = join(dir, "f-matte.mp4");
    writeFileSync(there, "mine");
    await expect(run({ from: 0, to: 1, matte: there })).rejects.toThrow("already exists");
    expect(await Bun.file(there).text()).toBe("mine");
    const matte = join(dir, "talk.mp4");
    await expect(run({ from: 0, to: 1, matte })).rejects.toThrow("ends in -matte.mp4");
    const box = { x: 0, y: 0, w: 0.1, h: 0.1 };
    await expect(run({ from: 0, to: 1, box, matte: there })).rejects.toThrow("not both");
    await expect(run({ from: 0, to: 1 })).rejects.toThrow("Give `box`");
    await expect(run({ from: 0, to: 1, matte: "talk-matte.mp4" })).rejects.toThrow("absolute path");
  });

  test("in a thread it lands beside the page, and isn't shown as a render", async () => {
    const thread = join(dir, "threads", "show", "one");
    const video = join(thread, "videos", "Talk");
    mkdirSync(video, { recursive: true });
    process.env.MOCKINGBIRD_THREAD = thread;
    try {
      const matte = join(video, "talk-matte.mp4");
      await run({ from: 0, to: 0.5, matte });
      expect(shown(matte)).toEqual([0, 1, 2, 3, 4]);
      ff("-i", matte, "-c", "copy", join(video, "cut.mp4"));
      expect(renders(thread).map((r) => r.name)).toEqual(["videos/Talk/cut.mp4"]);
      const outside = join(dir, "g-matte.mp4");
      await expect(run({ from: 0, to: 0.5, matte: outside })).rejects.toThrow(
        "writes only in this folder",
      );
      expect(existsSync(outside)).toBe(false);
    } finally {
      delete process.env.MOCKINGBIRD_THREAD;
    }
  });
});
