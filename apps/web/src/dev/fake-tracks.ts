import type { Bar, Timeline } from "@mockingbird/wire";
import { still } from "./fake-picture";
import { waveOf } from "./fake-wave";

/** The fake interview with other tracks than it has, by `?fake&tracks=`: what its own can't show. */

const HOUR = 3600;
const sound = (id: string, start: number, length: number, label: string, music = false): Bar => {
  return { id, start, length, label, from: start, wave: waveOf(label, music) };
};

const FULL: Record<string, Partial<Bar>> = {
  c1: { heard: { start: 0, length: 14, from: 4 } },
  c2: { heard: { start: 14, length: 27.5, from: 32 } },
  // The frames it's seen for, as the engine says them: it's heard before the first.
  c3: { seen: [43, 50.98] },
  c4: { start: 49, length: 29, over: 2 },
};

const KINDS: Record<string, (tl: Timeline) => Partial<Timeline>> = {
  /** Footage no one has touched: one clip and nothing else. */
  plain: (tl) => {
    const clip = { ...tl.clips[1], start: 0, length: 31, heard: undefined } as Bar;
    return {
      ...{ length: 31, clips: [clip], texts: [], inserts: [], sound: [] },
      ...{ captions: false, captionsY: undefined },
    };
  },
  /** Four sounds at once, and one more after them. A clip is heard on past its picture, and one fades in over the last. */
  full: (tl) => ({
    clips: tl.clips.map((c) => ({ ...c, ...FULL[c.id] })),
    sound: [
      ...tl.sound,
      sound("s2", 10, 30, "Street"),
      sound("s3", 20, 6, "Tram bell"),
      sound("s4", 24, 9, "Crowd"),
      sound("s5", 50, 20, "Rain"),
    ],
  }),
  /** An hour cut into clips of half a minute to two, under an hour of music. */
  hour: (tl) => {
    const clips: Bar[] = [];
    for (let start = 0, n = 0; start < HOUR; n++) {
      const length = Math.min(HOUR - start, 30 + ((n * 37) % 90));
      const from = start % 400;
      clips.push({
        ...{
          id: `h${n}`,
          start,
          length,
          from,
          to: from + length,
          label: `talk ${(n % 3) + 1}.mov`,
        },
        ...{ still: still({ hue: (n * 47) % 360 }), wave: waveOf(`talk ${n % 3}`) },
      });
      start += length;
    }
    return { length: HOUR, clips, sound: tl.sound.map((s) => ({ ...s, length: HOUR })) };
  },
};

export function withTracks(tl: Timeline): Timeline {
  const kind = new URLSearchParams(globalThis.location?.search).get("tracks") ?? "";
  return { ...tl, ...KINDS[kind]?.(tl) };
}
