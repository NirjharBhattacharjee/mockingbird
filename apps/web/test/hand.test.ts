import { expect, test } from "bun:test";
import type { Bar, ServerMessage } from "@mockingbird/wire";
import { fake } from "../src/dev/fake.ts";
import {
  dragged,
  MIN,
  move,
  remove,
  show,
  split,
  startSound,
  trimBy,
  trimTo,
} from "../src/lib/hand.ts";

/** A clip at 10 s in the finished video, 8 s long, from 20 to 28 s of its source. */
const clip: Bar = { id: "c2", start: 10, length: 8, label: "Clip", from: 20, to: 28 };
/** The same stretch of the finished video from 16 s of source played at double speed. */
const fast: Bar = { ...clip, to: 36, speed: 2 };
/** A text from 11 to 14 s in the finished video, tied to the clip that starts at 10 s. */
const text: Bar = {
  id: "t1",
  start: 11,
  length: 3,
  label: "Hello th…",
  origin: 10,
  from: 1,
  to: 4,
  text: "Hello there",
};

test("a number field puts a clip's edge at a second of its source", () => {
  expect(trimTo(clip, "start", 22.5)).toEqual([{ op: "trim", id: "c2", from: 22.5 }]);
  expect(trimTo(clip, "end", 25)).toEqual([{ op: "trim", id: "c2", to: 25 }]);
  // Rounded to a millisecond, so 0.1 + 0.2 isn't sent as 0.30000000000000004.
  expect(trimTo(clip, "start", 20 + 0.1 + 0.2)).toEqual([{ op: "trim", id: "c2", from: 20.3 }]);
});

test("a trim keeps the clip's minimum length and never starts before the source does", () => {
  expect(trimTo(clip, "start", -3)).toEqual([{ op: "trim", id: "c2", from: 0 }]);
  expect(trimTo(clip, "start", 99)).toEqual([{ op: "trim", id: "c2", from: 28 - MIN }]);
  expect(trimTo(clip, "end", 1)).toEqual([{ op: "trim", id: "c2", to: 20 + MIN }]);
  // The minimum is in finished-video seconds, so a fast clip keeps more of its source.
  expect(trimTo(fast, "start", 99)).toEqual([{ op: "trim", id: "c2", from: 36 - MIN * 2 }]);
  // The source's length isn't known to the page: a long end is the server's to refuse.
  expect(trimTo(clip, "end", 5000)).toEqual([{ op: "trim", id: "c2", to: 5000 }]);
});

test("a trim that changes nothing, or can't be worked out, asks for nothing", () => {
  expect(trimTo(clip, "start", 20)).toEqual([]);
  expect(trimTo(clip, "end", 28)).toEqual([]);
  expect(trimTo(clip, "end", Number.NaN)).toEqual([]);
  // A server that doesn't say what a clip is counted in gives nothing to trim.
  const { from: _, ...bare } = clip;
  expect(trimTo(bare, "start", 22)).toEqual([]);
  expect(trimBy(bare, "end", 1)).toEqual([]);
  expect(dragged(bare, "end", 1)).toEqual({ start: 10, length: 8 });
});

test("a drag is in finished-video seconds and becomes source seconds by the clip's speed", () => {
  expect(trimBy(clip, "start", 1.5)).toEqual([{ op: "trim", id: "c2", from: 21.5 }]);
  expect(trimBy(clip, "end", -2)).toEqual([{ op: "trim", id: "c2", to: 26 }]);
  expect(trimBy(fast, "start", 1.5)).toEqual([{ op: "trim", id: "c2", from: 23 }]);
  expect(trimBy(fast, "end", -2)).toEqual([{ op: "trim", id: "c2", to: 32 }]);
  expect(trimBy(clip, "start", 0)).toEqual([]);
  // Dragged past the other end, it stops at the minimum; past the source's start, at 0.
  expect(trimBy(clip, "start", 30)).toEqual([{ op: "trim", id: "c2", from: 28 - MIN }]);
  expect(trimBy(clip, "end", -30)).toEqual([{ op: "trim", id: "c2", to: 20 + MIN }]);
  expect(trimBy(clip, "start", -50)).toEqual([{ op: "trim", id: "c2", from: 0 }]);
});

test("the outline while dragging shows the clip's new place and length, held to the same limits", () => {
  expect(dragged(clip, "start", 2)).toEqual({ start: 12, length: 6 });
  expect(dragged(clip, "end", -3)).toEqual({ start: 10, length: 5 });
  expect(dragged(fast, "end", 1)).toEqual({ start: 10, length: 9 });
  const most = dragged(clip, "start", 30);
  expect(most.start).toBeCloseTo(18 - MIN);
  expect(most.length).toBeCloseTo(MIN);
  expect(dragged(clip, "end", -30).length).toBeCloseTo(MIN);
  // 20 s of source is all there is before the clip's start.
  expect(dragged(clip, "start", -50)).toEqual({ start: -10, length: 28 });
});

test("a split is where the player is, in the clip's source seconds", () => {
  expect(split(clip, 13)).toEqual([{ op: "split", id: "c2", at: 23 }]);
  expect(split(fast, 13)).toEqual([{ op: "split", id: "c2", at: 26 }]);
  expect(split(clip, 10.5)).toEqual([{ op: "split", id: "c2", at: 20.5 }]);
});

test("no split outside the clip or within the minimum of either end", () => {
  expect(split(clip, 9)).toEqual([]);
  expect(split(clip, 10)).toEqual([]);
  expect(split(clip, 10.1)).toEqual([]);
  expect(split(clip, 17.9)).toEqual([]);
  expect(split(clip, 18)).toEqual([]);
  expect(split(clip, 40)).toEqual([]);
  expect(split(clip, Number.NaN)).toEqual([]);
  const { from: _, ...bare } = clip;
  expect(split(bare, 13)).toEqual([]);
});

test("a clip moves one place earlier or later, and not off either end", () => {
  const clips = ["c1", "c2", "c3"].map((id) => ({ ...clip, id }));
  expect(move(clips, "c2", -1)).toEqual([{ op: "move", id: "c2", index: 0 }]);
  expect(move(clips, "c2", 1)).toEqual([{ op: "move", id: "c2", index: 2 }]);
  expect(move(clips, "c1", -1)).toEqual([]);
  expect(move(clips, "c3", 1)).toEqual([]);
  expect(move(clips, "gone", 1)).toEqual([]);
});

test("remove names what to take out", () => {
  expect(remove("t1")).toEqual([{ op: "remove", id: "t1" }]);
});

test("a text's words and times, counted from the clip it's tied to", () => {
  expect(show(text, { text: "Hello, Lisbon" })).toEqual([
    { op: "set", id: "t1", text: "Hello, Lisbon" },
  ]);
  expect(show(text, { start: 12.5 })).toEqual([{ op: "set", id: "t1", from: 2.5 }]);
  expect(show(text, { end: 16 })).toEqual([{ op: "set", id: "t1", to: 6 }]);
  expect(show(text, { text: "Hi", start: 12, end: 13 })).toEqual([
    { op: "set", id: "t1", text: "Hi", from: 2, to: 3 },
  ]);
});

test("a text can't start before its clip, lose its length, or lose its words", () => {
  expect(show(text, { start: 4 })).toEqual([{ op: "set", id: "t1", from: 0 }]);
  expect(show(text, { start: 99 })).toEqual([{ op: "set", id: "t1", from: 4 - MIN }]);
  expect(show(text, { end: 2 })).toEqual([{ op: "set", id: "t1", to: 1 + MIN }]);
  expect(show(text, { text: "   " })).toEqual([]);
  // The same words, the same times and no number change nothing. The label may be cut short.
  expect(show(text, { text: "Hello there" })).toEqual([]);
  expect(show(text, { start: 11, end: 14 })).toEqual([]);
  expect(show(text, { start: Number.NaN })).toEqual([]);
});

test("an overlay tied to no clip is counted from the start of the video", () => {
  const overlay: Bar = { id: "b1", start: 60, length: 7, label: "Map" };
  expect(show(overlay, { start: 58 })).toEqual([{ op: "set", id: "b1", from: 58 }]);
  expect(show(overlay, { end: 70 })).toEqual([{ op: "set", id: "b1", to: 70 }]);
  expect(show(overlay, { start: -5 })).toEqual([{ op: "set", id: "b1", from: 0 }]);
});

test("a sound's start is sent as `at`, from its clip or the start of the video", () => {
  const music: Bar = { id: "a2", start: 0, length: 96, label: "Piano", from: 0 };
  const whoosh: Bar = { id: "a1", start: 12, length: 84, label: "Whoosh", origin: 10, from: 2 };
  expect(startSound(music, 3)).toEqual([{ op: "set", id: "a2", at: 3 }]);
  expect(startSound(whoosh, 15)).toEqual([{ op: "set", id: "a1", at: 5 }]);
  expect(startSound(whoosh, 4)).toEqual([{ op: "set", id: "a1", at: 0 }]);
  expect(startSound(music, 0)).toEqual([]);
  expect(startSound(music, -2)).toEqual([]);
  expect(startSound(music, Number.NaN)).toEqual([]);
});

/** The fake's first timeline of thread t2, and its transport. */
async function onFake() {
  const t = fake({ delay: 1 });
  const seen: ServerMessage[] = [];
  t.subscribe((m) => seen.push(m));
  const tl = async () => {
    const v = await t.video("t2");
    const first = v.timelines[0];
    if (!first) throw new Error("no timeline");
    return { v, tl: first };
  };
  const edit = (ops: Parameters<typeof t.edit>[1]["ops"]) =>
    t.edit("t2", { video: "Interview", ops });
  return { t, seen, tl, edit };
}

const until = async (ok: () => boolean) => {
  for (const end = Date.now() + 2000; !ok(); await Bun.sleep(5)) {
    if (Date.now() > end) throw new Error("timed out");
  }
};

test("the fake applies a change by hand and saves it as one version", async () => {
  const { tl, edit } = await onFake();
  const before = await tl();
  expect(before.tl.clips.map((c) => c.id)).toEqual(["c1", "c2", "c3", "c4", "c5"]);

  // Trimming 2 s off the first clip shortens the video and moves what comes after it.
  await edit([{ op: "trim", id: "c1", from: 6 }]);
  let now = await tl();
  expect(now.tl.clips[0]).toMatchObject({ start: 0, length: 10, from: 6 });
  expect(now.tl.clips[1]).toMatchObject({ id: "c2", start: 10 });
  expect(now.tl.length).toBe(94);
  // The overlay tied to the second clip moved with it.
  expect(now.tl.inserts[0]).toMatchObject({ id: "i1", origin: 10, start: 18 });
  expect(now.v.versions).toHaveLength(before.v.versions.length + 1);
  expect(now.v.versions[0]).toMatchObject({ title: "Changed by hand" });
  expect(now.v.canKeep).toBe(true);

  await edit([{ op: "split", id: "c2", at: 40 }]);
  now = await tl();
  expect(now.tl.clips).toHaveLength(6);
  expect(now.tl.clips.slice(1, 3).map((c) => [c.from, c.to, c.length])).toEqual([
    [30, 40, 10],
    [40, 61, 21],
  ]);

  await edit([{ op: "move", id: "c1", index: 2 }]);
  now = await tl();
  expect(now.tl.clips.map((c) => c.id).slice(0, 3)).toEqual(["c2", "c6", "c1"]);
  expect(now.tl.clips[2]?.start).toBe(31);

  // A clip takes what's tied to it with it.
  await edit([{ op: "remove", id: "c3" }]);
  now = await tl();
  expect(now.tl.clips.some((c) => c.id === "c3")).toBe(false);
  expect(now.tl.texts.map((x) => x.id)).toEqual(["x1"]);

  await edit([{ op: "set", id: "x1", text: "Ana", from: 2, to: 4 }]);
  await edit([{ op: "set", id: "s1", at: 5 }]);
  now = await tl();
  expect(now.tl.texts[0]).toMatchObject({ text: "Ana", label: "Ana", length: 2 });
  expect(now.tl.sound[0]).toMatchObject({ start: 5, from: 5 });
  expect(now.v.versions).toHaveLength(before.v.versions.length + 6);
});

test("the fake refuses what can't be done and changes nothing", async () => {
  const { t, tl, edit } = await onFake();
  const before = await tl();
  // Both operations or neither: the second is refused, so the first isn't kept.
  await expect(
    edit([
      { op: "remove", id: "c1" },
      { op: "trim", id: "c2", to: 9000 },
    ]),
  ).rejects.toThrow("past the end");
  await expect(edit([{ op: "remove", id: "nope" }])).rejects.toThrow();
  expect(await tl()).toEqual(before);
  // t1's agent is working, so its video can't be changed by hand or rendered.
  await expect(t.edit("t1", { video: "Interview", ops: [] })).rejects.toThrow("agent");
  await expect(t.render("t1", { video: "Interview" })).rejects.toThrow("agent");
});

test("the fake's draft: started, some fractions, done, and a new preview to play", async () => {
  const { t, seen, tl } = await onFake();
  const before = (await tl()).v.outputs.length;
  await t.render("t2", { video: "Interview" });
  expect((await tl()).v.rendering).toEqual({ video: "Interview" });
  await expect(t.render("t2", { video: "Interview" })).rejects.toThrow("already");
  await until(() => seen.some((m) => m.type === "render" && m.done));
  const said = seen.flatMap((m) => (m.type === "render" ? [m] : []));
  expect(said[0]).toEqual({ type: "render", thread: "t2", video: "Interview" });
  expect(said.slice(1, -1).map((m) => m.fraction)).toEqual([0.2, 0.5, 0.8]);
  expect(said.at(-1)).toEqual({ type: "render", thread: "t2", video: "Interview", done: true });
  const after = (await tl()).v;
  expect(after.rendering).toBeUndefined();
  expect(after.outputs).toHaveLength(before + 1);
  expect(after.outputs[0]?.draft).toBe(true);
  await expect(t.render("t2", { video: "Short" })).rejects.toThrow("nothing on the timeline");
});

test("a change by hand starts a draft, and a newer one takes over", async () => {
  const { seen, tl, edit } = await onFake();
  const before = (await tl()).v.outputs.length;
  await edit([{ op: "remove", id: "x1" }]);
  await edit([{ op: "remove", id: "x2" }]);
  await until(() => seen.some((m) => m.type === "render" && m.done));
  await Bun.sleep(30);
  // Two started, one finished: the first gave way to the second.
  const said = seen.flatMap((m) => (m.type === "render" ? [m] : []));
  expect(said.filter((m) => m.fraction === undefined && !m.done)).toHaveLength(2);
  expect(said.filter((m) => m.done)).toHaveLength(1);
  expect((await tl()).v.outputs).toHaveLength(before + 1);
});
