import { expect, test } from "bun:test";
import { FRAME, frameLines } from "../src/motion/frames.ts";

test("frame lines go to the listener and the rest, split anywhere, comes back (#734)", async () => {
  const text = `a line\n${FRAME} 1 3\r\n${FRAME} 2 3\n{"frames":3}\n${FRAME} 3 3`;
  const bytes = new TextEncoder().encode(text);
  // Cut mid-line, as a pipe may.
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      for (const [a, b] of [
        [0, 9],
        [9, 30],
        [30, bytes.length],
      ] as const)
        c.enqueue(bytes.slice(a, b));
      c.close();
    },
  });
  const heard: [number, number][] = [];
  const rest = await frameLines(stream, (d, c) => heard.push([d, c]));
  expect(heard).toEqual([
    [1, 3],
    [2, 3],
    [3, 3],
  ]);
  expect(rest).toBe('a line\n{"frames":3}\n');
});
