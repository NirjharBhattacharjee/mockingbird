import { expect, test } from "bun:test";
import { boxedIn } from "../src/workspace/stills.ts";

const log = (...lines: string[]) =>
  new Response(`${lines.join("\n")}\n`).body as ReadableStream<Uint8Array>;

const COLR = "[mov,mp4 @ 0x1] type:'colr' parent:'stsd' sz: 19 64 111";
const STTS = "[mov,mp4 @ 0x1] type:'stts' parent:'stbl' sz: 24 202 622";

test("an nclx colour box counts", async () => {
  expect(await boxedIn(log(COLR, "[mov,mp4 @ 0x1] nclx: pri 2 trc 2 matrix 1 full 1", STTS))).toBe(
    true,
  );
});

test("a QuickTime nclc box has no range flag, so it doesn't count", async () => {
  expect(await boxedIn(log(COLR, "[mov,mp4 @ 0x1] nclc: pri 2 trc 2 matrix 1", STTS))).toBe(false);
});

test("nothing after the sample index counts, and the rest is still drained", async () => {
  const samples = Array.from({ length: 5000 }, (_, i) => `stts: ${i} ctts: 0`);
  expect(await boxedIn(log(STTS, ...samples, "nclx: pri 2 trc 2 matrix 1 full 1"))).toBe(false);
});
