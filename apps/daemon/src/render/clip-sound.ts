// One clip's own sound, before the clips are joined.
import { early, onClock, TRACK, tempo } from "@mockingbird/audio";
import type { Ctx } from "../effects/catalog.ts";
import { effectFilters } from "../effects/filters.ts";
import type { SoundFrames } from "../inspect/sound-frames.ts";
import { num, opened } from "./camera.ts";
import type { Shaped } from "./types.ts";

/**
 * Each sound frame at its own place, from an input opened at `from`. ffmpeg takes the first one's
 * time from the file and counts samples from there, begun again after a gap, and a Matroska file's
 * times are rounded to the millisecond: two pieces met up to a millisecond apart, a click in a held
 * note (#1091). Where the file's sound `frames` are known, that first one is put on the place it
 * was rounded from (#1148). Otherwise each is at the mean of where those up to it say the sound is.
 */
function steadied(from: number, frames?: SoundFrames): string {
  const off = "PTS-N/SR/TB";
  const near = `gt(N,0)*lt(abs(${off}-ld(1)),0.02/TB)`;
  if (!frames) {
    const mean = `ld(1)+(${off}-ld(1))/st(2,ld(2)+1)`;
    return `asetpts='N/SR/TB+st(1,if(${near},${mean},${off}+0*st(2,1)))'`;
  }
  const { start, every } = frames;
  // When the frame starts: the seek leaves only the end of the first one.
  const at = `st(3,${from.toFixed(9)}+PTS*TB-${every.toFixed(9)}+NB_SAMPLES/SR)`;
  const by = `st(4,${start.toFixed(9)}+${every.toFixed(9)}*round((${at}-(${start.toFixed(9)}))/${every.toFixed(9)})-ld(3))`;
  // One further from any place than rounding puts it, 1 ms for Opus, isn't on one: the sound was cut before it.
  return `asetpts='N/SR/TB+st(1,if(${near},ld(1),${off}+if(lt(abs(${by}),0.0015),ld(4),0)/TB))'`;
}

/**
 * A clip's sound with some of it again beside it, backwards, after its end or before its start
 * (`first`). A place in the finished video is whole frames, up to a frame and a half longer than
 * its sound, and the silence there was a hole in the room tone (#1154). This way the tone goes on,
 * meets itself without a click, and has nothing in it from past the cut, where a word may have been
 * cut out. `fade` makes it 9 dB quieter 2 ms from where it meets the clip: room tone goes on, and a
 * consonant right at the cut isn't as loud again. A tone cut out right after each clip is at least
 * 36 dB under the speech, where it was 21, and nearly as much is there with no tone at all.
 */
const mirrored = (tag: string, cut: string, fade = "", first = false) =>
  `,asplit[${tag}a][${tag}b];[${tag}b]atrim=${cut},areverse,asetpts=N/SR/TB${fade}[${tag}c];` +
  `${first ? `[${tag}c][${tag}a]` : `[${tag}a][${tag}c]`}concat=n=2:v=0:a=1`;
const QUIETER = "d=0.002:curve=exp:silence=0.35";

/** `by` seconds more in front of a sound: its own start, that quiet and backwards. */
const sooner = (tag: string, by: number) =>
  mirrored(
    tag,
    `end=${num(by)}`,
    `,afade=t=in:st=${num(Math.max(0, by - 0.002))}:${QUIETER}`,
    true,
  );

/**
 * A sound that should last `has` seconds, `by` longer. One whose file's sound stops before that is
 * silent up to there first, or its end would come again inside the clip. The times are counted
 * anew: `areverse` leaves ones that don't match the samples.
 */
const longer = (tag: string, has: number, by: number, fade = "") =>
  `,apad=whole_dur=${num(has)},asetpts=N/SR/TB` +
  mirrored(tag, `start=${num(Math.max(0, has - by))}`, fade);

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
      ? `${steadied(from, clip.soundFrames)},atrim=start=${num(heard.from - from)},`
      : "";
  const acut =
    clip.piece || clip.sound || clip.held !== undefined || from < heard.from
      ? `atrim=start=${num(heard.from - from)}:duration=${num(heard.to - heard.from)},`
      : "";
  // atempo drops up to 0.05 s of the end of what it's given, so it gets more than that after it,
  // and plays a slowed sound early, so it gets some in front (#1251).
  const long = heard.to - heard.from;
  const { speed: by = 1 } = clip;
  const front = early(by);
  const speed =
    by === 1
      ? ""
      : `${longer(`s${i}`, long, 0.1 * Math.max(1, by))}${front ? sooner(`e${i}`, front) : ""},${tempo(by)},atrim=duration=${num(long / by)}`;
  const fx = effectFilters(clip.effects, ctx).audio;
  return `[${i}:${TRACK}]${own}${onClock(i)},${acut}asetpts=PTS-STARTPTS${speed}${fx ? `,${fx}` : ""}`;
}

/**
 * What brings each of `clips`' sounds to the widest channel layout among them before they're
 * joined. ffmpeg takes the first's, so a mono clip first made the stereo ones mono too (#948).
 */
export function alike(clips: Pick<Shaped, "silent" | "sides">[]): string {
  // The silence a clip with no sound gets is stereo.
  const all = clips.flatMap((c) =>
    c.silent ? { layout: "stereo", channels: 2 } : (c.sides ?? []),
  );
  if (new Set(all.map((s) => s.channels)).size < 2) return "";
  const { layout } = all.reduce((a, b) => (b.channels > a.channels ? b : a));
  // A recorder's file can leave its layout out, or say only "4 channels".
  return `,aformat=channel_layouts=${/^[\w.()]+$/.test(layout) && layout !== "unknown" ? layout : "stereo"}`;
}

/** What makes clip `i`'s sound, `has` seconds of it, exactly `seconds` long, its place in the finished video, from `hush` seconds in. */
export const fitted = (i: number, has: number, seconds: number, hush = 0) => {
  // atrim reads a duration of 0 as no limit at all.
  if (!(seconds > 0)) throw new Error(`A clip's sound can't last ${seconds} s.`);
  const by = num(Math.abs(hush));
  const start =
    by === "0" ? "" : hush > 0 ? sooner(`h${i}`, hush) : `,atrim=start=${by},asetpts=PTS-STARTPTS`;
  const short = seconds - has - hush;
  const end =
    short > 1e-6 ? longer(`f${i}`, has + hush, short, `,afade=t=out:st=0:${QUIETER}`) : "";
  // Where a clip has no sound at all, apad's silence has no times, and music over it isn't cut (#879).
  return `${start}${end},apad=whole_dur=${num(seconds)},asetpts=N/SR/TB,atrim=duration=${num(seconds)}`;
};
