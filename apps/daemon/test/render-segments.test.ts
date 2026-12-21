import { describe, expect, test } from "bun:test";
import { CLIPS_PER_PASS } from "../src/render/batch.ts";
import { frameAt, timeline } from "../src/render/camera.ts";
import { onCuts, place } from "../src/render/place.ts";
import { segments } from "../src/render/segments.ts";

describe("segments", () => {
  // Twelve 4 s clips: a segment may end once it's 10 s long, so every third clip.
  const clips = Array.from({ length: 12 }, (_, i) => ({ from: i * 4, to: i * 4 + 4 }));

  test("ends a segment at the first clip edge 10 s in", () => {
    expect(segments(place(clips, 30), [], 30)).toEqual([
      [0, 3],
      [3, 6],
      [6, 9],
      [9, 12],
    ]);
  });

  test("never where a transition joins two clips or an insert plays across", () => {
    const faded = clips.map((c, i) =>
      i === 3 ? { ...c, transition: { type: "fade", duration: 0.5 } } : c,
    );
    expect(segments(place(faded, 30), [], 30)[0]).toEqual([0, 4]);
    expect(segments(place(clips, 30), [{ from: 11, to: 13 }], 30)[0]).toEqual([0, 4]);
    // A J cut on clip 3 (its sound starts 0.5 s early) keeps that edge in one segment.
    const jcut = clips.map((c, i) =>
      i === 3 ? { ...c, sound: { from: c.from - 0.5, to: c.to } } : c,
    );
    expect(segments(place(jcut, 30), [], 30)[0]).toEqual([0, 4]);
    // An insert that ends on the edge doesn't cross it.
    expect(segments(place(clips, 30), [{ from: 10, to: 12 }], 30)[0]).toEqual([0, 3]);
    expect(segments(place(clips, 30), [{ from: 10, to: 12.0004 }], 30)[0]).toEqual([0, 3]);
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
    const cuts = place([{ from: 1, to: 11.567 }, ...clips.slice(4)], fps);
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
