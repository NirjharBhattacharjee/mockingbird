import { describe, expect, test } from "bun:test";
import { CLIPS_PER_PASS } from "../src/render/batch.ts";
import { frameAt, timeline } from "../src/render/camera.ts";
import { onCuts, place } from "../src/render/place.ts";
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
    const short = Array.from({ length: CLIPS_PER_PASS + 5 }, (_, i) => ({
      from: i * 0.05,
      to: i * 0.05 + 0.05,
    }));
    expect(segments(place(short, 30), [], 30)[0]).toEqual([0, CLIPS_PER_PASS]);
  });

  test("an insert is never split between two segments, on a cut or a frame off one (#837)", () => {
    const fps = 30;
    // #840's two: an insert starting on a cut at 10.567 s, and one ending on it.
    const cuts = place([{ from: 1, to: 11.567 }, ...clips.slice(2)], fps);
    const snap = onCuts(cuts, fps);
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
        return onCuts(cut, fps)({ from: at, to: ms(at + 0.5 + next() * 2) });
      });
      for (const seam of seams(cut, inserts)) {
        expect(inserts.filter((i) => across(seam, i))).toEqual([]);
      }
    }
  });
});
