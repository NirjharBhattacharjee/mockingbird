import { expect, spyOn, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SubjectMatte } from "@mockingbird/matte";
import { subjectMask } from "../src/effects/subject.ts";
import { MODNET_FILE } from "../src/install/download.ts";

test.skipIf(!Bun.which("ffmpeg"))(
  "a subject mask whose write fails waits for both ffmpegs, then removes its part (#1093)",
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "mb-subject-cleanup-"));
    const src = join(dir, "src.mp4");
    const made = Bun.spawnSync([
      ...["ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi"],
      ...["-i", "testsrc2=size=320x180:rate=10:duration=5", "-pix_fmt", "yuv420p", src],
    ]);
    expect(made.exitCode).toBe(0);
    mkdirSync(join(dir, "models"));
    writeFileSync(join(dir, "models", MODNET_FILE.file), "not a model");
    const load = spyOn(SubjectMatte, "load").mockResolvedValue({
      matte: async (rgb: Uint8Array, width: number, height: number) => rgb.slice(0, width * height),
    } as unknown as SubjectMatte);
    // The encoder's write fails while both programs run, and they're slow to be seen ending.
    const real = Bun.spawn;
    let ended = 0;
    const spawned = spyOn(Bun, "spawn").mockImplementation(((cmd: string[], options: object) => {
      const proc = real(cmd, options);
      const exited = proc.exited.then(async (code) => {
        await Bun.sleep(100);
        ended++;
        return code;
      });
      Object.defineProperty(proc, "exited", { value: exited, configurable: true });
      if (proc.stdin && typeof proc.stdin === "object") {
        const write = () => {
          throw new Error("write EPIPE");
        };
        Object.defineProperty(proc, "stdin", { value: { write, end() {} } });
      }
      return proc;
    }) as typeof Bun.spawn);
    try {
      const job = { path: src, from: 0, to: 5, size: "320x180", fps: 10, prefix: "", home: dir };
      const file = join(dir, "cache", "masks", "mask.mkv");
      await expect(subjectMask(job, file, () => {})).rejects.toThrow("EPIPE");
      expect(ended).toBe(2);
      expect(readdirSync(join(dir, "cache", "masks"))).toEqual([]);
    } finally {
      spawned.mockRestore();
      load.mockRestore();
      rmSync(dir, { recursive: true, force: true });
    }
  },
  30_000,
);
