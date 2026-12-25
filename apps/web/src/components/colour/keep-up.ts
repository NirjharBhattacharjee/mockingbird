import type { Bar, SourceTags } from "@mockingbird/wire";
import { clipAt, shownFrom } from "@/lib/clip-at";

/** A clip's still address (`Bar.still`) as the address of its whole file; none for a still not the engine's. */
const sourceOf = (still: string) => {
  const url = new URL(still, location.origin);
  if (url.origin !== location.origin || !url.pathname.endsWith("/still")) return;
  url.pathname = url.pathname.replace(/\/still$/, "/source");
  url.searchParams.delete("t");
  return url.pathname + url.search;
};

/**
 * The file the clip at the timeline's moment `time` plays from, and where in it that moment is
 * (`at`), counted from `first`, where the clip opens. In a video of `fps`, once the file's `frames`
 * are known, it's inside the frame the render shows then (#1219), as render/graph.ts picks it: on a
 * grid the clip opens on the first frame from its start on, and each of the video's frames has the
 * one nearest to it; off one, each has the frame on screen at its own time.
 */
export function fileAt(
  clips: readonly Bar[],
  time: number,
  fps?: number,
  frames?: SourceTags["frames"],
) {
  const clip = clipAt(clips, time);
  const speed = clip?.speed ?? 1;
  const source = clip?.still ? sourceOf(clip.still) : undefined;
  const from = clip?.from ?? 0;
  const into = clip ? time - shownFrom(clip) : 0;
  const read = (first: number, at: number) => ({ clip, at: Math.max(0, at), first, speed, source });
  if (!clip || !fps || !frames) return read(from, clip ? from + into * speed : 0);
  const { zero, grid } = frames;
  const frame = Math.floor((into + 1e-4) * fps);
  // A frame that starts at the clip's end, to a millisecond, is the next shot's.
  const to = (clip.to ?? Number.POSITIVE_INFINITY) - 1e-3;
  if (!grid) return read(zero + from, zero + Math.min(from + (frame / fps) * speed + 1e-4, to));
  const { rate, start } = grid;
  const first = start + Math.max(0, Math.ceil((from - start) * rate - 1e-4)) / rate;
  // The last of the file's frames that's nearest to this one or before it, aimed at its middle.
  const nth = Math.ceil(((frame + 0.5) / fps) * speed * rate - 1e-4) - 1;
  const ends = Math.ceil((to - first) * rate - 1e-6) - 1;
  // ponytail: ffmpeg sometimes holds the frame before a clip's last one, 3 clips in 100 at mixed rates; this doesn't.
  const shown = Math.max(0, Math.min(nth, ends));
  return read(zero + first, zero + first + (shown + 0.5) / rate);
}

/** The moment `clip` stops being the one at the playhead: its end, or earlier where the next overlaps it. */
export function endOf(clips: readonly Bar[], clip: Bar) {
  const next = clips[clips.indexOf(clip) + 1];
  // Up to a frame past its own end, where the next one's cut is that much later (#1145).
  return next ? shownFrom(next) : clip.start + clip.length;
}

/** How far from the player's moment, in seconds, a frame may be and still be called live. */
export const NEAR = 0.3;

/**
 * What the live view's video does next to keep with the player at `time`, unless it's mid-seek.
 * A seek takes a moment, seconds where keyframes are far apart (#916), and the player doesn't
 * wait. So it seeks ahead, by what the last seek took (`took`) and a little more, and holds
 * there until the player arrives: `aim` is that moment of the timeline, passed back next time.
 * `now` is the video's own time, and `file` gives a timeline moment's, none if it's in another file.
 * `rate` is the player's speed menu: how many of the timeline's seconds pass in one (#1132).
 * `end` is the moment the clip under the player ends.
 */
export function keepUp(o: {
  time: number;
  now: number;
  speed: number;
  took: number;
  aim?: number;
  rate?: number;
  end?: number;
  file: (time: number) => number | undefined;
}): { play: boolean; aim?: number; seek?: number } {
  const { time, now, aim } = o;
  const lead = (o.took * 1.25 + 0.1) * (o.rate ?? 1);
  // Further off than a new seek would take, it isn't worth the wait: the player went back.
  if (aim !== undefined && aim > time && aim - time <= lead) return { play: false, aim };
  const ahead = (now - (o.file(time) ?? 0)) / o.speed;
  if (Math.abs(ahead) <= 0.25) return { play: true };
  if (ahead > 0 && ahead <= lead) return { play: false, aim: time + ahead };
  let to = time + lead;
  // The next clip is another file's: no further than this one's end. Without a seek the
  // time one takes would never be measured again, and a single slow one would hide it for good.
  if (o.file(to) === undefined) to = Math.min(to, (o.end ?? to) - 1e-3);
  const seek = o.file(to);
  // The next file loads when the player gets there.
  return seek === undefined ? { play: false } : { play: false, aim: to, seek };
}
