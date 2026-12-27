import { resolve } from "node:path";
import type { Fix } from "./fixes.ts";
import { ms } from "./ops.ts";
import { starts } from "./outline.ts";
import { clean } from "./read.ts";
import type { Text } from "./text.ts";
import type {
  Area,
  Captions,
  Clip,
  Effects,
  Generated,
  Insert,
  Move,
  Point,
  Project,
  Transition,
} from "./types.ts";

/** What render takes: everything timed in the finished video, every path absolute. */
export type Compiled = {
  clips: {
    path: string;
    from: number;
    to: number;
    focus?: Point;
    zoom?: number;
    fit?: "contain";
    background?: string;
    speed?: number;
    moves?: Move[];
    transition?: Transition;
    /** The stretch of the source its sound comes from, where a J or L cut moves it off the picture's. */
    sound?: { from: number; to: number };
    effects?: Clip["effects"];
  }[];
  texts: Omit<Text, "id" | "clip">[];
  inserts: ({ path: string; from: number; to: number } & Omit<
    Insert,
    "id" | "path" | "clip" | "from" | "to"
  >)[];
  /** Adjustment layers, timed in the finished video. */
  adjust: { from: number; to: number; effects: Effects }[];
  /** A generated sound has `generator` (its module's path resolved) instead of `path`. */
  sounds: {
    path?: string;
    generator?: Generated;
    at: number;
    skip?: number;
    volume: number;
    loop: boolean;
    duck: boolean;
  }[];
  /** The finished video's length, in seconds. */
  length: number;
  size?: string;
  fps?: number;
  split?: { top: Area; bottom: Area };
  captions?: Captions;
  /** The project's fixed words, by absolute path. */
  words?: Fix[];
};

/** `p` as render's inputs, its relative paths taken from `dir`, the project file's folder. */
export function compile(p: Project, dir: string): Compiled {
  const { at, length } = starts(p);
  const base = (clip?: string) => (clip === undefined ? 0 : (at.get(clip) ?? 0));
  const path = (f: string) => resolve(dir, f);
  // An effect's file (a LUT) is relative to the project like everything else.
  const files = (effects?: Effects) =>
    effects?.map((e) => (typeof e.file === "string" ? { ...e, file: path(e.file) } : e));
  return clean({
    clips: p.clips.map(({ id, path: f, lead, ...rest }, i) => {
      // A lead in finished seconds is that much source at the clip's speed.
      const speed = rest.speed ?? 1;
      const next = p.clips[i + 1]?.lead ?? 0;
      const sound =
        lead || next
          ? { from: ms(rest.from - (lead ?? 0) * speed), to: ms(rest.to - next * speed) }
          : undefined;
      return clean({ path: path(f), ...rest, effects: files(rest.effects), sound });
    }),
    texts: p.texts.map(({ id: _, text, clip, from, to, ...rest }) =>
      clean({ text, from: base(clip) + from, to: base(clip) + to, ...rest }),
    ),
    inserts: p.inserts.map(({ id: _, path: f, clip, from, to, effects, ...look }) =>
      clean({
        path: path(f),
        from: base(clip) + from,
        to: base(clip) + to,
        ...look,
        effects: files(effects),
      }),
    ),
    adjust: (p.adjust ?? []).map(({ clip, from, to, effects }) => ({
      from: base(clip) + from,
      to: base(clip) + to,
      effects: files(effects) as Effects,
    })),
    sounds: p.audio.map(
      ({ path: f, generator: g, clip, at: when, skip, volume = 1, loop = false, duck = false }) =>
        clean({
          path: f === undefined ? undefined : path(f),
          generator: g && { ...g, generator: path(g.generator) },
          at: base(clip) + when,
          skip,
          volume,
          loop,
          duck,
        }),
    ),
    length,
    size: p.size,
    fps: p.fps,
    split: p.split,
    captions: p.captions ?? undefined,
    words: p.words?.map((f) => ({ ...f, path: path(f.path) })),
  });
}
