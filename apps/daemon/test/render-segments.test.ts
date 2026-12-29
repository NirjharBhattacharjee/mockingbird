import { describe, expect, test } from "bun:test";
import { CLIPS_PER_PASS, fewEnough } from "../src/render/batch.ts";
import { frameAt, timeline } from "../src/render/camera.ts";
import { pieceRuns } from "../src/render/pieces.ts";
import { onClips, place } from "../src/render/place.ts";
import { segments } from "../src/render/segments.ts";

describe("segments", () => {
  // Twelve 8 s clips, long enough that each marks an end: a segment of its own.
  const clips = Array.from({ length: 12 }, (_, i) => ({ from: i * 8, to: i * 8 + 8 }));
  const lone = clips.map((_, i) => [i, i + 1] as [number, number]);

  test("ends a segment after a clip that marks an end, 6 s in, and at any clip 20 s in", () => {
    expect(segments(place(clips, 30), [], 30)).toEqual(lone);
    // The same 1 s over and over: every clip marks an end or none does, so it's 6 s or 20.
    const same = Array.from({ length: 60 }, () => ({ from: 3, to: 4 }));
    const every = segments(place(same, 30), [], 30).map(([a, b]) => b - a);
    expect([6, 20]).toContain(every[0] as number);
    // Of many clips, some segments end at a mark, and none runs past the first edge 20 s in.
    const many = place(
      Array.from({ length: 400 }, (_, i) => ({ from: i * 1.5, to: i * 1.5 + 1.5 })),
      30,
    );
    const lengths = segments(many, [], 30).map(([a, b]) => (b - a) * 1.5);
    expect(Math.min(...lengths.slice(0, -1))).toBeGreaterThanOrEqual(6);
    expect(Math.max(...lengths)).toBeLessThanOrEqual(21);
    expect(lengths.filter((s) => s < 19).length).toBeGreaterThan(lengths.length / 2);
  });

  test("taking a clip out or trimming it moves only the ends beside it (#890)", () => {
    const fps = 30;
    let x = 11;
    const next = () => {
      x = (x * 48271) % 2147483647;
      return x / 2147483647;
    };
    const frames = (t: number) => Math.round(t * fps) / fps;
    /** What each segment is drawn from, as its cache key has it: its clips, placed from its start. */
    const drawn = (clips: { path: string; from: number; to: number }[]) => {
      const cut = place(clips, fps);
      return segments(cut, [], fps).map(([a, b]) =>
        JSON.stringify(
          cut.slice(a, b).map((c) => ({ ...c, at: c.at - (cut[a]?.at ?? 0), heard: 0 })),
        ),
      );
    };
    for (const [least, most] of [
      [1.5, 1.5],
      [1, 2],
      [0.3, 1],
      [2, 6],
      [3, 20],
    ] as const) {
      let [out, trimmed] = [0, 0];
      const rounds = 40;
      for (let round = 0; round < rounds; round++) {
        const clips = Array.from({ length: 200 }, () => {
          const from = frames(next() * 600);
          return { path: "/a/v.mp4", from, to: from + frames(least + next() * (most - least)) };
        });
        const kept = new Set(drawn(clips));
        const again = (cs: typeof clips) => drawn(cs).filter((s) => !kept.has(s)).length;
        out += again(clips.toSpliced(round % 15, 1));
        trimmed += again(clips.map((c, i) => (i === 30 ? { ...c, to: c.to - 6 / fps } : c)));
      }
      // By length alone, up to every segment there is.
      expect(out / rounds).toBeLessThan(2.5);
      expect(trimmed / rounds).toBeLessThan(2.5);
    }
  });

  test("so does one taken out of cuts at word edges, captions and all (#1089)", () => {
    let x = 11;
    const next = () => {
      x = (x * 48271) % 2147483647;
      return x / 2147483647;
    };
    const ms = (t: number) => Math.round(t * 1000) / 1000;
    /** What each segment's key has of its cuts and the captions over it: two in each clip. */
    const drawn = (clips: { path: string; from: number; to: number }[], fps: number) => {
      const cut = place(clips, fps);
      const { starts } = timeline(clips);
      const { layer } = onClips(cut, fps);
      const said = clips.flatMap((c, i) => {
        const [from, to] = [starts[i] as number, (starts[i] as number) + c.to - c.from];
        return [
          { from: ms(from + 0.05), to: ms(from + 0.21) },
          { from: ms(from + 0.21), to: ms(to) },
        ].map(layer);
      });
      return segments(cut, [], fps).map(([a, b]) => {
        const at = cut[a]?.at ?? 0;
        return JSON.stringify([
          cut.slice(a, b).map((c) => ({ ...c, at: c.at - at, heard: 0 })),
          said.slice(2 * a, 2 * b).map((l) => [frameAt(l.from, fps) - at, frameAt(l.to, fps) - at]),
        ]);
      });
    };
    // Rounded from the video's start, 13 to 15 of 16 were drawn again, 19 to 27 of 30, 25 to 39 of 43
    // and 32 to 76 of 86, without captions and with them.
    for (const [least, most, mean, worst] of [
      [1, 2, 6, 14],
      [1.5, 4, 7, 16],
      [2, 6, 9, 18],
      [3, 12, 12, 26],
    ] as const) {
      for (const fps of [29.97, 60]) {
        const again = Array.from({ length: 10 }, () => {
          const clips = Array.from({ length: 120 }, () => {
            const from = ms(next() * 600);
            return { path: "/a/v.mp4", from, to: ms(from + least + next() * (most - least)) };
          });
          const kept = new Set(drawn(clips, fps));
          return drawn(clips.toSpliced(4, 1), fps).filter((s) => !kept.has(s)).length;
        });
        expect(again.reduce((a, b) => a + b) / again.length).toBeLessThan(mean);
        expect(Math.max(...again)).toBeLessThanOrEqual(worst);
      }
    }
  });

  test("a project in another folder is cut the same", () => {
    const at = (dir: string) =>
      Array.from({ length: 60 }, (_, i) => ({
        path: `${dir}/v.mp4`,
        from: i,
        to: i + 1 + (i % 3),
      }));
    expect(segments(place(at("/a"), 30), [], 30)).toEqual(segments(place(at("/b/c"), 30), [], 30));
  });

  test("never where a transition joins two clips or an insert plays across", () => {
    const faded = clips.map((c, i) =>
      i === 1 ? { ...c, transition: { type: "fade", duration: 0.5 } } : c,
    );
    expect(segments(place(faded, 30), [], 30)[0]).toEqual([0, 2]);
    expect(segments(place(clips, 30), [{ from: 7, to: 9 }], 30)[0]).toEqual([0, 2]);
    // A J cut on clip 1 (its sound starts 0.5 s early) keeps that edge in one segment.
    const jcut = clips.map((c, i) =>
      i === 1 ? { ...c, sound: { from: c.from - 0.5, to: c.to } } : c,
    );
    expect(segments(place(jcut, 30), [], 30)[0]).toEqual([0, 2]);
    // An insert that ends on the edge doesn't cross it.
    expect(segments(place(clips, 30), [{ from: 6, to: 8 }], 30)).toEqual(lone);
    expect(segments(place(clips, 30), [{ from: 6, to: 8.0004 }], 30)).toEqual(lone);
  });

  test("a segment holds at most CLIPS_PER_PASS clips", () => {
    const many = Array.from({ length: CLIPS_PER_PASS + 5 }, (_, i) => ({
      from: i * 0.05,
      to: i * 0.05 + 0.05,
    }));
    expect(segments(place(many, 30), [], 30)[0]).toEqual([0, CLIPS_PER_PASS]);
  });

  /** `n` clips of `seconds` each, no two the same stretch. */
  const short = (n: number, seconds: number) =>
    Array.from({ length: n }, (_, i) => ({ from: i * 0.7, to: i * 0.7 + seconds }));

  test("a run ends at the last edge it can before a layer takes it past CLIPS_PER_PASS (#901)", () => {
    // 8 clips, only 4 s of them, then 95 under a layer, then 40 more.
    const runs = segments(place(short(143, 0.5), 30), [{ from: 4, to: 51.5 }], 30);
    expect(runs[0]).toEqual([0, 8]);
    expect(runs.every(([a, b]) => b - a <= CLIPS_PER_PASS)).toBe(true);
    // One clip free, then as many under a layer as a segment holds.
    expect(segments(place(short(101, 0.2), 30), [{ from: 0.2, to: 20.2 }], 30)).toEqual([
      [0, 1],
      [1, 101],
    ]);
    // More than that under one is one run, and the clips on both sides are cut as ever.
    const long = segments(place(short(170, 0.5), 30), [{ from: 5, to: 60 }], 30);
    expect(long.filter(([a, b]) => b - a > CLIPS_PER_PASS)).toEqual([[10, 120]]);
    expect(long[0]).toEqual([0, 10]);
    expect(long.length).toBeGreaterThan(3);
  });

  test("pieces are joined again only inside a run too long with them (#901)", () => {
    const grid = { start: 0, rate: 30 };
    const under = (to: number, clips: { from: number; to: number }[]) =>
      pieceRuns(
        place(clips, 30),
        30,
        () => grid,
        (cs) => segments(cs, [{ from: 0, to }], 30),
        fewEnough,
      );
    // 90 short clips and a 3-minute one under a logo, then an hour of talking.
    const clips = [...short(90, 0.5), { from: 100, to: 280 }, { from: 300, to: 3900 }];
    const runs = under(225, clips);
    expect(runs[0]?.first).toBe(0);
    expect(runs[0]?.clips).toEqual(place(clips, 30).slice(0, 91));
    expect(runs.length).toBe(361);
    expect(runs.slice(1).every((r) => r.first === 91 && r.clips.length === 1)).toBe(true);
    // A logo that ends part way through the long clip: its pieces after that are still pieces.
    const part = under(205, clips);
    expect(part[0]?.clips.length).toBe(91);
    // Its picture from half a frame before its first, as at every cut.
    expect(part[0]?.clips.at(-1)?.from).toBeCloseTo(100 - 0.5 / 30, 6);
    // Joined, it reads sound to its own end, not to its first piece's (#1036).
    const joined = part[0]?.clips.at(-1) as { from: number; to: number; sound?: (typeof clips)[0] };
    expect(joined.to).toBeGreaterThan(120);
    expect((joined.sound ?? joined).from).toBe(100);
    expect((joined.sound ?? joined).to).toBeGreaterThanOrEqual(joined.to);
    const all = part.flatMap((r) => r.clips);
    const whole = place(clips, 30);
    expect(all.reduce((n, c) => n + c.frames, 0)).toBe(whole.reduce((n, c) => n + c.frames, 0));
    // Nothing missing or twice: each starts on the frame, picture and sound, the last one ends on.
    for (const [i, c] of all.slice(1).entries()) {
      const before = all[i] as (typeof all)[number];
      expect([c.at, c.heard.from]).toEqual([before.at + before.frames, before.heard.to]);
    }
    // Few enough to be opened together stay pieces, as before.
    expect(under(180, [{ from: 0, to: 180 }])[0]?.clips.length).toBe(18);
  });

  test("an insert is never split between two segments, on a cut or a frame off one (#837)", () => {
    const fps = 30;
    // #840's two: an insert starting on a cut at 10.567 s, and one ending on it.
    const cuts = place([{ from: 1, to: 11.567 }, ...clips.slice(2)], fps);
    const snap = onClips(cuts, fps).layer;
    /** The frames where one segment ends and the next starts. */
    const seams = (cut: typeof cuts, inserts: { from: number; to: number }[]) =>
      segments(cut, inserts, fps)
        .slice(1)
        .map(([a]) => (cut[a] as { at: number }).at);
    const across = (seam: number, i: { from: number; to: number }) =>
      frameAt(i.from, fps) < seam && frameAt(i.to, fps) > seam;
    for (const insert of [
      { from: 10.567, to: 11.567 },
      { from: 9.567, to: 10.567 },
    ]) {
      const on = snap(insert);
      expect(seams(cuts, [on]).filter((s) => across(s, on))).toEqual([]);
    }
    // Any clips and inserts, to the millisecond.
    let x = 3;
    const next = () => {
      x = (x * 48271) % 2147483647;
      return x / 2147483647;
    };
    const ms = (t: number) => Math.round(t * 1000) / 1000;
    for (let round = 0; round < 50; round++) {
      const cut = place(
        Array.from({ length: 40 }, () => {
          const from = ms(next() * 100);
          return { from, to: ms(from + 0.2 + next() * 3) };
        }),
        fps,
      );
      const { starts } = timeline(cut);
      const inserts = Array.from({ length: 6 }, () => {
        const at = ms((starts[Math.floor(next() * 40)] as number) + (next() - 0.5) * 0.1);
        return onClips(cut, fps).layer({ from: at, to: ms(at + 0.5 + next() * 2) });
      });
      for (const seam of seams(cut, inserts)) {
        expect(inserts.filter((i) => across(seam, i))).toEqual([]);
      }
    }
  });
});
