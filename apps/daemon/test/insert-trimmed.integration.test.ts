import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { edit, load } from "@mockingbird/timeline";
import { mcpTools } from "../src/mcp/tools.ts";

/** An insert on a clip whose start is trimmed in plays from that far into its source (#645). */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  "a trimmed clip's insert (integration)",
  () => {
    let dir = "";
    let ramp = "";
    let video = "";
    const saved = process.env.MOCKINGBIRD_HOME;
    const ffmpeg = (args: string[]) => {
      const run = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", "-y", ...args]);
      if (run.exitCode !== 0) throw new Error(run.stderr.toString());
      return run.stdout;
    };
    /** The mean brightness (0-255) of `file`'s frame `at` seconds in. */
    const level = (file: string, at: number) =>
      ffmpeg([
        "-ss",
        String(at),
        "-i",
        file,
        "-frames:v",
        "1",
        "-vf",
        "scale=1:1:flags=area,format=gray",
        "-f",
        "rawvideo",
        "-",
      ])[0] as number;
    beforeAll(() => {
      dir = mkdtempSync(join(tmpdir(), "mb-insert-trimmed-"));
      const home = join(dir, "home");
      mkdirSync(home);
      const real = join(homedir(), ".mockingbird");
      for (const d of ["bin", "models", "fonts"])
        if (existsSync(join(real, d))) symlinkSync(join(real, d), join(home, d));
      process.env.MOCKINGBIRD_HOME = home;
      video = join(dir, "picture.mp4");
      ffmpeg(["-f", "lavfi", "-i", "color=black:size=320x180:rate=25:duration=10", video]);
      // Brighter by 40 a second: a frame's brightness says how far into the file it is.
      ramp = join(dir, "ramp.mp4");
      ffmpeg([
        "-f",
        "lavfi",
        "-i",
        "nullsrc=size=320x180:rate=25:duration=6,geq=lum='16+40*T':cb=128:cr=128",
        "-pix_fmt",
        "yuv420p",
        ramp,
      ]);
    });
    afterAll(() => {
      if (saved === undefined) delete process.env.MOCKINGBIRD_HOME;
      else process.env.MOCKINGBIRD_HOME = saved;
      rmSync(dir, { recursive: true, force: true });
    });

    test("its first frame is its source's 1.5 s in, after a trim hid 1.5 s of it", async () => {
      const file = join(dir, "v", "project.json");
      edit(file, [
        { op: "add", type: "clip", id: "c1", path: video, from: 0, to: 8 },
        { op: "add", type: "insert", id: "b1", path: ramp, clip: "c1", from: 1, to: 5 },
        { op: "trim", id: "c1", from: 2.5 },
      ]);
      const { project } = load(file);
      expect(project.inserts[0]).toMatchObject({ from: 0, trimmed: 1.5 });
      // An insert is a graphic, which render holds for an approved look: this one is skipped.
      writeFileSync(file, JSON.stringify({ ...project, look: { skipped: true } }));
      const render = mcpTools(
        async () => ({}),
        () => {},
      ).find((t) => t.name === "render") as {
        run: (a: Record<string, unknown>) => Promise<string>;
      };
      const out = join(dir, "out.mp4");
      await render.run({ project: file, out });
      const [first, at, start] = [level(out, 0), level(ramp, 1.5), level(ramp, 0)];
      console.log(`first frame ${first}, source at 1.5 s ${at}, source at 0 s ${start}`);
      expect(Math.abs(first - at)).toBeLessThanOrEqual(3);
      expect(at - start).toBeGreaterThan(40);
    }, 120_000);

    test("a page insert a trim hid 1.5 s of starts on the page's 1.5 s frame (#649)", async () => {
      // Grey brighter by 40 a second, as the ramp above, drawn by the page's clock.
      const page = join(dir, "ramp.html");
      writeFileSync(
        page,
        `<body style="margin:0"><script>mockingbird.draw = (t) => {
          const l = Math.round(16 + 40 * t);
          document.body.style.background = "rgb(" + l + "," + l + "," + l + ")";
        };</script></body>`,
      );
      const file = join(dir, "p", "project.json");
      edit(file, [
        { op: "add", type: "clip", id: "c1", path: video, from: 0, to: 8 },
        { op: "add", type: "overlay", id: "o1", page, clip: "c1", from: 1, to: 5 },
        { op: "trim", id: "c1", from: 2.5 },
      ]);
      const { project } = load(file);
      expect(project.inserts[0]).toMatchObject({ from: 0, trimmed: 1.5 });
      writeFileSync(file, JSON.stringify({ ...project, look: { skipped: true } }));
      const render = mcpTools(
        async () => ({}),
        () => {},
      ).find((t) => t.name === "render") as {
        run: (a: Record<string, unknown>) => Promise<string>;
      };
      const out = join(dir, "page.mp4");
      await render.run({ project: file, out });
      const [first, later] = [level(out, 0), level(out, 1)];
      console.log(`page: first frame ${first}, 1 s later ${later}`);
      // The page at 1.5 s (76), not its first frame (16) or 3 s (136, trimmed twice), playing on.
      expect(Math.abs(first - 76)).toBeLessThanOrEqual(12);
      expect(Math.abs(later - first - 40)).toBeLessThanOrEqual(12);
    }, 120_000);
  },
);
