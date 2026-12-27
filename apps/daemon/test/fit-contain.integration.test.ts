import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { edit } from "@mockingbird/timeline";
import { mcpTools } from "../src/mcp/tools.ts";

setDefaultTimeout(120_000);

/** A `contain` clip shows its whole picture inside the frame, on its background (#977). */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("fit: contain (#977)", () => {
  const dir = mkdtempSync(join(tmpdir(), "mb-fit-"));
  const at = (name: string) => join(dir, name);
  const tool = mcpTools(
    async () => ({}),
    () => {},
  ).find((t) => t.name === "render");
  const render = async (args: Record<string, unknown>) => {
    const said = String(await tool?.run(args));
    const file = said.match(/\/\S+?\.mp4/)?.[0];
    if (!file) throw new Error(said);
    return { said, file };
  };
  /** The colour of the pixel at `x`, `y` (0-1) of the frame `t` seconds in, as sent to a screen. */
  const pixel = (file: string, x: number, y: number, t = 0.5) => {
    const crop = `scale=in_color_matrix=bt709:out_range=pc,format=rgb24,crop=1:1:x=${x}*(iw-1):y=${y}*(ih-1)`;
    const { stdout } = Bun.spawnSync([
      ...["ffmpeg", "-v", "error", "-ss", String(t), "-i", file, "-frames:v", "1"],
      ...["-vf", crop, "-f", "rawvideo", "-"],
    ]);
    return [...stdout];
  };
  const near = (got: number[], want: number[]) => {
    expect(got).toHaveLength(3);
    for (const [i, v] of want.entries()) expect(Math.abs((got[i] as number) - v)).toBeLessThan(16);
  };
  const RED = [255, 0, 0];
  const BLUE = [0, 0, 255];
  const GREY = [64, 64, 64];
  const BLACK = [0, 0, 0];

  beforeAll(() => {
    // Wide, its left quarter red and its right quarter blue, which a 9:16 crop loses both of.
    const { exitCode, stderr } = Bun.spawnSync([
      ...["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=c=gray:s=640x360:r=30:d=3"],
      ...["-f", "lavfi", "-i", "sine=frequency=220:duration=3"],
      ...["-vf", "drawbox=w=160:h=ih:c=red:t=fill,drawbox=x=480:w=160:h=ih:c=blue:t=fill"],
      ...["-pix_fmt", "yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709"],
      ...["-color_trc", "bt709", at("wide.mp4")],
    ]);
    if (exitCode !== 0) throw new Error(stderr.toString());
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const project = (name: string, clip: Record<string, unknown>) => {
    const file = at(`${name}.json`);
    edit(file, [
      { op: "set", size: "360x640" },
      { op: "add", type: "clip", path: "wide.mp4", from: 0, to: 2, ...clip },
    ]);
    return file;
  };
  // The picture is 360x202 in the middle of 360x640: its rows are 0.34 to 0.66.
  const whole = (file: string, around: number[]) => {
    near(pixel(file, 0.03, 0.5), RED);
    near(pixel(file, 0.97, 0.5), BLUE);
    for (const y of [0.02, 0.28, 0.72, 0.98]) near(pixel(file, 0.5, y), around);
  };

  test("a wide clip shows whole in a vertical project, on black", async () => {
    const { said, file } = await render({ project: project("black", { fit: "contain" }) });
    whole(file, BLACK);
    expect(said).not.toContain("cropped");
  });

  test("on the colour given, which a grade on the clip leaves alone", async () => {
    const effects = [{ name: "color", exposure: 1 }];
    const file = project("grey", { fit: "contain", background: "#404040", effects });
    const out = (await render({ project: file })).file;
    for (const y of [0.02, 0.98]) near(pixel(out, 0.5, y), GREY);
    expect(pixel(out, 0.5, 0.5)[0]).toBeGreaterThan(150);
  });

  test("zoom punches into the picture, and moves do, in the same place", async () => {
    const zoomed = await render({ project: project("zoom", { fit: "contain", zoom: 2 }) });
    near(
      pixel(zoomed.file, 0.03, 0.5),
      GREY.map(() => 128),
    );
    near(pixel(zoomed.file, 0.5, 0.28), BLACK);
    const moves = [{ at: 1, zoom: 2 }];
    const moved = (await render({ project: project("moves", { fit: "contain", moves }) })).file;
    near(pixel(moved, 0.03, 0.5, 0), RED);
    near(pixel(moved, 0.03, 0.5, 1.5), [128, 128, 128]);
    near(pixel(moved, 0.5, 0.28, 1.5), BLACK);
  });

  test("beside a cropped clip, through a transition", async () => {
    const file = project("mixed", { fit: "contain", background: "#404040" });
    edit(file, [
      {
        ...{ op: "add", type: "clip", path: "wide.mp4", from: 0, to: 2 },
        transition: { type: "fade", duration: 0.5 },
      },
    ]);
    const out = (await render({ project: file })).file;
    near(pixel(out, 0.5, 0.02), GREY);
    near(pixel(out, 0.5, 0.02, 2.5), [128, 128, 128]);
  });

  test("clips cut from one video", async () => {
    const clips = [{ from: 0, to: 1, fit: "contain", background: "#404040" }];
    const { said, file } = await render({ path: at("wide.mp4"), clips, vertical: true });
    near(pixel(file, 0.5, 0.02), GREY);
    expect(said).not.toContain("cropped");
  });

  test("a wrong value is refused", async () => {
    const add = (clip: Record<string, unknown>) => () => project("bad", clip);
    expect(add({ fit: "cover" })).toThrow('fit must be "contain"');
    expect(add({ fit: "contain", background: "red" })).toThrow("background must be a colour");
    expect(add({ background: "#404040" })).toThrow('background needs fit: "contain"');
  });
});
