import { expect, test } from "bun:test";
import { offFrameWarning } from "../src/off-frame.ts";

test("renderHtml refuses a tab count that isn't a whole number from 1, before starting Chrome", async () => {
  const { renderHtml } = await import("../src/html.ts");
  const options = {
    chrome: "/no/chrome",
    out: "/tmp/x.mp4",
    width: 32,
    height: 32,
    fps: 10,
    duration: 1,
  };
  for (const tabs of [0, -1, 1.5, Number.NaN]) {
    await expect(renderHtml("/no/page.html", { ...options, tabs })).rejects.toThrow("tabs must be");
  }
});

test("jpegs splits an MJPEG stream at each end-of-image marker, across chunks", async () => {
  const { jpegs } = await import("../src/jpegs.ts");
  const a = [0xff, 0xd8, 1, 0xff, 0x00, 2, 0xff, 0xd9];
  const b = [0xff, 0xd8, 3, 0xff, 0xd9];
  const bytes = Uint8Array.from([...a, ...b]);
  // Cut between the 0xFF and 0xD9 of the first marker.
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(bytes.subarray(0, 7));
      c.enqueue(bytes.subarray(7));
      c.close();
    },
  });
  const got: number[][] = [];
  for await (const j of jpegs(stream)) got.push([...j]);
  expect(got).toEqual([a, b]);
});

test("jpegs joins a picture split over many chunks once, not on every chunk (#340)", async () => {
  const { jpegs } = await import("../src/jpegs.ts");
  // 8 MB in 1 KB chunks: joining on every chunk copied about 32 GB and took 2.8 s; now 60 ms.
  const size = 8 << 20;
  const picture = new Uint8Array(size).fill(1);
  picture.set([0xff, 0xd8]);
  picture.set([0xff, 0xd9], size - 2);
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      for (let i = 0; i < size; i += 1024) c.enqueue(picture.subarray(i, i + 1024));
      c.close();
    },
  });
  const got: Uint8Array[] = [];
  for await (const j of jpegs(stream)) got.push(j);
  expect(got).toHaveLength(1);
  expect(Buffer.compare(got[0] as Uint8Array, picture)).toBe(0);
}, 1000);

test("a render that fails reports its own error even when removing its output fails too (#515)", async () => {
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { renderHtml } = await import("../src/html.ts");
  // A folder where the video would go: removing it as a file fails, as
  // removing a file something still holds does on Windows (EBUSY).
  const out = mkdtempSync(join(tmpdir(), "html-out-"));
  try {
    // Chrome can't start, so the render fails and its catch removes `out`.
    const failed = await renderHtml("/no/page.html", {
      chrome: "/no/chrome",
      out,
      width: 32,
      height: 32,
      fps: 10,
      duration: 1,
    }).then(
      () => undefined,
      (error: Error) => error.message,
    );
    expect(failed).toBeString();
    expect(failed).not.toContain("EISDIR");
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test("a text cut by the frame is named once, however many tabs and stages saw it (#1124)", () => {
  const cut = (text: string, at: number, ...sides: string[]) => ({
    ...{ text, at, sides },
    key: text,
  });
  expect(offFrameWarning([])).toBeUndefined();
  const typed = [
    cut("A long", 1, "right"),
    cut("A long title", 2, "right"),
    cut("A long title", 1.8, "right"),
    cut("A l o n g title", 3, "right"),
  ];
  expect(offFrameWarning(typed)).toBe(
    `Text runs off the frame: "A long title" (right, from 1.8 s). If that's meant, leave it.`,
  );
  const counter = { ...cut("Up to 7", 1, "left"), key: "Up to 0" };
  expect(offFrameWarning([counter, { ...counter, text: "Up to 8" }])).toBe(
    `Text runs off the frame: "Up to 7" (left, from 1.0 s). If that's meant, leave it.`,
  );
  const many = Array.from({ length: 7 }, (_, i) => cut(`${i}`.repeat(70), i, "left", "right"));
  expect(offFrameWarning(many)).toContain(`"${"0".repeat(59)}…" (left and right, from 0.0 s), `);
  expect(offFrameWarning(many)).toContain(", and 2 more.");
});
