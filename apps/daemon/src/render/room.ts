import { availableParallelism } from "node:os";
import { EFFECTS, type Effect } from "../effects/catalog.ts";
import { CLIPS_PER_PASS, type Fits, fewEnough, type Over } from "./batch.ts";
import type { Shaped } from "./types.ts";

/**
 * The memory one ffmpeg takes for a run of clips, and so how many go in one (#1356). A simple sum,
 * on the high side of what was measured on an M3 with 8 cores and ffmpeg 9 (docs/RENDER.md): bytes
 * for each pixel of a picture, times its width and height.
 */
const COST = {
  /** The programs, the sound and the graph, whatever the size, in bytes. */
  engine: 200e6,
  /** The encoder and the captions, for each pixel of the finished picture, and more for each core: x264 works on a frame a thread. */
  output: 90,
  outputCore: 12,
  /** Bringing HDR to SDR, for each pixel of the biggest HDR source. */
  hdr: 64,
  /** The frames each clip has open, for each pixel of its source: in 8 bits, and in more. As much again for one that comes in with a transition, which has two playing. */
  source: 28,
  deep: 32,
  /** A clip's effects, an insert or an adjustment layer, for each pixel of the finished picture. */
  worked: 48,
};

/** Effects that were measured to take nothing more, but for what they hold. A mask makes any of them take it. */
const LIGHT = new Set(["vignette", "stabilize", "blur", "reverse", "interpolate"]);

/** What's known of a source's picture: see `probe`. */
type Picture = { size: string; pix: string; transfer?: string };

const sides = (size: string) => size.split("x").map(Number) as [number, number];
export const pixels = (size: string) => sides(size)[0] * sides(size)[1];

type Look = { size: string; fps: number; memory: number };

/** What `effects` keep in memory over `seconds` of the finished video, in bytes. A masked one has the picture it's laid back over waiting too. */
function held(effects: Effect[] = [], seconds: number, { size, fps }: Look): number {
  const [width, height] = sides(size);
  const each = effects.map(
    (e) =>
      (EFFECTS[e.name]?.holds?.({ width, height, fps, length: seconds }) ?? 0) * (e.mask ? 2 : 1),
  );
  return each.reduce((a, b) => a + b, 0);
}

/** How long a clip plays, in seconds. */
const plays = (c: Shaped, fps: number) =>
  c.frames === undefined ? (c.to - c.from) / (c.speed ?? 1) : c.frames / fps;

export type Room = {
  /** The bytes one ffmpeg takes for these clips, with these layers over them. */
  needs: (clips: Shaped[], over?: Over[]) => number;
  fits: Fits;
};

/** The room a render has in `look.memory` bytes. `of` says what a file's picture is. */
export function room(
  look: Look,
  of: (path: string | undefined) => Picture | undefined,
  cores = availableParallelism(),
): Room {
  const out = pixels(look.size);
  const source = (path?: string) => {
    const p = of(path);
    return p ? pixels(p.size) * (/1[0-6]([lb]e)?$/.test(p.pix) ? COST.deep : COST.source) : 0;
  };
  const worked = (effects?: Effect[]) =>
    effects?.some((e) => EFFECTS[e.name]?.kind === "video" && (e.mask || !LIGHT.has(e.name)))
      ? out * COST.worked
      : 0;
  const needs = (clips: Shaped[], over: Over[] = []) => {
    let sum = COST.engine + out * (COST.output + COST.outputCore * cores);
    const pictures = [
      ...clips.map((c) => of(c.path)),
      ...over.map((l) => (l.path ? of(l.path) : undefined)),
    ];
    const hdr = pictures.map((p) => (p?.transfer ? pixels(p.size) : 0));
    sum += Math.max(0, ...hdr) * COST.hdr;
    for (const c of clips) {
      sum += source(c.path) * (c.transition ? 2 : 1) + worked(c.effects);
      sum += held(c.effects, plays(c, look.fps), look);
    }
    for (const l of over) {
      sum += (l.path ? source(l.path) : 0) + out * COST.worked;
      // An adjustment layer's has the picture it's laid back over waiting too.
      sum += held(l.effects, l.to - l.from, look) * (l.path ? 1 : 2);
    }
    return sum;
  };
  return { needs, fits: (clips, over) => fewEnough(clips) && needs(clips, over) <= look.memory };
}

/** How many of `clips` one ffmpeg should open if each were as heavy as the heaviest: one at least. */
export function fewest(clips: Shaped[], fits: Fits): number {
  let n = CLIPS_PER_PASS;
  while (n > 1 && !clips.every((c) => fits(Array(n).fill(c)))) n--;
  return n;
}

/**
 * Refuses a clip or a layer whose effect keeps more in memory than there's room for (#1356):
 * `reverse`, which holds all it plays, and `interpolate`. Nothing can part a clip with one, so it's
 * said before anything is drawn, with the longest that works.
 */
export function checkHeld(clips: Shaped[], inserts: Over[], adjust: Over[], r: Room, look: Look) {
  const check = (
    what: string,
    effects: Effect[] = [],
    seconds: number,
    needsFor: (seconds: number) => number,
  ) => {
    const needs = needsFor(seconds);
    const names = effects.filter((e) => EFFECTS[e.name]?.holds).map((e) => `\`${e.name}\``);
    if (!names.length || needs <= look.memory) return;
    // What a second more takes.
    const second = needsFor(seconds + 1) - needs;
    const longest = second ? seconds - (needs - look.memory) / second : 0;
    const start = `${what} has ${names.join(" and ")}, which keeps its pictures in memory.`;
    if (longest < 0.1) {
      throw new Error(
        `${start} At ${look.size} that's more than this computer has room for. Take it off, or render at a smaller size.`,
      );
    }
    const most = (Math.floor(longest * 10) / 10).toFixed(1);
    const split = what.startsWith("Clip")
      ? ` To keep all of it, split it into clips of ${most} s or less and put them in the opposite order: it still plays backwards from end to start.`
      : "";
    throw new Error(
      `${start} It lasts ${seconds.toFixed(1)} s, and at ${look.size} this computer has room for ${most} s. Make it shorter, or render at a smaller size.${split}`,
    );
  };
  for (const [i, c] of clips.entries()) {
    check(`Clip ${i + 1}`, c.effects, plays(c, look.fps), (seconds) =>
      r.needs([{ ...c, transition: undefined, frames: seconds * look.fps }]),
    );
  }
  for (const [i, l] of inserts.entries()) {
    check(`Insert ${i + 1}`, l.effects, l.to - l.from, (seconds) =>
      r.needs([], [{ ...l, from: 0, to: seconds }]),
    );
  }
  for (const [i, l] of adjust.entries()) {
    check(`Adjustment layer ${i + 1}`, l.effects, l.to - l.from, (seconds) =>
      r.needs([], [{ ...l, from: 0, to: seconds }]),
    );
  }
}
