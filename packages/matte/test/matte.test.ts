import { expect, test } from "bun:test";
import type * as ort from "onnxruntime-node";
import { SubjectMatte } from "../src/index.ts";

/** A SubjectMatte over a fake session that answers with `out`. */
function withOutput(out: Record<string, { data: unknown }>, outputNames = ["output"]) {
  const session = { inputNames: ["input"], outputNames, run: async () => out };
  const Ctor = SubjectMatte as unknown as new (
    s: ort.InferenceSession,
    path: string,
  ) => SubjectMatte;
  return new Ctor(session as unknown as ort.InferenceSession, "/models/other.onnx");
}

test("a model with no matte output says which file and what to pull, not a TypeError (#361)", async () => {
  const rgb = new Uint8Array(32 * 32 * 3);
  const err = await withOutput({})
    .matte(rgb, 32, 32)
    .catch((e: Error) => e);
  expect(err).toBeInstanceOf(Error);
  expect((err as Error).message).toContain("/models/other.onnx gave no 32x32 matte");
  expect((err as Error).message).toContain("mockingbird models pull modnet");
  // One the wrong size is the same failure, not a matte of NaN.
  const short = withOutput({ output: { data: new Float32Array(4) } });
  await expect(short.matte(rgb, 32, 32)).rejects.toThrow("got 4 Float32Array");
});

test("a matte comes back one byte a pixel", async () => {
  const data = new Float32Array(32 * 32).fill(0.5);
  const bytes = await withOutput({ output: { data } }).matte(new Uint8Array(32 * 32 * 3), 32, 32);
  expect(bytes.length).toBe(32 * 32);
  expect(bytes[0]).toBe(128);
});
