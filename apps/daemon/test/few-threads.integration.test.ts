import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Files read side by side are each decoded with their share of the cores, four at most, not a thread
 * for every core, as each holds frames of its own (#1363). Seen by what ffmpeg is started with.
 */
const skip = !process.env.MOCKINGBIRD_INTEGRATION || process.platform === "win32";
describe.skipIf(skip)("threads for files read side by side (integration)", () => {
  let dir = "";
  let [plain, hdr] = ["", ""];
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mb-threads-"));
    // Red for 30 s, then blue: long enough to be read off its keyframes, with a cut to look for.
    // The noise is a camera's: a plain colour would be taken for a slide, and left ungraded.
    const make = (name: string, pix: string, tags = "null") => {
      const half = (c: string) => `color=${c}:s=160x90:r=5:d=30,noise=alls=60:allf=t`;
      const file = join(dir, name);
      const made = Bun.spawnSync([
        ...["ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i", half("0x804030")],
        ...["-f", "lavfi", "-i", half("0x305080")],
        ...["-filter_complex", `[0][1]concat,format=${pix},${tags}`],
        ...["-c:v", "libx264", "-preset", "ultrafast", "-g", "15", file],
      ]);
      if (made.exitCode !== 0) throw new Error(made.stderr.toString());
      return file;
    };
    plain = make("plain.mp4", "yuv420p");
    const hlg = "color_primaries=bt2020:color_trc=arib-std-b67:colorspace=bt2020nc";
    hdr = make("hdr.mp4", "yuv420p10le", `setparams=${hlg}`);
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  test("a grade, its sheet, a match and the page's stills share them, and a clip alone has them all", () => {
    const [bin, home] = [join(dir, "bin"), join(dir, "home")];
    for (const d of [bin, home]) mkdirSync(d);
    const [log, project] = [join(dir, "calls.txt"), join(dir, "project.json")];
    // Bun looks for programs on the PATH it started with, so it's another one that does the work.
    const real = Bun.which("ffmpeg");
    writeFileSync(join(bin, "ffmpeg"), `#!/bin/sh\necho "$*" >> '${log}'\nexec '${real}' "$@"\n`);
    chmodSync(join(bin, "ffmpeg"), 0o755);
    const clips = [plain, hdr].map((path, i) => ({ id: `c${i}`, path, from: 0, to: 60 }));
    const more = { texts: [], inserts: [], audio: [], size: "160x90" };
    writeFileSync(project, JSON.stringify({ version: 1, clips, ...more }));
    const src = (path: string) => JSON.stringify(join(import.meta.dir, "../src", path));
    const said = (x: unknown) => JSON.stringify(x);
    const script = `
      import { appendFileSync } from "node:fs";
      const { gradeFile, gradeProject } = await import(${src("colour/project.ts")});
      const { matchFiles } = await import(${src("colour/match.ts")});
      const { still } = await import(${src("workspace/stills.ts")});
      const { GRADE_DEFAULTS } = await import(${said(Bun.resolveSync("@mockingbird/grade", import.meta.dir))});
      const next = (what) => appendFileSync(${said(log)}, "== " + what + "\\n");
      next("grade");
      await gradeProject(${said(project)}, {});
      next("match");
      await matchFiles({ reference: { path: ${said(plain)} }, clip: { path: ${said(hdr)} }, luts: ${said(home)} });
      next("stills");
      for (const file of ${said([plain, hdr])}) {
        await still(${said(home)}, file, 1.5, 80);
        await still(${said(home)}, file, 2.5, 80, "hue=s=0");
      }
      next("alone");
      await gradeFile({ path: ${said(hdr)}, from: 0, to: 59 }, GRADE_DEFAULTS, {});`;
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, MOCKINGBIRD_HOME: home };
    const ran = Bun.spawnSync([process.execPath, "-e", script], { env });
    expect(ran.exitCode, ran.stderr.toString()).toBe(0);

    /** How many threads each ffmpeg that opened one of the two was given, by what it was for. */
    const threads: Record<string, (string | undefined)[]> = {};
    for (const part of readFileSync(log, "utf8").split("== ").slice(1)) {
      const [what = "", ...calls] = part.split("\n");
      threads[what] = calls
        .filter((c) => c.includes(`-i ${plain}`) || c.includes(`-i ${hdr}`))
        .map((c) => /-threads (\d+) .*-i /.exec(c)?.[1]);
    }
    const share = (n: number) =>
      String(Math.min(4, Math.max(2, Math.ceil(availableParallelism() / n))));
    const { grade = [], match = [], stills = [], alone = [] } = threads;
    // Each clip's frames, a look for its cut, and its two pictures on the sheet.
    expect(grade.length).toBeGreaterThanOrEqual(8);
    expect(new Set(grade)).toEqual(new Set([share(2)]));
    // The reference's cuts, and the frames of both.
    expect(match).toEqual(Array(3).fill(share(2)));
    expect(stills).toEqual(Array(4).fill(share(3)));
    expect(alone.length).toBeGreaterThanOrEqual(4);
    expect(new Set(alone)).toEqual(new Set([undefined]));
  }, 60_000);
});
