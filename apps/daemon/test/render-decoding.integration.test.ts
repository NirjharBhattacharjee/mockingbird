import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Footage over 1080p that the hardware decodes is opened with two decoder threads, and any other as
 * ever, with one for each core (#1404). Seen by what ffmpeg is started with. A computer with a
 * hardware decoder and one without are stood in for, so both are tested on either.
 */
const skip = !process.env.MOCKINGBIRD_INTEGRATION || process.platform === "win32";
describe.skipIf(skip)("decoder threads for a render (integration)", () => {
  let dir = "";
  let [big, small] = ["", ""];
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mb-decoding-"));
    const make = (name: string, size: string) => {
      const file = join(dir, name);
      const made = Bun.spawnSync([
        ...[
          "ffmpeg",
          "-nostdin",
          "-v",
          "error",
          "-f",
          "lavfi",
          "-i",
          `testsrc2=s=${size}:r=10:d=3`,
        ],
        ...["-c:v", "libx264", "-preset", "ultrafast", "-g", "5", "-pix_fmt", "yuv420p", file],
      ]);
      if (made.exitCode !== 0) throw new Error(made.stderr.toString());
      return file;
    };
    big = make("big.mp4", "2560x1440");
    small = make("small.mp4", "640x360");
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  /** The ffmpeg calls of a render of two clips of `file`, where the hardware decodes and where it doesn't. */
  const calls = (name: string, hardware: boolean, file: string, size: string) => {
    const at = join(dir, name);
    const bin = join(at, "bin");
    mkdirSync(bin, { recursive: true });
    const log = join(at, "calls.txt");
    // Asked for one frame, it says which decoder made it. All else is the real one's.
    const says = `echo "n:0 fmt:${hardware ? "nv12" : "yuv420p"} s:2560x1440" >&2; exit 0`;
    writeFileSync(
      join(bin, "ffmpeg"),
      `#!/bin/sh\necho "$*" >> '${log}'\ncase "$*" in *showinfo*) ${says};; esac\nexec '${Bun.which("ffmpeg")}' "$@"\n`,
    );
    chmodSync(join(bin, "ffmpeg"), 0o755);
    const cut = JSON.stringify(join(import.meta.dir, "../src/render/cut.ts"));
    // Off its keyframes, so a copy has edges to encode.
    const clips = [0.2, 1.3].map((from) => ({ from, to: from + 1.2 }));
    const options = JSON.stringify({ size, out: join(at, "out.mp4") });
    const script = `const { render } = await import(${cut});
      await render(${JSON.stringify(file)}, ${JSON.stringify(clips)}, ${options});`;
    // Bun looks for programs on the PATH it started with, so it's another one that does the work.
    const env = {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      MOCKINGBIRD_HOME: join(at, "home"),
    };
    const ran = Bun.spawnSync([process.execPath, "-e", script], { env });
    expect(ran.exitCode, ran.stderr.toString()).toBe(0);
    const all = readFileSync(log, "utf8").trim().split("\n");
    const asked = all.filter((c) => c.includes("showinfo"));
    const opened = all.filter((c) => c.includes("-c:v libx264") && c.includes(`-i ${file}`));
    expect(opened.length).toBeGreaterThan(0);
    return { asked: asked.length, opened };
  };
  const twice = /^(?=(.*-hwaccel auto -threads 2 .*?-i ){2})/;

  test("two where the hardware decodes, asked once for a file, and one a core where it doesn't", () => {
    const hard = calls("hard", true, big, "640x360");
    expect(hard.asked).toBe(1);
    for (const c of hard.opened) expect(c).toMatch(twice);
    const soft = calls("soft", false, big, "640x360");
    expect(soft.asked).toBe(1);
    for (const c of soft.opened) expect(c).not.toContain("-threads");
  }, 60_000);

  test("a small picture isn't asked about, and what's encoded beside a copy keeps them all", () => {
    const little = calls("little", true, small, "320x180");
    expect(little.asked).toBe(0);
    for (const c of little.opened) expect(c).not.toContain("-threads");
    // Copied at its own size: its edges are decoded in software.
    const { opened } = calls("copied", true, big, "2560x1440");
    for (const c of opened) {
      expect(c).toContain("-force_key_frames");
      expect(c).not.toMatch(/-hwaccel|-threads/);
    }
  }, 60_000);
});
