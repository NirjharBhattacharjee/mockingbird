import { expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** A protobuf field: a number, or bytes with their length before them. Everything here is under 128. */
const field = (n: number, v: number | string | number[]): number[] =>
  typeof v === "number" ? [n << 3, v] : [(n << 3) | 2, v.length, ...Buffer.from(v as string)];
/** One float called `name`. */
const float = (name: string) => [
  ...field(1, name),
  ...field(2, field(1, [...field(1, 1), ...field(2, field(1, field(1, 1)))])),
];
/** The smallest ONNX model there is, near enough: y = x. */
const MODEL = [
  ...field(1, 8),
  ...field(7, [
    ...field(1, [...field(1, "x"), ...field(2, "y"), ...field(4, "Identity")]),
    ...field(2, "g"),
    ...field(11, float("x")),
    ...field(12, float("y")),
  ]),
  ...field(8, field(2, 13)),
];

// onnxruntime keeps its id for the computer and what it's going to send in the home folder.
test("loading a model leaves nothing of onnxruntime's behind", async () => {
  const home = mkdtempSync(join(tmpdir(), "mb-ort-"));
  try {
    const model = join(home, "same.onnx");
    await Bun.write(model, new Uint8Array(MODEL));
    const load = `
      const { SileroVad } = await import(${JSON.stringify(join(import.meta.dir, "../src/silero.ts"))});
      await SileroVad.load(${JSON.stringify(model)});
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
