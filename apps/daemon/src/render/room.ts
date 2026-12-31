import { availableParallelism } from "node:os";
import { FINISH_AMOUNTS } from "@mockingbird/grade";
import { EFFECTS, type Effect } from "../effects/catalog.ts";
import { CLEAR } from "../inspect/clear.ts";
import { type Fits, fewEnough, type Over } from "./batch.ts";
import { isStill } from "./insert.ts";
import type { Shaped } from "./types.ts";

/**
 * The memory one ffmpeg takes for a run of clips, and so how many go in one (#1356). A simple sum,
 * on the high side of what was measured on an M3 with 8 cores and ffmpeg 9 (docs/RENDER.md): bytes
 * for each pixel of a picture, times its width and height.
 */
const COST = {
  /** The programs, the sound and the graph, whatever the size, in bytes. */
  engine: 200e6,
  /** The encoder and the captions, for each pixel of the finished picture, and more for each core: x264 works on a frame a thread. A draft takes less, but its clips can be joined at the full size first. */
  output: 90,
  outputCore: 12,
  /** Bringing HDR to SDR, for each pixel of the biggest HDR source. */
  hdr: 64,
  /**
   * The frames each clip or insert has open, for each pixel of its source: in 8 bits, in 8 bits of
   * RGB, in more, and in more with all its colour or see-through, as a graphic in ProRes 4444 is. As
   * much again for a clip that comes in with a transition, which has two playing.
   */
  source: 28,
  rgb: 44,
  deep: 32,
  full: 90,
  /** As `source` and `deep`, for a clip the hardware decodes, whose input has two threads (#1404): see `inHardware`. */
  hardware: 22,
  hardwareDeep: 26,
  /** A photo, which is read once (#1376), for each byte it decodes to: its file and the decoder's own copy are held too. */
  still: 3.3,
  /** A clip whose framing moves, for each pixel of its source. */
  moved: 8,
  /** An insert, an adjustment layer or a clip's effects that aren't `LIGHT`, for each pixel it's drawn on, and more for each mask. */
  worked: 48,
  mask: 28,
  /** A grade, for each pixel it's drawn on, without its finishing. */
  grade: 12,
  /** Laying an insert over the picture, for each pixel of the picture. */
  laid: 2,
};

// ponytail: more cores than this are counted as this many. A computer with more has memory to spare.
const CORES = 16;

/**
 * What each finishing of a grade takes, for each pixel it's drawn on. Each is several filters, which
 * keep pictures of their own until the pass ends, so they add up clip by clip.
 */
const FINISH: Record<(typeof FINISH_AMOUNTS)[number], number> = {
  grain: 88,
  halation: 52,
  bloom: 84,
  vignette: 36,
  diffusion: 64,
  sharpen: 24,
};

/** Effects that were measured to take nothing more, but for what they hold. A mask makes any of them take it. */
const LIGHT = new Set("vignette sharpen crop freeze stabilize blur reverse interpolate".split(" "));

/** What's known of a source's picture: see `probe`. */
type Picture = { size: string; pix: string; transfer?: string };

const sides = (size: string) => size.split("x").map(Number) as [number, number];
const pixels = (size: string) => sides(size)[0] * sides(size)[1];

/** `framed` is the size the clips are framed to, where that isn't the finished picture's: a split's. */
type Look = { size: string; framed?: string; fps: number; memory: number };

/** What `effects` keep in memory over `seconds` of the finished video, in bytes, on a picture `width` by `height`. A masked one has the picture it's laid back over waiting too. */
function held(effects: Effect[] = [], seconds: number, [width, height]: number[], fps: number) {
  const ctx = { width: width as number, height: height as number, fps, length: seconds };
  const each = effects.map((e) => (EFFECTS[e.name]?.holds?.(ctx) ?? 0) * (e.mask ? 2 : 1));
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
  const [W, H] = sides(look.size);
  const framed = sides(look.framed ?? look.size);
  const source = (path?: string, hardware = false) => {
    const p = of(path);
    if (!p) return 0;
    const deep = /(1[0-6]|48|64)([lb]e)?$/.test(p.pix);
    const rgb = /rgb|gbr|bgr/.test(p.pix);
    const full = rgb || p.pix.includes("444");
    if (isStill(path as string)) {
      const bytes = (CLEAR.test(p.pix) ? 4 : full ? 3 : 1.5) * (deep ? 2 : 1);
      return pixels(p.size) * COST.still * bytes;
    }
    if (hardware && !full) return pixels(p.size) * (deep ? COST.hardwareDeep : COST.hardware);
    if (deep) return pixels(p.size) * (full ? COST.full : COST.deep);
    return pixels(p.size) * (rgb ? COST.rgb : COST.source);
  };
  /** What `effects` take for each pixel they're drawn on, besides what they hold. */
  const drawn = (effects: Effect[] = [], layer = false) => {
    let [heavy, sum] = [layer, 0];
    for (const e of effects) {
      if (e.mask) sum += COST.mask;
      if (e.name === "grade") {
        sum += COST.grade;
        for (const k of FINISH_AMOUNTS) if (e[k]) sum += FINISH[k];
      } else if (EFFECTS[e.name]?.kind === "video") heavy ||= !!e.mask || !LIGHT.has(e.name);
    }
    return sum + (heavy ? COST.worked : 0);
  };
  const needs = (clips: Shaped[], over: Over[] = []) => {
    let sum = COST.engine + W * H * (COST.output + COST.outputCore * Math.min(cores, CORES));
    const pictures = [
      ...clips.map((c) => of(c.path)),
      ...over.map((l) => (l.path ? of(l.path) : undefined)),
    ];
    const hdr = pictures.map((p) => (p?.transfer ? pixels(p.size) : 0));
    sum += Math.max(0, ...hdr) * COST.hdr;
    for (const c of clips) {
      sum += source(c.path, c.hardware) * (c.transition ? 2 : 1);
      if (c.moves?.length) sum += pixels(of(c.path)?.size ?? "0x0") * COST.moved;
      sum += framed[0] * framed[1] * drawn(c.effects);
      sum += held(c.effects, plays(c, look.fps), framed, look.fps);
    }
    for (const l of over) {
      // An insert is worked on at the size of its box.
      const [w, h] = [W * (l.box?.w ?? 1), H * (l.box?.h ?? 1)];
      sum += (l.path ? source(l.path) + W * H * COST.laid : 0) + w * h * drawn(l.effects, true);
      // An adjustment layer's has the picture it's laid back over waiting too.
      sum += held(l.effects, l.to - l.from, [w, h], look.fps) * (l.path ? 1 : 2);
    }
    return sum;
  };
  return { needs, fits: (clips, over) => fewEnough(clips) && needs(clips, over) <= look.memory };
}

/** `seconds` to a tenth, up or down. */
const tenths = (seconds: number, to: "ceil" | "floor") =>
  (Math[to](seconds * 10 - (to === "ceil" ? 1e-6 : 0)) / 10).toFixed(1);

/**
 * Refuses a clip or a layer whose effect keeps more in memory than there's room for (#1356):
 * `reverse`, which holds all it plays, and `interpolate`. Nothing can part a clip with one, so it's
 * said before anything is drawn, with the longest that works. The clips are placed: see `place`.
 */
export function checkHeld(clips: Shaped[], inserts: Over[], adjust: Over[], r: Room, look: Look) {
  const check = (
    what: string,
    effects: Effect[] = [],
    seconds: number,
    needsFor: (seconds: number) => number,
    { size = look.size, parted }: { size?: string; parted?: (longest: number) => string } = {},
  ) => {
    const needs = needsFor(seconds);
    const names = effects.filter((e) => EFFECTS[e.name]?.holds).map((e) => `\`${e.name}\``);
    if (!names.length || needs <= look.memory) return;
    // What a second more takes.
    const second = needsFor(seconds + 1) - needs;
    const longest = second ? seconds - (needs - look.memory) / second : 0;
    const start = `${what} has ${names.join(" and ")}, which keeps its pictures in memory.`;
    // A split takes its size from its source.
    const smaller = look.framed ? "" : ", or render at a smaller size";
    if (longest < 0.1) {
      throw new Error(
        `${start} At ${size} that's more than this computer has room for. Take it off${smaller}.`,
      );
    }
    throw new Error(
      `${start} It lasts ${tenths(seconds, "ceil")} s, and at ${size} this computer has room for ${tenths(longest, "floor")} s. Make it shorter${smaller}.${parted?.(longest) ?? ""}`,
    );
  };
  for (const [i, c] of clips.entries()) {
    const { speed = 1, effects = [], moves } = c;
    /** Cut in two, only a clip that's played backwards whole, its framing still, looks as it did. */
    const parted = (longest: number) =>
      longest * speed < 0.1 || moves?.length || effects.some((e) => e.mask)
        ? ""
        : ` To keep all of it, split it into clips of ${tenths(longest * speed, "floor")} s or less${speed === 1 ? "" : " of its source"} and put them in the opposite order: it still plays backwards from end to start.`;
    check(
      `Clip ${i + 1}`,
      effects,
      plays(c, look.fps),
      (seconds) => r.needs([{ ...c, transition: undefined, frames: seconds * look.fps }]),
      { size: look.framed, parted },
    );
  }
  const layer = (what: string, l: Over) => {
    const [from, to] = [l.from * look.fps, l.to * look.fps];
    const under = clips.filter(({ at = 0, frames = 0 }) => at < to && at + frames > from);
    // The clip under it is in the same pass. More than one are joined into one first: see `asOneClip`.
    const joined = under.length > 1 ? pixels(look.size) * COST.source : 0;
    check(what, l.effects, l.to - l.from, (seconds) => {
      return joined + r.needs(joined ? [] : under, [{ ...l, from: 0, to: seconds }]);
    });
  };
  for (const [i, l] of inserts.entries()) layer(`Insert ${i + 1}`, l);
  for (const [i, l] of adjust.entries()) layer(`Adjustment layer ${i + 1}`, l);
}
