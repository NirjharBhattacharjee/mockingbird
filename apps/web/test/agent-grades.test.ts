import { expect, test } from "bun:test";
import { type Bar, GRADE_DEFAULTS, type Grade, type ThreadVideo } from "@mockingbird/wire";
import {
  changesIn,
  dismiss,
  dropAgentGrades,
  endedOf,
  see,
  turn,
  type Watch,
} from "../src/lib/agent-grades.ts";
import type { VideoState } from "../src/lib/use-video.ts";

const g = (p: Partial<Grade>): Grade => ({ ...GRADE_DEFAULTS, ...p });
const warm = g({ look: "warm-film" });
const dark = g({ exposure: -0.5 });
const darker = g({ exposure: -1 });

const storage = () => {
  const m = new Map<string, string>();
  return {
    size: () => m.size,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
};

const clip = (id: string, grade?: Grade, label = `take ${id}`): Bar => ({
  ...{ id, label, start: 0, length: 1 },
  ...(grade && { grade }),
});
const cut = (clips: Bar[], name = "Interview") => ({ name, clips });
/** Each call is a fetch's own answer, even with the same clips in it. */
const video = (...cuts: ReturnType<typeof cut>[]) =>
  ({ timelines: cuts }) as unknown as ThreadVideo;

let ids = 0;
let clock = 0;
/**
 * A page with a thread open: `now` changes what it holds, and `marks` is what it shows. A video
 * given to it is from a fetch that began just then, or at `asked`.
 */
function page(store = storage(), id = `ag${++ids}`) {
  const watch: Watch = {};
  const reloads = { times: 0 };
  let held = { working: false, busy: false, stale: false } as {
    working: boolean;
    busy: boolean;
    stale: boolean;
    error?: string;
    asked?: number;
    video?: ThreadVideo;
  };
  return {
    id,
    store,
    reloads,
    now(to: Partial<typeof held>) {
      held = { ...held, ...(to.video && { asked: ++clock }), ...to };
      const state = { ...held, reload: () => void reloads.times++ } as unknown as VideoState;
      see(id, { working: held.working, busy: held.busy, state }, watch, store, ++clock);
    },
    marks: (name = "Interview") =>
      changesIn(
        id,
        held.video?.timelines.find((t) => t.name === name),
        store,
      ).map((c) => [c.n, c.before] as const),
  };
}
const plain = () => video(cut([clip("c1"), clip("c2", warm), clip("c3")]));
const graded = (two = dark) => video(cut([clip("c1"), clip("c2", two), clip("c3", dark)]));
const BOTH = [
  [2, warm],
  [3, GRADE_DEFAULTS],
] as const;

test("the clips the agent grades are marked as it works, with their grades from before", () => {
  const p = page();
  p.now({ video: plain() });
  p.now({ working: true });
  expect(p.marks()).toEqual([]);
  p.now({ video: video(cut([clip("c1"), clip("c2", dark), clip("c3")])) });
  expect(p.marks()).toEqual([[2, warm]]);
  // A second step on it, and another clip: still from before the turn.
  p.now({ video: graded(darker) });
  expect(p.marks()).toEqual([...BOTH]);
  // A clip put back as it was isn't changed.
  p.now({ video: plain() });
  expect(p.marks()).toEqual([]);
});

test("a turn's last save counts when its fetch comes after the end", () => {
  const p = page();
  p.now({ video: plain() });
  p.now({ working: true });
  p.now({ working: false });
  // The video on screen may be from before that save, so it's asked for again, once.
  expect(p.reloads.times).toBe(1);
  p.now({});
  expect(p.reloads.times).toBe(1);
  p.now({ video: graded() });
  expect(p.marks()).toEqual([...BOTH]);
  // It's settled now: the same grades again change nothing.
  p.now({ video: graded() });
  expect(p.marks()).toEqual([...BOTH]);
});

test("a turn's last save counts when its fetch came before the end", () => {
  const p = page();
  p.now({ video: plain() });
  p.now({ working: true });
  p.now({ video: graded() });
  p.now({ working: false });
  expect(p.marks()).toEqual([...BOTH]);
  p.now({ video: graded() });
  expect(p.marks()).toEqual([...BOTH]);
});

test("a clip a person saves over loses its mark for good, and the others keep theirs", () => {
  const p = page();
  p.now({ video: plain() });
  p.now({ working: true });
  p.now({ video: graded() });
  p.now({ working: false });
  p.now({ video: graded() });
  p.now({ busy: true });
  expect(p.marks()).toEqual([...BOTH]);
  p.now({ busy: false, video: graded(darker) });
  expect(p.marks()).toEqual([[3, GRADE_DEFAULTS]]);
  // Back on the agent's grade, it's the person's doing.
  p.now({ video: graded() });
  expect(p.marks()).toEqual([[3, GRADE_DEFAULTS]]);
});

test("a save by hand before the turn's last fetch isn't taken for the agent's", () => {
  const p = page();
  p.now({ video: plain() });
  p.now({ working: true });
  p.now({ video: graded() });
  p.now({ working: false });
  p.now({ busy: true });
  // Clip 1 graded by hand, and clip 2 again.
  const byHand = video(cut([clip("c1", warm), clip("c2", darker), clip("c3", dark)]));
  p.now({ busy: false, video: byHand });
  expect(p.marks()).toEqual([[3, GRADE_DEFAULTS]]);
});

test("a save by hand still on its way as a turn starts isn't taken for the agent's", () => {
  const p = page();
  p.now({ video: plain() });
  p.now({ busy: true });
  p.now({ working: true });
  const byHand = () => video(cut([clip("c1", warm), clip("c2", warm), clip("c3")]));
  p.now({ busy: false, video: byHand() });
  expect(p.marks()).toEqual([]);
  p.now({ video: video(cut([clip("c1", dark), clip("c2", warm), clip("c3")])) });
  expect(p.marks()).toEqual([[1, warm]]);
});

test("a video from the last visit, or from before a failed fetch, is not what the turn began with", () => {
  for (const old of [{ stale: true }, { error: "No answer" }]) {
    const p = page();
    p.now({ ...old, video: plain() });
    p.now({ working: true });
    // The first fresh one has a grade that may be the agent's: that can't be known.
    p.now({ stale: false, error: undefined, video: graded() });
    expect(p.marks()).toEqual([]);
    p.now({ video: graded(darker) });
    expect(p.marks()).toEqual([[2, dark]]);
    // Nor does one settle the turn.
    p.now({ working: false });
    p.now({ ...old, video: plain() });
    p.now({ stale: false, error: undefined, video: graded(darker) });
    expect(p.marks()).toEqual([[2, dark]]);
  }
});

test("a turn that ends while the page is on another thread is settled on coming back", () => {
  const p = page();
  p.now({ video: plain() });
  p.now({ working: true });
  // Away: the state still says when it ends.
  expect(turn(p.id, false, p.store)).toBe("ended");
  const back = page(p.store, p.id);
  back.now({ stale: true, video: plain() });
  expect(back.marks()).toEqual([]);
  back.now({ stale: false, video: graded() });
  expect(back.marks()).toEqual([...BOTH]);
  back.now({ video: graded(darker) });
  expect(back.marks()).toEqual([[3, GRADE_DEFAULTS]]);
});

test("a turn that starts while the page is on another thread lets go of the last one's marks", () => {
  const p = page();
  p.now({ video: plain() });
  p.now({ working: true });
  // That turn ends and another starts, both unseen.
  turn(p.id, false, p.store);
  turn(p.id, true, p.store);
  const back = page(p.store, p.id);
  back.now({ working: true, stale: true, video: plain() });
  back.now({ stale: false, video: graded() });
  expect(back.marks()).toEqual([]);
  back.now({ video: graded(darker) });
  expect(back.marks()).toEqual([[2, dark]]);
  // One that also ends unseen leaves nothing to say.
  turn(p.id, false, p.store);
  turn(p.id, true, p.store);
  turn(p.id, false, p.store);
  const later = page(p.store, p.id);
  later.now({ video: graded(darker) });
  later.now({ video: graded() });
  expect(later.marks()).toEqual([]);
});

test("the next turn starts over, also before the last one's fetch is in", () => {
  const p = page();
  p.now({ video: plain() });
  p.now({ working: true });
  p.now({ video: graded() });
  p.now({ working: false });
  p.now({ working: true });
  expect(p.marks()).toEqual([]);
  // The last one's own last save, which came in only now, isn't this one's.
  p.now({ video: graded(darker) });
  expect(p.marks()).toEqual([]);
  p.now({ video: graded(warm) });
  expect(p.marks()).toEqual([[2, darker]]);
  // Its end is asked about as the first one's was.
  p.now({ working: false });
  expect(p.reloads.times).toBe(2);
});

test("a clip added in the turn, or whose id is on another file, has no mark; one that moved does", () => {
  const p = page();
  p.now({ video: plain() });
  p.now({ working: true });
  const clips = [clip("c3", dark), clip("c4", dark), clip("c2", dark, "other take"), clip("c1")];
  p.now({ video: video(cut(clips)) });
  expect(p.marks()).toEqual([[1, GRADE_DEFAULTS]]);
  p.now({ working: false });
  p.now({ video: video(cut(clips)) });
  expect(p.marks()).toEqual([[1, GRADE_DEFAULTS]]);
});

test("a mark that says who made the grade isn't a change of colour", () => {
  const p = page();
  p.now({ video: plain() });
  p.now({ working: true });
  p.now({ video: video(cut([clip("c1", g({ fitted: "natural 1 - x" })), clip("c2", warm)])) });
  expect(p.marks()).toEqual([]);
});

test("each video of the thread has its own clips", () => {
  const p = page();
  const both = (a?: Grade, b?: Grade) => video(cut([clip("c1", a)]), cut([clip("c1", b)], "Short"));
  p.now({ video: both() });
  p.now({ working: true });
  p.now({ video: both(undefined, dark) });
  p.now({ working: false });
  p.now({ video: both(undefined, dark) });
  expect(p.marks()).toEqual([]);
  expect(p.marks("Short")).toEqual([[1, GRADE_DEFAULTS]]);
});

test("marks can be let go of, and a deleted thread leaves none in storage", () => {
  const p = page();
  const turned = () => {
    p.now({ video: plain() });
    p.now({ working: true });
    p.now({ video: graded() });
    p.now({ working: false });
    p.now({ video: graded() });
    expect(p.marks()).toEqual([...BOTH]);
    expect(p.store.size()).toBe(1);
  };
  turned();
  dismiss(p.id, graded().timelines[0], p.store);
  expect(p.marks()).toEqual([]);
  p.now({ video: graded(darker) });
  expect(p.marks()).toEqual([]);
  expect(p.store.size()).toBe(0);
  turned();
  dropAgentGrades(p.id, p.store);
  expect(p.marks()).toEqual([]);
  expect(p.store.size()).toBe(0);
});

test("the notes are read back from storage after a reload, and unreadable ones are none", () => {
  const s = storage();
  const read = { getItem: (_: string) => null as string | null, setItem() {}, removeItem() {} };
  const p = page(s);
  p.now({ video: plain() });
  p.now({ working: true });
  p.now({ video: graded() });
  p.now({ working: false });
  p.now({ video: graded() });
  // Another id stands for a page that has nothing of this thread's in memory.
  const kept = s.getItem(`mockingbird:agent-grades:${p.id}`);
  const after = changesIn("ag-reload", graded().timelines[0], { ...read, getItem: () => kept });
  expect(after.map((c) => [c.n, c.before])).toEqual([
    [2, warm],
    [3, GRADE_DEFAULTS],
  ]);
  for (const [i, bad] of ["{", "null", "3", "{}"].entries())
    expect(changesIn(`ag-bad${i}`, graded().timelines[0], { ...read, getItem: () => bad })).toEqual(
      [],
    );
});

test("an answer that was on its way as the turn ended doesn't settle it", () => {
  const p = page();
  p.now({ video: plain() });
  p.now({ working: true });
  const began = ++clock;
  p.now({ working: false });
  // It began before the end, so the agent's last save may not be in it.
  p.now({ video: plain(), asked: began });
  expect(endedOf(p.id)).toBe(0);
  p.now({ video: graded() });
  expect(endedOf(p.id)).toBe(1);
  expect(p.marks()).toEqual([...BOTH]);
});

test("a thread opened as its turn ends asks again for a video that began too soon", () => {
  const p = page();
  p.now({ working: true });
  const began = ++clock;
  p.now({ working: false });
  // Nothing to replace yet: its first fetch is on its way.
  expect(p.reloads.times).toBe(0);
  p.now({ video: plain(), asked: began });
  expect(p.reloads.times).toBe(1);
});

test("a reload in the middle of a turn keeps the grades from before it", () => {
  const p = page();
  p.now({ video: plain() });
  p.now({ working: true });
  p.now({ video: graded() });
  const again = page(p.store, p.id);
  again.now({ working: true });
  again.now({ video: graded(darker) });
  expect(again.marks()).toEqual([...BOTH]);
});

test("ended counts the turns seen working here, once their last fetch is in", () => {
  const p = page();
  p.now({ video: plain() });
  p.now({ working: true });
  p.now({ working: false });
  expect(endedOf(p.id)).toBe(0);
  p.now({ video: graded() });
  p.now({ video: graded() });
  expect(endedOf(p.id)).toBe(1);
  // One that ended while the page was elsewhere isn't counted.
  p.now({ working: true });
  turn(p.id, false, p.store);
  const back = page(p.store, p.id);
  back.now({ video: graded(darker) });
  expect(back.marks()).toEqual([[2, dark]]);
  expect(endedOf(p.id)).toBe(1);
});

test("letting go of the marks leaves the thread's other videos theirs", () => {
  const p = page();
  const both = (a?: Grade) => video(cut([clip("c1", a)]), cut([clip("c1", a)], "Short"));
  p.now({ video: both() });
  p.now({ working: true });
  p.now({ working: false });
  p.now({ video: both(dark) });
  dismiss(p.id, both(dark).timelines[0], p.store);
  expect(p.marks()).toEqual([]);
  expect(p.marks("Short")).toEqual([[1, GRADE_DEFAULTS]]);
});

test("marks let go of while the agent waits on a question come back only for what it changes next", () => {
  const p = page();
  p.now({ video: plain() });
  p.now({ working: true });
  p.now({ video: graded() });
  dismiss(p.id, graded().timelines[0], p.store);
  expect(p.marks()).toEqual([]);
  p.now({ video: graded(darker) });
  expect(p.marks()).toEqual([[2, dark]]);
});
