import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ffmpeg } from "../blind/versions.ts";
import { call, calls } from "./call.ts";
import { type Fault, NONE } from "./fault.ts";
import { encode, keyFolder, writeProject, writeTool } from "./make.ts";
import { Broken, castLeft, engineAt, finished, medianStops } from "./measure.ts";
import { sheets } from "./result.ts";
import { cutsInside } from "./still.ts";

/** Faults planted in a synthetic grey ramp: they're there in the file, and the right grade takes them out of it. */
/** The checkout whose tools and maths are tried: this one, or `EYES_ENGINE`. */
const ROOT = process.env.EYES_ENGINE ?? join(import.meta.dir, "../..");
const dir = mkdtempSync(join(tmpdir(), "eval-eyes-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const [W, H] = [640, 360];
const engine = await engineAt(ROOT);
const source = join(dir, "source.mkv");
const home = join(dir, "home");

/** How far `clip` through `effects` is from grey, and its median light, in stops, off its pixels. */
async function read(clip: string, effects: { name: string }[] = []) {
  const p = await finished(engine, clip, effects, W, H, home);
  const sum = [0, 0, 0];
  for (let i = 0; i < p.rgb.length; i++) sum[i % 3] = (sum[i % 3] ?? 0) + (p.rgb[i] ?? 0);
  const [r = 0, g = 0, b = 0] = sum.map((v) => 2.4 * Math.log2(v));
  return { warm: r - b, green: g - (r + b) / 2, light: medianStops(p, W) };
}

test.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  "a planted cast and exposure read back within a tenth of a stop, and are gone after the right grade",
  async () => {
    const ramp = "geq=r='70+60*X/W':g='70+60*X/W':b='70+60*X/W'";
    await ffmpeg([
      ...["-f", "lavfi", "-i", `color=gray:s=${W}x${H}:d=1:r=25,format=gbrp,${ramp}`],
      ...["-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv444p"],
      ...["-colorspace", "bt709", "-c:v", "ffv1", source],
    ]);
    const plant = async (name: string, f: Partial<Fault>) => {
      const file = join(dir, `${name}.mp4`);
      await encode(source, { ...NONE, ...f }, file);
      return file;
    };
    const clean = await read(await plant("clean", {}));
    expect(Math.abs(clean.warm)).toBeLessThan(0.05);
    expect(Math.abs(clean.green)).toBeLessThan(0.05);

    const fault = { warm: 0.8, green: 0.3, exposure: 0 };
    const cast = await plant("cast", fault);
    const was = await read(cast);
    expect(Math.abs(was.warm - 0.8)).toBeLessThan(0.1);
    expect(Math.abs(was.green - 0.3)).toBeLessThan(0.1);
    const right = [{ name: "grade", temperature: -80, tint: 60 }];
    const now = await read(cast, right);
    const said = castLeft(engine, right, fault);
    for (const k of ["warm", "green"] as const) {
      expect(Math.abs(now[k])).toBeLessThan(0.1);
      expect(Math.abs(now[k] - said[k])).toBeLessThan(0.1);
    }

    const dark = await plant("dark", { exposure: -1.5 });
    expect(Math.abs((await read(dark)).light - clean.light + 1.5)).toBeLessThan(0.1);
    const lifted = await read(dark, [{ name: "grade", exposure: 1.5 } as { name: string }]);
    expect(Math.abs(lifted.light - clean.light)).toBeLessThan(0.1);
  },
  60_000,
);

test.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  "a cut in a clip's own seconds is found, at its very end too, and one before them isn't",
  async () => {
    const clip = async (name: string, red: number, blue: number) => {
      const file = join(dir, `${name}.mkv`);
      await ffmpeg([
        ...["-f", "lavfi", "-i", `color=0x301008:s=320x180:r=25:d=${red}`],
        ...["-f", "lavfi", "-i", `color=0xa0c0e0:s=320x180:r=25:d=${blue}`],
        ...["-filter_complex", "concat", "-c:v", "ffv1", file],
      ]);
      return cutsInside(file);
    };
    expect(await clip("end", 5, 0.08)).toBe(true);
    expect(await clip("mid", 5, 1.5)).toBe(true);
    expect(await clip("before", 5, 4)).toBe(false);
  },
  60_000,
);

test.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  "a call goes to a checkout's own tools, keeps everything in the folder and is counted",
  async () => {
    const at = join(dir, "agent");
    const page = await call(ROOT, at, "guide", { topic: "color-grade" });
    expect(page.failed).toBe(false);
    expect(page.text).toContain("# Colour grade");
    const wrong = await call(ROOT, at, "color_grade", { project: join(at, "none.json") });
    expect(wrong.failed).toBe(true);
    // What an agent has: one command, by a link that names nothing.
    const link = join(dir, "1");
    symlinkSync(ROOT, link);
    await writeTool(at, link);
    expect((await Bun.$`./tool guide ${'{"topic":"color-grade"}'}`.cwd(at).text()).trim()).toBe(
      page.text.trim(),
    );
    expect(await Bun.$`./tool help`.cwd(at).text()).toMatch(/^color_grade: [^\n]+\.$/m);
    const one = JSON.parse(await Bun.$`./tool help color_grade`.cwd(at).text());
    expect(one.inputSchema.properties.project).toBeDefined();
    expect(one.description.length).toBeGreaterThan(200);
    expect((await Bun.$`./tool help nothing`.cwd(at).nothrow().quiet()).exitCode).toBe(1);
    expect(calls(at).map((c) => [c.tool, c.failed])).toEqual([
      ["guide", false],
      ["color_grade", true],
      ["guide", false],
    ]);
    expect(existsSync(join(at, ".engine", "reply-2.txt"))).toBe(true);
  },
  60_000,
);

/** A LUT that leaves only a tenth of the light on the screen. */
const DIM = `LUT_3D_SIZE 2\n${Array.from({ length: 8 }, (_, i) =>
  [i & 1, (i >> 1) & 1, i >> 2].map((v) => v / 10).join(" "),
).join("\n")}\n`;

test.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  "a project is scored with its own engine's LUTs and its own files, one that can't be doesn't stop the rest, and the real home stays shut",
  async () => {
    const folder = join(dir, "scored");
    const secret = keyFolder(folder);
    const none = { label: "neutral", fault: NONE };
    const clips = ["own", "file", "lost", "nofile"].map((id) => ({ id, from: `${id}-0`, ...none }));
    const p1 = { name: "p1", clips };
    const p2 = { name: "p2", clips: [{ id: "none", from: "none-0", ...none }] };
    for (const kind of ["clean", "faulty"]) {
      mkdirSync(join(secret, kind, "p1"), { recursive: true });
      for (const { id } of clips)
        await ffmpeg([
          ...["-f", "lavfi", "-i", "testsrc2=s=320x180:r=25:d=1", "-pix_fmt", "yuv420p"],
          join(secret, kind, "p1", `${id}.mp4`),
        ]);
    }
    const arm = join(folder, "1");
    const at = join(arm, "p1");
    const project = await writeProject(
      p1 as Parameters<typeof writeProject>[0],
      join(secret, "faulty", "p1"),
      at,
    );
    const times = ["own.mp4", "file.mp4", "project.json"].map((f) => statSync(join(at, f)));
    expect(new Set(times.map((t) => t.mtimeMs)).size).toBe(1);
    // A Mac moves a file's creation time back with it. Linux keeps when it was copied, which is the
    // same moment for all of them and says nothing about a fault.
    if (process.platform === "darwin")
      expect(new Set(times.map((t) => t.birthtimeMs)).size).toBe(1);

    await Bun.write(join(at, ".engine", "home", "luts", "match-dim.cube"), DIM);
    await Bun.write(join(at, "dim.cube"), DIM);
    const saved = await Bun.file(project).json();
    saved.clips[0].effects = [{ name: "grade", lut: "match-dim" }];
    saved.clips[1].effects = [{ name: "lut", file: "dim.cube" }];
    saved.clips[2].effects = [{ name: "grade", lut: "match-lost" }];
    saved.clips[3].effects = [{ name: "lut", file: "nowhere.cube" }];
    await Bun.write(project, JSON.stringify(saved));
    const key = { set: "run", seed: 1, projects: [p1, p2] };
    const arms = [{ name: "new", engine: ROOT, folder: arm }];
    await Bun.write(join(secret, "key.json"), JSON.stringify({ ...key, arms }));

    const user = join(dir, "user");
    mkdirSync(join(user, ".mockingbird"), { recursive: true });
    const { MOCKINGBIRD_HOME: _, MOCKINGBIRD_PROJECTS: __, ...rest } = process.env;
    const run = Bun.spawn(["bun", join(import.meta.dir, "index.ts"), "score", folder, "--clips"], {
      env: { ...rest, HOME: user, MOCKINGBIRD_BENCH_COLOUR: join(dir, "bench") },
      stdout: "pipe",
    });
    const out = await new Response(run.stdout).text();
    expect(await run.exited).toBe(0);
    const [{ rows, failed }] = await Bun.file(join(secret, "score.json")).json();
    const [own, file, lost, nofile] = rows;
    expect(own.light).toBeLessThan(-5);
    // The two ways to a LUT round apart by a level or so, which is a quarter of a stop this dark.
    expect(Math.abs(file.light - own.light)).toBeLessThan(0.5);
    expect([own.other, file.other, !!own.broken]).toEqual([true, true, false]);
    expect(lost.broken).toContain("match-lost");
    expect(nofile.broken).toContain("nowhere.cube");
    expect(failed.map((f: { project: string }) => f.project)).toEqual(["p2"]);
    expect(out).toContain("Not scored, and in no number here | p2");
    expect(out.match(/^\| new \| p1 /gm)?.length).toBe(4);
    expect([
      ...new Bun.Glob("**").scanSync({ cwd: join(user, ".mockingbird"), dot: true }),
    ]).toEqual([]);
    expect(process.env.MOCKINGBIRD_HOME).not.toBe(join(at, ".engine", "home"));

    const lut = [{ name: "grade", lut: "match-dim" }];
    expect(finished(engine, join(at, "own.mp4"), lut, W, H, home)).rejects.toBeInstanceOf(Broken);
  },
  60_000,
);

test("sheets aren't drawn over ones that have answers", async () => {
  const folder = join(dir, "answered");
  await Bun.write(join(keyFolder(folder), "key.json"), JSON.stringify({ arms: [], projects: [] }));
  await Bun.write(join(folder, "sheets", "answers-1.json"), "{}");
  expect(sheets(folder)).rejects.toThrow("answers-1.json");
});
