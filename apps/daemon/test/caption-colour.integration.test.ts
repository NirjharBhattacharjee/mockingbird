import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { captionStyle } from "@mockingbird/captions";
import { render } from "../src/render/cut.ts";

const MODES = { final: {}, draft: { draft: true, kind: "draft" }, cached: { cache: true } };
const COLOURS = { "#ff0000": [255, 0, 0], "#00ff00": [0, 255, 0], "#0000ff": [0, 0, 255] };
const SIZES = [
  [1280, 720],
  [640, 480],
] as const;

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("clips with no colour tag (#1212)", () => {
  let dir = "";
  let count = 0;
  const at = (name: string) => join(dir, name);
  const run = (...cmd: string[]) => {
    const p = Bun.spawnSync(cmd);
    if (p.exitCode !== 0) throw new Error(p.stderr.toString());
    return p.stdout;
  };
  const ffmpeg = (...args: string[]) => run("ffmpeg", "-nostdin", "-v", "error", "-y", ...args);
  /** BT.709 pictures in a file tagged `tag`, a keyframe each second. */
  const made = (source: string, tag: string, name: string) => {
    const set = `format=yuv420p,setparams=colorspace=${tag}:range=tv`;
    const vf = `scale=out_color_matrix=bt709:out_range=tv,${set}`;
    ffmpeg("-f", "lavfi", "-i", source, "-vf", vf, "-crf", "10", "-g", "30", "-bf", "0", at(name));
  };
  const frame = (file: string, n: number, vf: string, pix: string) => {
    const raw = ["-frames:v", "1", "-f", "rawvideo", "-pix_fmt", pix, "-"];
    return ffmpeg("-i", file, "-vf", `select='eq(n,${n})'${vf}`, ...raw);
  };
  const tagOf = (file: string) => {
    const show = ["-select_streams", "v:0", "-show_entries", "stream=color_space"];
    return run("ffprobe", "-v", "error", ...show, "-of", "csv=p=0", file)
      .toString()
      .trim();
  };
  /** How far frame `n` of `out` is from the clip's own `m`, in the file's own numbers. */
  const moved = (out: string, n: number, clip: string, m: number, small = false) => {
    const a = frame(out, n, "", "yuv420p");
    const b = frame(at(clip), m, small ? ",scale=iw/2:ih/2" : "", "yuv420p");
    return a.reduce((sum, v, i) => sum + Math.abs(v - (b[i] as number)), 0) / a.length;
  };

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mb-untagged-"));
    for (const [w, h] of SIZES) {
      made(`color=0x303030:s=${w}x${h}:r=30:d=0.4`, "unknown", `flat-${w}.mp4`);
      for (const tag of ["unknown", "bt709"]) {
        made(`testsrc2=s=${w}x${h}:r=30:d=0.4`, tag, `${tag}-${w}.mp4`);
      }
    }
    for (const tag of ["unknown", "bt709"]) made("testsrc2=s=640x360:r=30:d=8", tag, `${tag}.mp4`);
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  test.each(SIZES)(
    "coloured captions and texts over a %dx%d one keep their colours",
    async (w) => {
      for (const [mode, how] of Object.entries(MODES)) {
        for (const [colour, want] of [...Object.entries(COLOURS), ["#808080", [128, 128, 128]]]) {
          const c = colour as string;
          const style = { ...captionStyle("pill"), fill: c, active: c, pill: c, stroke: c };
          const line = "*MMMMMM*";
          for (const over of [
            { captions: `1\n00:00:00,000 --> 00:00:00,400\n${line}\n` },
            { texts: [{ from: 0, to: 0.4, text: line, y: 0.7 }] },
          ]) {
            const out = at(`words-${count++}.mp4`);
            const clips = [{ from: 0, to: 0.4 }];
            await render(at(`flat-${w}.mp4`), clips, { ...how, ...over, captionStyle: style, out });
            const rgb = frame(out, 5, ",scale=in_color_matrix=bt709", "rgb24");
            // What most of the words' pixels are: any that isn't the grey under them.
            const seen = new Map<string, number>();
            for (let i = 0; i < rgb.length; i += 3) {
              const px = [...rgb.subarray(i, i + 3)];
              if (px.every((v) => Math.abs(v - 48) < 12)) continue;
              seen.set(px.join(), (seen.get(px.join()) ?? 0) + 1);
            }
            const [most = "none"] = [...seen].sort((a, b) => b[1] - a[1])[0] ?? [];
            const got = most.split(",").map(Number);
            const right = (want as number[]).every((v, i) => Math.abs(v - (got[i] as number)) <= 3);
            expect([mode, Object.keys(over)[0], c, right || most]).toEqual([
              ...[mode, Object.keys(over)[0], c],
              true,
            ]);
          }
        }
      }
    },
    240_000,
  );

  test.each(SIZES)(
    "beside a BT.709 clip, %dx%d ones keep their own colours, and an edit of only them has no tag",
    async (w) => {
      for (const tags of [["bt709", "unknown", "unknown"], ["unknown", "bt709"], ["unknown"]]) {
        for (const [mode, how] of Object.entries(MODES)) {
          const out = at(`beside-${count++}.mp4`);
          const clips = tags.map((t) => ({ path: at(`${t}-${w}.mp4`), from: 0, to: 0.4 }));
          // An effect on the last, so the cached render is made of segments.
          const last = clips.at(-1) as (typeof clips)[0];
          const more = { ...last, effects: [{ name: "blur", radius: 1 }] };
          await render(at(`${tags[0]}-${w}.mp4`), [...clips, more], { ...how, out });
          const off = tags.map((t, i) =>
            moved(out, i * 12 + 5, `${t}-${w}.mp4`, 5, mode === "draft"),
          );
          expect([mode, ...tags, off.every((n) => n < 1) || off]).toEqual([mode, ...tags, true]);
          expect(tagOf(out)).toBe(tags.length > 1 ? "bt709" : "unknown");
        }
      }
    },
    120_000,
  );

  test("a BT.709 clip is still copied with an untagged one after it", async () => {
    const out = at("copied.mp4");
    const clips = ["bt709.mp4", "unknown.mp4"].map((f) => ({ path: at(f), from: 0.5, to: 7.5 }));
    await render(at("bt709.mp4"), clips, { out });
    expect(moved(out, 105, "bt709.mp4", 120)).toBe(0);
    expect(moved(out, 315, "unknown.mp4", 120)).toBeLessThan(1);
  }, 60_000);
});
