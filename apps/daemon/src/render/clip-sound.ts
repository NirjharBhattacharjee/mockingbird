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
  const speed = clip.speed && clip.speed !== 1 ? `,${tempo(clip.speed)}` : "";
  const fx = effectFilters(clip.effects, ctx).audio;
  return `[${i}:${TRACK}]${own}${onClock(i)},${acut}asetpts=PTS-STARTPTS${speed}${fx ? `,${fx}` : ""}`;
}

/** What makes a clip's sound exactly `seconds` long, its place in the finished video: silence after it, or its end cut. */
export const fitted = (seconds: number, hush = 0) => {
  // atrim reads a duration of 0 as no limit at all.
  if (!(seconds > 0)) throw new Error(`A clip's sound can't last ${seconds} s.`);
  const by = num(Math.abs(hush));
  // In milliseconds: ffmpeg 9.0.2 reads adelay's `0.5s` as half of one (#1036).
  const delay = `,adelay=${num(hush * 1000)}:all=1`;
  const head = by === "0" ? "" : hush > 0 ? delay : `,atrim=start=${by},asetpts=PTS-STARTPTS`;
  // Where a clip has no sound at all, apad's silence has no times, and music over it isn't cut (#879).
  return `${head},apad=whole_dur=${num(seconds)},asetpts=N/SR/TB,atrim=duration=${num(seconds)}`;
};
