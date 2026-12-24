// One clip's own sound, before the clips are joined.
import { onClock, TRACK, tempo } from "@mockingbird/audio";
import type { Ctx } from "../effects/catalog.ts";
import { effectFilters } from "../effects/filters.ts";
import { num, opened } from "./camera.ts";
import type { Shaped } from "./types.ts";

/**
 * Each sound frame at the mean of where those up to it say the sound is, begun again after a gap.
 * A Matroska file's times are rounded to the millisecond, and two pieces that each went by their
 * first frame's met up to a millisecond apart, a click in a held note (#1091).
 */
const STEADIED = (() => {
  const off = "PTS-N/SR/TB";
  const near = `gt(N,0)*lt(abs(${off}-ld(1)),0.02/TB)`;
  return `asetpts='N/SR/TB+st(1,if(${near},ld(1)+(${off}-ld(1))/st(2,ld(2)+1),${off}+0*st(2,1)))'`;
})();

/**
 * A clip's sound with some of it again beside it, backwards, after its end or before its start
 * (`first`). A place in the finished video is whole frames, up to a frame and a half longer than
 * its sound, and the silence there was a hole in the room tone (#1154). This way the tone goes on,
 * meets itself without a click, and has nothing in it from past the cut, where a word may have been
 * cut out.
 */
const mirrored = (tag: string, cut: string, first = false) =>
  `,asplit[${tag}a][${tag}b];[${tag}b]atrim=${cut},areverse,asetpts=N/SR/TB[${tag}c];` +
  `${first ? `[${tag}c][${tag}a]` : `[${tag}a][${tag}c]`}concat=n=2:v=0:a=1`;

/** A sound of `has` seconds, or a few hundredths less, at least `by` longer. */
const longer = (tag: string, has: number, by: number) =>
  mirrored(tag, `start=${num(Math.max(0, has - by - 0.05))}`);

/**
 * Clip `i`'s sound as the render hears it, from input `i`: its own stretch
 * (a J or L cut's), its speed and its sound effects. speechGain measures
 * this, so a `gain` effect (a project's `level`) isn't lifted twice.
 */
export function soundOf(clip: Shaped, i: number, ctx: Ctx): string {
  const heard = clip.sound ?? clip;
  const from = opened(clip).from;
  // A piece takes its sound's place from the frames of the half second before it, not from one.
  // At a file's start there are none, and `onClock` doesn't fill so short a gap as this would leave.
  const own =
    clip.piece && heard.from - from > 0.02
      ? `${STEADIED},atrim=start=${num(heard.from - from)},`
      : "";
  const acut =
    clip.piece || clip.sound || clip.held !== undefined
      ? `atrim=start=${num(heard.from - from)}:duration=${num(heard.to - heard.from)},`
      : "";
  // atempo drops up to 0.05 s of the end of what it slows down, so it gets more than that after it.
  const long = heard.to - heard.from;
  const slowed = (by: number) =>
    `${longer(`s${i}`, long, 0.1)},${tempo(by)},atrim=duration=${num(long / by)}`;
  const { speed: by = 1 } = clip;
  const speed = by === 1 ? "" : by < 1 ? slowed(by) : `,${tempo(by)}`;
  const fx = effectFilters(clip.effects, ctx).audio;
  return `[${i}:${TRACK}]${own}${onClock(i)},${acut}asetpts=PTS-STARTPTS${speed}${fx ? `,${fx}` : ""}`;
}

/** What makes clip `i`'s sound, `has` seconds of it, exactly `seconds` long, its place in the finished video, from `hush` seconds in. */
export const fitted = (i: number, has: number, seconds: number, hush = 0) => {
  // atrim reads a duration of 0 as no limit at all.
  if (!(seconds > 0)) throw new Error(`A clip's sound can't last ${seconds} s.`);
  const by = num(Math.abs(hush));
  const start =
    by === "0"
      ? ""
      : hush > 0
        ? mirrored(`h${i}`, `end=${by}`, true)
        : `,atrim=start=${by},asetpts=PTS-STARTPTS`;
  const short = seconds - has - hush;
  const end = short > 1e-6 ? longer(`f${i}`, has + hush, short) : "";
  // Where a clip has no sound at all, apad's silence has no times, and music over it isn't cut (#879).
  return `${start}${end},apad=whole_dur=${num(seconds)},asetpts=N/SR/TB,atrim=duration=${num(seconds)}`;
};
