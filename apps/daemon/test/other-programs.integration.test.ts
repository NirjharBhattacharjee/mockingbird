import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { edit } from "@mockingbird/timeline";
import { PLUGIN } from "../src/guide.ts";
import { mcpTools } from "../src/mcp/tools.ts";

const [W, H] = [1920, 1080];
const SHOT = [200, 50, 50];
const FOOTAGE = [32, 80, 160];
const FRAMES = 6;
const dir = mkdtempSync(join(tmpdir(), "mb-programs-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const run = (...cmd: string[]) => {
  const p = Bun.spawnSync(cmd, { cwd: dir, stdin: "ignore" });
  if (p.exitCode) throw new Error(p.stderr.toString());
  return p.stdout;
};
const ffmpeg = (...args: string[]) => run("ffmpeg", "-nostdin", "-v", "error", "-y", ...args);

/** The playbook's command, run as it's written, on frames a program drew. */
const written = async () => {
  const page = await Bun.file(join(PLUGIN, "skills", "motion-graphics", "SKILL.md")).text();
  const command = page.match(/```sh\n(\.\/draw \| ffmpeg[^`]*)```/)?.[1];
  if (!command) throw new Error("the playbook has no command");
  return command.replace("./draw", "cat frames.raw");
};

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("a clip another program drew (#986)", () => {
  beforeAll(() => {
    // Red on the left, half-clear red on the right, nothing between.
    const frame = Buffer.alloc(W * H * 4);
    for (let i = 0; i < W * H; i++) {
      const x = (i % W) / W;
      if (x < 1 / 3 || x > 2 / 3) frame.set([...SHOT, x < 1 / 3 ? 255 : 128], i * 4);
    }
    writeFileSync(join(dir, "frames.raw"), Buffer.concat(Array(FRAMES).fill(frame)));
    const tags = "setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv";
    const vf = `scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,${tags}`;
    const footage = `color=c=0x2050A0:s=${W}x${H}:r=30:d=0.2,format=rgb24`;
    ffmpeg("-f", "lavfi", "-i", footage, "-vf", vf, "-qp", "0", "footage.mp4");
  });

  /** The render's colour at the left, the middle and the right, with `clip` over graded footage. */
  const over = async (clip: string) => {
    const [project, out] = [join(dir, `${clip}.json`), join(dir, `${clip}.mp4`)];
    const grade = { name: "grade", exposure: 0 };
    edit(project, [
      { op: "set", size: `${W}x${H}`, fps: 30 },
      {
        op: "add",
        type: "clip",
        path: join(dir, "footage.mp4"),
        from: 0,
        to: 0.2,
        effects: [grade],
      },
      { op: "add", type: "insert", path: join(dir, clip), from: 0, to: 0.2 },
    ]);
    const tools = mcpTools(
      async () => ({}),
      () => {},
    );
    await tools.find((t) => t.name === "render")?.run({ project, out });
    const vf = "select='eq(n,3)',scale=in_color_matrix=bt709,format=rgb24";
    const raw = ffmpeg("-i", out, "-vf", vf, "-frames:v", "1", "-f", "rawvideo", "-");
    return [0.1, 0.5, 0.9].map((x) => {
      const i = (Math.floor(H / 2) * W + Math.floor(x * W)) * 3;
      return [...raw.subarray(i, i + 3)];
    });
  };
  const off = (got: number[] | undefined, want: number[]) =>
    Math.max(...want.map((v, i) => Math.abs(v - (got?.[i] ?? 999))));
  const half = SHOT.map((v, i) => (v + (FOOTAGE[i] as number)) / 2);

  test("the playbook's command keeps its colours, and its clear parts show the footage", async () => {
    run("sh", "-c", await written());
    const [red, clear, both] = await over("title-1.mov");
    expect(off(red, SHOT)).toBeLessThanOrEqual(2);
    expect(off(clear, FOOTAGE)).toBeLessThanOrEqual(2);
    expect(off(both, half)).toBeLessThanOrEqual(4);
  }, 120_000);

  test("so do PNG frames in a .mov, with no filter", async () => {
    const command = (await written())
      .replace(/-vf "[^"]*"/, "")
      .replace(/-c:v .* title-1/, "-c:v png title-2");
    run("sh", "-c", command);
    const [red, clear, both] = await over("title-2.mov");
    expect(off(red, SHOT)).toBeLessThanOrEqual(2);
    expect(off(clear, FOOTAGE)).toBeLessThanOrEqual(2);
    expect(off(both, half)).toBeLessThanOrEqual(4);
  }, 120_000);

  test("and H.264 for a clip that fills the frame", async () => {
    const command = (await written())
      .replace("yuva444p10le", "yuv420p")
      .replace(/-c:v .* title-1/, "-c:v libx264 -crf 12 title-3");
    run("sh", "-c", command);
    const [red] = await over("title-3.mov");
    expect(off(red, SHOT)).toBeLessThanOrEqual(2);
  }, 120_000);
});
