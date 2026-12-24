import { expect, test } from "bun:test";
import { parseSrt, toSrt } from "@mockingbird/captions";
import { lengthOf } from "@mockingbird/timeline";
import { frameAt, timeline } from "../src/render/camera.ts";
import { framesOf, onClips, place, placed } from "../src/render/place.ts";
import type { Shaped } from "../src/render/types.ts";

/** `n` clips whose lengths are anything, to the millisecond, as cuts at word edges are. */
const random = (n: number, seed = 7, least = 0.2, more = least + 0.3): Shaped[] => {
  let x = Math.round(seed * 1000) + 7;
  const next = () => {
    x = (x * 48271) % 2147483647;
    return x / 2147483647;
  };
  return Array.from({ length: n }, () => {
    const from = Math.round(next() * 20_000) / 1000;
    return { from, to: Math.round((from + least + next() * (more - least)) * 1000) / 1000 };
  });
};

const RATES = [23.976, 24, 25, 29.97, 30, 50, 59.94, 60];

test("each cut is within a frame of its time, however many come before it (#837, #1089)", () => {
  for (const fps of RATES) {
    for (const n of [1, 2, 3, 40, 400]) {
      const clips = random(n, n + fps).map((c, i) => ({
        ...c,
        ...(i % 7 === 3 && { speed: 1.5 }),
        ...(i % 9 === 4 && { transition: { type: "fade", duration: 0.1 } }),
      }));
      const { starts, length } = timeline(clips);
      const cut = place(clips, fps);
      for (const [i, c] of cut.entries()) {
        expect(Math.abs(c.at - (starts[i] as number) * fps)).toBeLessThanOrEqual(1 + 1e-5);
        // As long as its stretch to within a frame, so none is lost from a word at its end but part of one.
        expect(Math.abs(c.frames - lengthOf(c) * fps)).toBeLessThanOrEqual(1 + 1e-5);
        expect(c.frames).toBeGreaterThan(0);
        // Its sound is its picture's, and no gap or overlap comes before it but a transition's.
        expect(c.heard).toEqual({ from: c.at, to: c.at + c.frames });
        const before = cut[i - 1];
        const over = before ? before.at + before.frames - c.at : 0;
        if (c.transition && before)
          expect(Math.abs(over - 0.1 * fps)).toBeLessThanOrEqual(1 + 1e-5);
        else expect(over).toBe(0);
      }
      // The end is the nearest.
      expect(Math.abs(framesOf(cut) - length * fps)).toBeLessThanOrEqual(0.5 + 1e-5);
    }
  }
});

test("half an hour of word-edge cuts: sound and picture share their frames to the end (#1089)", () => {
  for (const fps of [29.97, 60]) {
    const clips = random(1200, 5, 1, 2);
    const { starts, length } = timeline(clips);
    expect(length).toBeGreaterThan(1790);
    const cut = place(clips, fps);
    for (const [i, c] of cut.entries()) {
      expect([c.heard.from, c.heard.to]).toEqual([c.at, c.at + c.frames]);
      expect(Math.abs(c.at - (starts[i] as number) * fps)).toBeLessThanOrEqual(1 + 1e-5);
    }
  }
});

test("a caption is within half a frame of its word, and what's in a clip moves with it (#1089)", () => {
  for (const fps of RATES) {
    const clips = random(200, fps).map((c, i) => ({
      ...c,
      ...(i % 7 === 3 && { speed: 1.5 }),
      // By turns, a sound that starts 60 ms before its picture, or after it.
      ...(i % 5 === 2 && { sound: { from: c.from - 0.06 * (i % 7 === 3 ? 1.5 : 1), to: c.to } }),
    }));
    // The one before each gives up as much of its sound.
    for (const [i, c] of clips.entries()) {
      const next = clips[i + 1];
      if (next?.sound)
        c.sound = { from: c.sound?.from ?? c.from, to: c.to - 0.06 * (c.speed ?? 1) };
    }
    const { starts } = timeline(clips);
    const cut = place(clips, fps);
    const on = onClips(cut, fps);
    for (const [i, c] of cut.entries()) {
      const { from, to } = c.sound ?? c;
      const speed = c.speed ?? 1;
      // A word in the middle of its sound, and where it's heard and shown.
      const word = from + Math.round(((to - from) / 2) * 1000) / 1000;
      const t = (starts[i] as number) + (word - c.from) / speed;
      const heard = c.heard.from + ((word - from) / speed) * fps;
      const [cue] = parseSrt(on.captions(toSrt([{ start: t, end: t + 5, text: "so" }])) as string);
      const shown = frameAt(cue?.start as number, fps);
      // An SRT's times are whole milliseconds, twice.
      expect(Math.abs(shown - heard)).toBeLessThanOrEqual(0.5 + 0.0015 * fps);
      const sound = on.sound({ at: starts[i] as number }).at;
      expect(sound * fps).toBeCloseTo(c.at, 6);
      const layer = on.layer({ from: starts[i] as number, to: (starts[i] as number) + 0.1 });
      expect(layer.from * fps).toBeCloseTo(c.at, 6);
    }
    // Moved once: what's done is left alone.
    const done = { from: 1.234, to: 2.345 };
    expect(onClips(cut, fps, true).layer(done)).toEqual(done);
  }
});

test("clips of one to three frames each keep one at least", () => {
  for (const fps of RATES) {
    for (let seed = 1; seed < 30; seed++) {
      const ms = (t: number) => Math.round(t * 1000) / 1000;
      const clips = random(150, seed).map(({ from }, i) => ({
        from,
        // Rounded up, so none is shorter than its frames.
        to:
          from +
          Math.ceil(((((i * seed) % 3) + 1) / fps) * 1000) / 1000 +
          (i % 11 ? 0 : ms(from % 0.4)),
      }));
      const { starts } = timeline(clips);
      for (const [i, c] of place(clips, fps).entries()) {
        expect(c.frames).toBeGreaterThan(0);
        expect(Math.abs(c.at - (starts[i] as number) * fps)).toBeLessThanOrEqual(1 + 1e-5);
      }
    }
  }
});

test("clips on whole frames are where they always were, and the fixed points don't change", () => {
  for (const fps of [24, 25, 30, 60]) {
    let at = 0;
    const clips = random(300, 3).map(({ from, to }) => ({
      from: Math.round(from * fps) / fps,
      to: Math.round(to * fps) / fps + 1,
    }));
    for (const c of place(clips, fps)) {
      expect(c.at).toBe(at);
      at += Math.round((c.to - c.from) * fps);
    }
  }
  // Pinned: another computer or a later version has to give the same cuts.
  expect(
    place(random(60, 7, 1, 2), 29.97)
      .filter((_, i) => i % 6 === 5)
      .map((c) => c.at),
  ).toMatchInlineSnapshot(`
    [
      244,
      507,
      790,
      1042,
      1282,
      1530,
      1793,
      2069,
      2337,
      2617,
    ]
  `);
});

test("a J or L cut's sound meets on its own frame, and a part of an edit keeps its places", () => {
  // The second clip's sound starts 0.1 s early, the third's 0.2 s late.
  const cut = place(
    [
      { from: 0, to: 1, sound: { from: 0, to: 0.9 } },
      { from: 5, to: 6, sound: { from: 4.9, to: 6.2 } },
      { from: 8, to: 9, sound: { from: 8.2, to: 9 } },
    ],
    30,
  );
  expect(cut.map((c) => c.heard)).toEqual([
    { from: 0, to: 27 },
    { from: 27, to: 66 },
    { from: 66, to: 90 },
  ]);
  const part = cut.slice(1);
  expect(placed(part, 30)).toBe(part);
  expect(framesOf(part)).toBe(60);
});

test("a clip a frame long to the millisecond keeps its frame", () => {
  const cut = place([{ from: 0, to: 1.01 }, ...Array(30).fill({ from: 2, to: 2.033 })], 30);
  expect(cut.every((c) => c.frames >= 1)).toBe(true);
  expect(framesOf(cut)).toBe(60);
});

test("a layer that starts or ends on a cut does so on the cut's frame (#837)", () => {
  // The cut's at 10.4833 s, frame 314.5; a project says 10.483, which alone is frame 314.
  const cut = place(
    [
      { from: 0, to: 314.5 / 30 },
      { from: 20, to: 25 },
    ],
    30,
  );
  expect(cut[1]?.at).toBe(315);
  const on = onClips(cut, 30).layer;
  expect(on({ from: 9, to: 10.483 })).toEqual({ from: 9, to: 10.5 });
  // One that ends inside a clip goes with it: 0.517 s after the cut is 16 frames, here and wherever it moves.
  expect(on({ from: 10.483, to: 11 })).toEqual({ from: 10.5, to: 331 / 30 });
  // Off a cut, it's the nearest frame.
  expect(on({ from: 3.01, to: 3.02 })).toEqual({ from: 3, to: 91 / 30 });
});

/** The clips with a J or L cut of up to 0.3 s at every other one. */
const led = (clips: Shaped[]) => {
  for (let i = 2; i < clips.length; i += 2) {
    const [a, b] = [clips[i - 1] as Shaped, clips[i] as Shaped];
    const by = (((i * 37) % 250) + 50) * (i % 4 ? 0.001 : -0.001);
    a.sound = { from: a.sound?.from ?? a.from, to: a.to + by };
    b.sound = { from: b.from + by, to: b.to };
  }
  return clips;
};

test("the sound before a J or L cut runs on by just what its place is short of (#1089)", () => {
  let longest = 0;
  for (const fps of RATES) {
    const cut = place(led(random(400, 11, 1, 5)), fps);
    for (const [i, c] of cut.entries()) {
      const next = cut[i + 1];
      const own = c.sound ?? c;
      const short = (c.heard.to - c.heard.from) / fps - (own.to - own.from);
      const moved = next?.sound && next.sound.from !== next.from;
      // At an ordinary cut, only by what the start of its own sound was rounded sooner.
      const sooner = c.sound && next ? (c.at - c.heard.from) / fps - (c.from - c.sound.from) : 0;
      const most = i && !moved ? Math.min(short, sooner) : short;
      if ((moved || sooner) && most > 1e-6) expect(c.past).toBeCloseTo(most, 5);
      else expect(c.past).toBeUndefined();
      longest = Math.max(longest, (c.past ?? 0) * fps);
    }
  }
  expect(longest).toBeGreaterThan(1);
  // A proxy goes on for 0.1 s past the sound's end: more than this at any rate from 15 a second.
  expect(longest).toBeLessThan(1.5);
});

test("no cut beside a J or L cut has a longer hole than with each edge rounded by itself (#1089)", () => {
  for (const fps of RATES) {
    /** Milliseconds of silence before each cut: here, and as it was before the cuts had fixed points. */
    const holes = { ordinary: [[], []], moved: [[], []] } as Record<string, [number[], number[]]>;
    for (let seed = 1; seed < 100; seed++) {
      const clips = led(random(60, seed, 1, 5));
      // Every other J or L cut an ordinary one, so there are clips with one of each kind.
      for (let i = 4; i < clips.length; i += 4) {
        const [a, b] = [clips[i - 1] as Shaped, clips[i] as Shaped];
        a.sound = { from: a.sound?.from ?? a.from, to: a.to };
        b.sound = { from: b.from, to: b.sound?.to ?? b.to };
      }
      const { starts } = timeline(clips);
      for (const [i, c] of place(clips, fps).entries()) {
        const next = clips[i + 1];
        if (!i || !c.sound || !next) continue;
        const { from, to } = c.sound;
        const edge = (t: number) => frameAt((starts[i] as number) + t - c.from, fps);
        const hole = (frames: number, past = 0) =>
          Math.max(0, frames / fps - (to - from) - past) * 1000;
        const moved = next.sound && next.sound.from !== next.from;
        // With neither, it's an ordinary clip.
        if (!moved && from === c.from) continue;
        const [now, before] = holes[moved ? "moved" : "ordinary"] as [number[], number[]];
        now.push(hole(c.heard.to - c.heard.from, c.past));
        before.push(hole(edge(to) - edge(from)));
      }
    }
    for (const [kind, [now, before]] of Object.entries(holes)) {
      expect(now.length).toBeGreaterThan(1000);
      const over = (all: number[], least: number) => all.filter((h) => h > least).length;
      expect([kind, fps, Math.max(...now) <= Math.max(...before) + 0.5]).toEqual([kind, fps, true]);
      for (const least of [5, 20])
        expect([kind, fps, over(now, least) <= over(before, least)]).toEqual([kind, fps, true]);
    }
  }
});

test("a J or L cut's sound stays within half a frame of its own picture (#1089)", () => {
  for (const fps of RATES) {
    for (let seed = 1; seed < 20; seed++) {
      for (const c of place(led(random(120, seed, 1, 5)), fps)) {
        const lead = c.sound ? (c.from - c.sound.from) * fps : 0;
        expect(Math.abs(c.heard.from + lead - c.at)).toBeLessThanOrEqual(0.5 + 1e-5);
      }
    }
  }
});

test("a layer too short to reach a frame is on one, and on its own clip's", () => {
  const cut = place(
    [
      { from: 0, to: 2 },
      { from: 5, to: 7 },
    ],
    30,
  );
  const on = (from: number, to: number) => {
    const l = onClips(cut, 30).layer({ from, to });
    return [Math.round(l.from * 30), Math.round(l.to * 30)];
  };
  expect(on(1.001, 1.012)).toEqual([30, 31]);
  // Up to a cut and from it: the last frame before it, and the first after.
  expect(on(1.99, 2)).toEqual([59, 60]);
  expect(on(2, 2.01)).toEqual([60, 61]);
  expect(on(3.99, 4)).toEqual([119, 120]);
  // One from after the end isn't brought back into the picture.
  expect(on(4.5, 4.51)).toEqual([135, 136]);
});

test("in a transition a caption is within a frame of its word, whichever clip says it (#1089)", () => {
  for (const fps of RATES) {
    for (let seed = 1; seed < 10; seed++) {
      const clips = random(120, seed, 1, 5).map((c, i) => ({
        ...c,
        ...(i % 3 === 1 && { transition: { type: "fade", duration: 0.35 } }),
      }));
      const { starts } = timeline(clips);
      const cut = place(clips, fps);
      const on = onClips(cut, fps);
      for (const [i, c] of cut.entries()) {
        if (!c.transition) continue;
        const t = Math.round(((starts[i] as number) + 0.17) * 1000) / 1000;
        const [cue] = parseSrt(
          on.captions(toSrt([{ start: t, end: t + 2, text: "so" }])) as string,
        );
        for (const k of [i - 1, i]) {
          const said =
            (cut[k] as (typeof cut)[number]).heard.from + (t - (starts[k] as number)) * fps;
          expect(Math.abs(frameAt(cue?.start as number, fps) - said)).toBeLessThanOrEqual(
            1 + 0.0015 * fps,
          );
        }
      }
    }
  }
});

test("a draft's proxy, whose times are counted from another start, has the same cuts", () => {
  for (let seed = 1; seed < 200; seed++) {
    // At twice the speed, each lasts half a millisecond more than a whole number of them.
    const clips = random(120, seed, 2, 6).map(({ from, to }) => ({
      ...{ from, to: from + (2 * Math.floor((to - from) * 500) + 1) / 1000, speed: 2 },
    }));
    const proxy = clips.map((c, i) => {
      const by = Math.max(0, c.from - 0.001 - (((i * 7919) % 30) * Math.PI) / 3000);
      return { ...c, from: c.from - by, to: c.to - by };
    });
    const at = (c: Shaped[]) => place(c, 29.97).map((p) => p.at);
    expect(at(proxy)).toEqual(at(clips));
  }
});
