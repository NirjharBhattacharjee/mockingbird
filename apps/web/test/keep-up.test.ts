import { expect, test } from "bun:test";
import { endOf, fileAt, keepUp, NEAR } from "../src/components/colour/keep-up.ts";
import { tenths } from "../src/components/video/graded.tsx";

const bar = (id: string, start: number, from: number, still = "a") => ({
  ...{ id, start, from, length: 4, label: id },
  still: `/api/threads/t/still?file=${still}&t=${from}`,
});

/**
 * Plays `clips` at 60 frames a second with a video whose seeks take `takes` seconds, as `live.ts`
 * drives it, and says how much of the time its frame was the player's, and how often it sought.
 */
function played(clips: ReturnType<typeof bar>[], takes: (n: number) => number, rate = 1) {
  const last = clips.at(-1);
  const end = last ? last.start + last.length : 0;
  let [now, paused, drawn, took, seeks, live] = [clips[0]?.from ?? 0, false, 0, 0.1, 0, 0];
  let aim: number | undefined;
  let busy: { to: number; until: number; from: number } | undefined;
  let frames = 0;
  // `wall` is the clock's seconds, which a seek takes; the player covers `rate` of the timeline's in each.
  for (let wall = 0, time = 0; time < end; wall += 1 / 60, time = wall * rate) {
    if (busy && wall >= busy.until) {
      took = Math.max(wall - busy.from, took * 0.7);
      now = busy.to;
      busy = undefined;
    } else if (!busy && !paused) now += rate / 60;
    if (!busy) drawn = now;
    const { clip, at, source } = fileAt(clips, time);
    frames++;
    if (Math.abs(drawn - at) <= NEAR) live++;
    if (busy) continue;
    const next = keepUp({
      ...{ time, now, speed: 1, rate, took, aim },
      end: clip && endOf(clips, clip),
      file: (t) => {
        const f = fileAt(clips, t);
        return f.source === source ? f.at : undefined;
      },
    });
    aim = next.aim;
    paused = !next.play;
    if (next.seek !== undefined) {
      busy = { to: next.seek, from: wall, until: wall + takes(seeks++) };
    }
  }
  return { live: live / frames, seeks };
}

// Node has no page; the still's address is read against one.
Object.assign(globalThis, { location: { origin: "http://127.0.0.1" } });
const cuts = [bar("1", 0, 1), bar("2", 4, 7), bar("3", 8, 14.5), bar("4", 12, 20.5)];

test("slow seeks land ahead of the player, so each cut costs about one (#916)", () => {
  // The first is a guess that falls short; the live view is back about a second into each clip.
  const r = played(cuts, () => 0.8);
  expect(r.seeks).toBeLessThanOrEqual(4);
  expect(r.live).toBeGreaterThan(0.7);
  // Uneven seeks too, long and short in turn.
  expect(played(cuts, (n) => (n % 2 ? 0.3 : 1.2)).live).toBeGreaterThan(0.6);
  expect(played(cuts, () => 0.05).live).toBeGreaterThan(0.95);
});

test.each([0.5, 1.5, 2])("at %px on the speed menu a seek still lands ahead (#1132)", (rate) => {
  const r = played(cuts, () => 0.5, rate);
  expect(r.seeks).toBeLessThanOrEqual(4);
  expect(r.live).toBeGreaterThan(0.6);
});

test("with transitions between files, one slow seek doesn't hide the view for good (#1132)", () => {
  // 2.5 s clips, each of its own file and starting 0.3 s before the last one ends.
  const mixed = [0, 1, 2, 3].map((n) => ({
    ...bar(`${n}`, n * 2.2, 1 + n * 3, `take${n}`),
    length: 2.5,
  }));
  expect(played(mixed, (n) => (n ? 0.05 : 2)).live).toBeGreaterThan(0.6);
});

const at = (o: Partial<Parameters<typeof keepUp>[0]>) =>
  keepUp({ time: 5, now: 8, speed: 1, took: 1, file: (t) => fileAt(cuts, t).at, ...o });

test("it plays with the player, waits when early and seeks ahead when late", () => {
  expect(at({})).toEqual({ play: true });
  // Early by less than a seek takes: it waits.
  const early = at({ now: 8.8 });
  expect(early.play).toBe(false);
  expect(early.seek).toBeUndefined();
  expect(early.aim).toBeCloseTo(5.8);
  // Late: ahead by the last seek and a quarter, and a tenth of a second.
  const late = at({ now: 2 });
  expect(late.play).toBe(false);
  expect(late.seek).toBeCloseTo(9.35);
  expect(late.aim).toBeCloseTo(6.35);
  // It holds there until the player arrives.
  expect(at({ now: 9.35, aim: 6.35 })).toEqual({ play: false, aim: 6.35 });
  expect(at({ time: 6.35, now: 9.35, aim: 6.35 })).toEqual({ play: true });
  // The player went back: waiting would take longer than a seek.
  expect(at({ time: 1, now: 9.35, aim: 6.35 }).seek).toBeCloseTo(3.35);
});

test("near a clip's end it seeks into the next one, unless that's another file's", () => {
  expect(at({ time: 7.5, now: 2 }).seek).toBeCloseTo(15.35);
  expect(at({ time: 7.5, now: 2, file: (t) => (t < 8 ? 7 + t - 4 : undefined) })).toEqual({
    play: false,
  });
  // With the clip's end given, it seeks no further than that, so a seek is still timed.
  const last = at({ time: 7.5, now: 2, end: 8, file: (t) => (t < 8 ? 7 + t - 4 : undefined) });
  expect(last.seek).toBeCloseTo(11);
  expect(last.aim).toBeCloseTo(8);
});

test("the badge's tenths carry into the seconds (#955)", () => {
  expect([0, 3.24, 3.97, 59.96, 61.5].map(tenths)).toEqual([
    ...["0:00.0", "0:03.2", "0:04.0", "1:00.0", "1:01.5"],
  ]);
});

test("the file is at the frame the render shows, once its frames are known (#1219)", () => {
  // Cut on frame 24 of a 24 fps video, where its own time is 0.012 s later; 60 fps footage from 1.613 s.
  const clips = [
    { ...bar("1", 0, 0), length: 1.012 },
    { ...bar("2", 1.012, 1.613), shownFrom: 1, to: 3 },
  ];
  const nth = (time: number, zero = 0, grid = true) =>
    (fileAt(clips, time, 24, { zero, ...(grid && { grid: { rate: 60, start: 0 } }) }).at - zero) *
    60;
  // It opens on frame 97, the first from 1.613 s on, and its next has the 3rd from there (1/24 s is 2.5 of them).
  expect(nth(1.02)).toBeCloseTo(98.5);
  expect(nth(1 + 1.5 / 24)).toBeCloseTo(100.5);
  // Counted from the file's own start, as the engine counts.
  expect(nth(1.02, 5)).toBeCloseTo(98.5);
  // Off a grid: the frame on screen at the clip's own time.
  expect(nth(1.02, 0, false) / 60).toBeCloseTo(1.613, 3);
  expect(nth(1 + 1.5 / 24, 0, false) / 60).toBeCloseTo(1.613 + 1 / 24, 3);
});
