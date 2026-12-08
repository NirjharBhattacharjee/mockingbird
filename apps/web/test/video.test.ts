import { expect, test } from "bun:test";
import type { Item } from "@mockingbird/wire";
import { fake } from "../src/dev/fake.ts";
import { ago, blocks, clock, refreshes, wait } from "../src/lib/video.ts";

const NOW = Date.UTC(2026, 11, 8, 12);

test("ago says when in plain words", () => {
  expect(ago(NOW, NOW)).toBe("just now");
  expect(ago(NOW + 5000, NOW)).toBe("just now"); // a clock a little ahead
  expect(ago(NOW - 50_000, NOW)).toBe("1 minute ago");
  expect(ago(NOW - 120_000, NOW)).toBe("2 minutes ago");
  expect(ago(NOW - 90 * 60_000, NOW)).toBe("2 hours ago");
  expect(ago(NOW - 3_600_000, NOW)).toBe("1 hour ago");
  expect(ago(NOW - 86_400_000, NOW)).toBe("yesterday");
  expect(ago(NOW - 3 * 86_400_000, NOW)).toBe("3 days ago");
  expect(ago(Date.UTC(2026, 11, 1, 12), NOW)).toBe("1 Dec");
});

test("clock writes seconds as minutes and seconds", () => {
  expect(clock(0)).toBe("0:00");
  expect(clock(7)).toBe("0:07");
  expect(clock(96)).toBe("1:36");
  expect(clock(3725)).toBe("1:02:05");
});

test("blocks place bars as shares of the video's length", () => {
  const bar = (start: number, length: number) => ({ id: `${start}`, start, length, label: "" });
  const placed = blocks([bar(0, 25), bar(25, 75)], 100);
  expect(placed.map(({ left, width }) => [left, width])).toEqual([
    [0, 25],
    [25, 75],
  ]);
  // Past the end is cut off, wholly outside or empty is dropped, and no length places nothing.
  expect(blocks([bar(90, 30)], 100).map((b) => b.width)).toEqual([10]);
  expect(blocks([bar(120, 5), bar(10, 0)], 100)).toEqual([]);
  expect(blocks([bar(0, 5)], 0)).toEqual([]);
});

test("the video is fetched again when a turn ends or a tool finishes", () => {
  const tool = (state: "running" | "done" | "failed") =>
    ({ id: "1", at: 0, kind: "tool", name: "render", state }) as Item;
  expect(refreshes(tool("running"))).toBe(false);
  expect(refreshes(tool("done"))).toBe(true);
  expect(refreshes(tool("failed"))).toBe(true);
  expect(refreshes({ id: "2", at: 0, kind: "end", reason: "finished" })).toBe(true);
  expect(refreshes({ id: "3", at: 0, kind: "text", text: "hi" })).toBe(false);
});

test("at most one fetch a second", () => {
  expect(wait(0, 5000)).toBe(0);
  expect(wait(5000, 5300)).toBe(700);
  expect(wait(5000, 6000)).toBe(0);
});

test("the fake's video: going back adds a version, keeping clears the banner", async () => {
  const t = fake({ delay: 1 });
  const before = await t.video("t1");
  expect(before.outputs.map((o) => o.draft)).toEqual([true, false]);
  expect(before.versions).toHaveLength(3);
  expect(before.versions.some((v) => v.changes.length === 5)).toBe(true);
  expect(before.timelines[0]?.clips).toHaveLength(5);
  expect(before.canKeep).toBe(true);

  await t.back("t1", { version: "v1" });
  const back = await t.video("t1");
  expect(back.versions).toHaveLength(4);
  expect(back.versions[0]?.title).toContain("First cut");
  await expect(t.back("t1", { version: "nope" })).rejects.toThrow();

  await t.keep("t1");
  expect((await t.video("t1")).canKeep).toBe(false);
  expect((await t.video("t4")).outputs).toEqual([]);
});
