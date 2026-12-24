import { expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// onnxruntime keeps its id for the computer and what it's going to send in the home folder.
test("loading a model leaves nothing of onnxruntime's behind", () => {
  const home = mkdtempSync(join(tmpdir(), "mb-ort-"));
  try {
    const load = `
      const { FaceFinder } = await import(${JSON.stringify(join(import.meta.dir, "../src/faces.ts"))});
      await FaceFinder.load();
    `;
    const run = Bun.spawnSync([process.execPath, "-e", load], {
      env: { ...process.env, HOME: home, TMPDIR: home, XDG_CACHE_HOME: home, XDG_DATA_HOME: home },
    });
    expect(run.exitCode, run.stderr.toString()).toBe(0);
    const left = readdirSync(home, { recursive: true }).filter((f) =>
      /onnxruntime|deviceid|mat-debug/.test(String(f)),
    );
    expect(left).toEqual([]);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
