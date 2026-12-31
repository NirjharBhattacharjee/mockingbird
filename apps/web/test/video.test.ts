import { expect, test } from "bun:test";
import type { Changed, Item, Output, Timeline } from "@mockingbird/wire";
import { fake } from "../src/dev/fake.ts";
import { fifty } from "../src/dev/fake-review.ts";
import {
  ago,
  blocks,
  boardFor,
  clock,
  damagedSaid,
  echoes,
  emptied,
  fold,
  idsOf,
  kindSaid,
  madeWhen,
  markOf,
  opensOn,
  refreshes,
  shapeOf,
  shownOf,
  timecode,
  timelineOf,
  unfolds,
  wait,
} from "../src/lib/video.ts";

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

test("a timecode is the time in whole frames, as many a second as the rate is nearest to", () => {
  expect(timecode(0, 60)).toBe("00:00:00:00");
  expect(timecode(6.4, 30)).toBe("00:00:06:12");
  expect(timecode(3725.5, 25)).toBe("01:02:05:12");
  // Not known, or not a rate: 30 a second.
  for (const none of [undefined, 0, Number.NaN]) expect(timecode(1.5, none)).toBe("00:00:01:15");
  // 29.97 counts 30 to a second, and a minute is a minute.
  expect(timecode(60, 30_000 / 1001)).toBe("00:01:00:00");
  expect(timecode(5 / 23.976, 23.976)).toBe("00:00:00:05");
  // A frame's own time read back a microsecond early is still that frame, and half way to the next too.
  for (let n = 0; n < 120; n++) {
    const said = `00:00:0${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}`;
    for (const at of [n / 60 - 1e-6, (n + 0.5) / 60]) expect(timecode(at, 60)).toBe(said);
  }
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

  expect(back.replaces?.title).toBe("Kept: Tighter intro");
  await t.keep("t1");
  const kept = await t.video("t1");
  expect([kept.canKeep, kept.current, kept.replaces]).toEqual([false, true, undefined]);
  expect((await t.video("t4")).outputs).toEqual([]);
});

const empty = (name: string): Timeline => ({
  name,
  length: 0,
  clips: [],
  texts: [],
  inserts: [],
  sound: [],
  captions: false,
});
const cut = (name: string): Timeline => ({
  ...empty(name),
  length: 4,
  clips: [{ id: "c1", start: 0, length: 4, label: "Take" }],
});
const render = (name: string, video?: string): Output => ({
  name,
  url: "",
  at: 0,
  bytes: 1,
  draft: true,
  ...(video && { video }),
});

test("the timeline is of the video the picture is of (#401)", () => {
  // The project's empty video first, and the agent's second video rendered.
  const one = {
    timelines: [empty("Talk"), cut("talk-short")],
    outputs: [render("b", "talk-short")],
  };
  expect(timelineOf(one, shownOf(one.outputs))?.name).toBe("talk-short");
  // Two videos with clips: it follows the render, not the first in the list.
  const two = { timelines: [cut("Talk"), cut("Talk 60s")], outputs: [render("b", "Talk 60s")] };
  expect(timelineOf(two, shownOf(two.outputs))?.name).toBe("Talk 60s");
  // An older render picked by the user is of the first video, and the timeline goes with it.
  const old = { ...two, outputs: [...two.outputs, render("a", "Talk")] };
  expect(timelineOf(old, shownOf(old.outputs, { name: "a", newest: "b" }))?.name).toBe("Talk");
  // No render says which video: the first with clips, so an empty one never hides a cut.
  expect(timelineOf({ ...one, outputs: [render("x")] }, render("x"))?.name).toBe("talk-short");
  expect(timelineOf({ timelines: [], outputs: [] }, undefined)).toBeUndefined();
});

test("a video or render the user picked holds until a newer render arrives", () => {
  const v = { timelines: [cut("Talk"), cut("Talk 60s")], outputs: [render("b", "Talk 60s")] };
  const picked = { name: "Talk", newest: "b" };
  expect(timelineOf(v, shownOf(v.outputs), picked)?.name).toBe("Talk");
  const newer = { ...v, outputs: [render("c", "Talk 60s"), ...v.outputs] };
  expect(timelineOf(newer, shownOf(newer.outputs), picked)?.name).toBe("Talk 60s");
  expect(shownOf(newer.outputs, { name: "b", newest: "b" })?.name).toBe("c");
  expect(shownOf(newer.outputs, { name: "b", newest: "c" })?.name).toBe("b");
  // Before anything is rendered, a pick holds too.
  expect(timelineOf({ ...v, outputs: [] }, undefined, { name: "Talk 60s" })?.name).toBe("Talk 60s");
});

test("a render of an earlier edit says so, in place of when it was made (#403)", () => {
  const o: Output = { name: "a.mp4", url: "", at: NOW - 120_000, bytes: 1, draft: true };
  expect(madeWhen(o, NOW)).toBe("2 minutes ago");
  expect(madeWhen({ ...o, stale: true }, NOW)).toBe("from before the last change");
});

test("only a full render is called Final; a look board is a look board (#420)", () => {
  const o: Output = { name: "a.mp4", url: "", at: NOW, bytes: 1, draft: false };
  expect(kindSaid({ ...o, final: true })).toBe("Final");
  expect(kindSaid({ ...o, board: true })).toBe("Look board");
  expect(kindSaid({ ...o, draft: true })).toBe("Preview");
  // A clip the agent named itself, or a motion clip, is neither a preview nor the final video.
  expect(kindSaid(o)).toBe("Video");
});

test("a video emptied under its render has nothing to preview (#403)", () => {
  const tl = (name: string, clips: number) =>
    ({ name, clips: Array.from({ length: clips }, () => ({})) }) as unknown as Timeline;
  const o: Output = { name: "a.mp4", url: "", at: NOW, bytes: 1, draft: true, video: "Film" };
  expect(emptied(o, tl("Film", 0))).toBe(true);
  expect(emptied({ ...o, video: undefined }, tl("Film", 0))).toBe(true);
  expect(emptied(o, tl("Film", 1))).toBe(false);
  // A render of another video is still that video's picture.
  expect(emptied(o, tl("Short", 0))).toBe(false);
  expect(emptied(undefined, tl("Film", 0))).toBe(false);
});

test("a damaged video is named only when there's more than one video", () => {
  expect(damagedSaid("Film", false)).toStartWith("This video's file is damaged");
  expect(damagedSaid("Film", true)).toStartWith("The file of the video Film is damaged");
  // A newer mockingbird's video isn't damaged, and going back would undo what it saved (#1160).
  expect(damagedSaid("Film", true, true)).toStartWith(
    "A newer mockingbird may have made the video Film",
  );
  expect(damagedSaid("Film", false, true)).not.toContain("Go back");
});

test("a version whose one change is its heading says it once (#406)", () => {
  const v = (title: string, ...texts: string[]) => ({
    id: "a",
    at: 0,
    title,
    changes: texts.map((text) => ({ text })),
  });
  expect(echoes(v("Video talk added", "Video talk added"))).toBe(true);
  expect(echoes(v("2 clips added", "Clip 1 added", "Clip 2 added"))).toBe(false);
  expect(echoes(v("Went back to: Captions turned on", "Captions turned on"))).toBe(false);
});

test("the look question shows its own look's board, and none when it has none (#420)", () => {
  const board = (name: string, at: number): Output => ({
    name,
    url: "",
    at,
    bytes: 1,
    draft: false,
    board: true,
  });
  const q = (input: Record<string, unknown>): Item => ({
    id: "q",
    at: 0,
    kind: "question",
    title: "Use the B look?",
    tool: "",
    input,
  });
  // B's board drawn first, then A's: the question about B still shows B's.
  const outputs = [board("videos/Film/a-board-1.mp4", 2), board("videos/Film/b-board-1.mp4", 1)];
  expect(boardFor(q({ look: "b" }), outputs)?.name).toBe("videos/Film/b-board-1.mp4");
  expect(boardFor(q({ look: "c" }), outputs)).toBeUndefined();
  expect(boardFor(q({}), outputs)).toBeUndefined();
  // An agent's own question never gets one.
  expect(
    boardFor({ ...q({ look: "b" }), tool: "AskUserQuestion" } as Item, outputs),
  ).toBeUndefined();
});

test("the fake's thread asking about a look is running and waiting, as the engine's are", async () => {
  const t6 = (await fake({ delay: 1 }).state()).projects
    .flatMap((p) => p.threads)
    .find((x) => x.id === "t6");
  expect(t6).toMatchObject({ running: true, waiting: true });
});

test("a wipe's frame takes the picture's shape, 16:9 until it has one (#553)", () => {
  expect(shapeOf(0, 0)).toBeCloseTo(16 / 9);
  expect(shapeOf(1920, 1080)).toBeCloseTo(16 / 9);
  expect(shapeOf(1080, 1920)).toBeCloseTo(9 / 16);
});

test("History folds neighbours of one name: 50 versions, 43 of them one grade's saves, are 8 rows (#666)", () => {
  const rows = fold(fifty(NOW));
  expect(rows.map((r) => r.length)).toEqual([43, 1, 1, 1, 1, 1, 1, 1]);
  // Newest first, within a row too, so its first is the one Go back to this goes to.
  expect(rows[0]?.[0]?.id).toBe("v50");
  // A name met again after another isn't folded into the first.
  const v = (id: string, title: string) => ({ id, at: 0, title, changes: [] });
  expect(fold([v("3", "A"), v("2", "B"), v("1", "A")]).length).toBe(3);
  expect(
    markOf([
      { text: "", kind: "added" },
      { text: "", kind: "added" },
    ]),
  ).toBe("added");
  expect(
    markOf([
      { text: "", kind: "added" },
      { text: "", kind: "removed" },
    ]),
  ).toBe("changed");
  expect(markOf([{ text: "" }])).toBe("changed");
});

test("What changed opens on pictures that are there at once, never on frames that have to be made (#608)", () => {
  const frame = "/api/threads/t2/frame?v=v2&file=a&at=1";
  const moved = { text: "Text moved", before: frame, after: frame };
  const clip = { text: "Clip 1 added", after: "/api/still?a" };
  expect(opensOn([{ text: "New order" }, moved, clip])).toBe(2);
  expect(opensOn([{ text: "New order" }, moved])).toBe(-1);
  expect(opensOn([])).toBe(-1);
});

test("two changes in the same words have a name each, which one added above them doesn't change", () => {
  const same = { text: "Picture logo.png added at 0:00.0" };
  const ids = idsOf([same, same]);
  expect(new Set(ids).size).toBe(2);
  expect(idsOf([{ text: "Clip 1 removed" }, same, same]).slice(1)).toEqual(ids);
});

test("a History row opens only when it has more to show", () => {
  const v = (title: string, ...changes: Changed[]) => ({ id: title, at: 0, title, changes });
  // A version whose changes couldn't be read has none.
  expect(unfolds([v("First cut")])).toBe(false);
  expect(unfolds([v("New order", { text: "New order" })])).toBe(false);
  expect(unfolds([v("First cut"), v("First cut")])).toBe(true);
  expect(unfolds([v("Trim", { text: "Trim", after: "/still" })])).toBe(true);
  expect(unfolds([v("By hand", { text: "Clip 1 trimmed" })])).toBe(true);
});
