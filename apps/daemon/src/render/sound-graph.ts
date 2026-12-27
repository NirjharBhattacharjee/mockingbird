import { num } from "./camera.ts";
import { alike, fitted, soundOf } from "./clip-sound.ts";
import { mixGraph, type Sound } from "./mix.ts";
import { framesOf, type Placed, placed } from "./place.ts";
import type { Clip, Shaped } from "./types.ts";

/** Clip `i`'s sound at the length of its place in the finished video, as [a`i`]. `same`: see `alike`. */
export function clipSound(clip: Shaped & Placed, i: number, fps: number, same: string): string {
  const heard = (clip.heard.to - clip.heard.from) / fps;
  if (clip.silent) return `aevalsrc=0:c=stereo:s=48000:d=${num(heard)}${same}[a${i}]`;
  const speed = clip.speed ?? 1;
  const own = clip.sound ?? clip;
  // A sound effect has no use for the picture's size.
  const ctx = { width: 1, height: 1, fps, length: clip.frames / fps, speed };
  const has = (own.to - own.from) / speed;
  return `${soundOf(clip, i, ctx)}${fitted(i, has, heard, clip.hush)}${same}[a${i}]`;
}

/** The clips' sounds [a0], [a1], … joined one after another into [speech]: see `chain`. */
export function chainSounds(clips: (Clip & Placed)[], fps: number): string[] {
  let a = "[a0]";
  return clips.slice(1).map((c, k) => {
    const i = k + 1;
    const heard = (clips[k] as Placed).heard.to - c.heard.from;
    const next = i + 1 === clips.length ? "[speech]" : `[ja${i}]`;
    // How many frames of each overlap: none if the transition is shorter than half a frame.
    const step =
      c.transition && heard > 0
        ? `${a}[a${i}]acrossfade=d=${heard / fps}${next}`
        : `${a}[a${i}]concat=n=2:v=0:a=1${next}`;
    a = next;
    return step;
  });
}

/**
 * The sound half of `renderGraph`, for a render of the sound alone: the same [a], with no
 * input's picture decoded or drawn (#906). `sounds` are the inputs right after the clips,
 * or the first ones when the clips have no sound and aren't opened.
 */
export function soundGraph(
  given: Shaped[],
  o: { audio: boolean; fps: number; sounds?: Sound[]; whole?: boolean; gain?: number },
): string {
  const { audio, fps, sounds = [], whole, gain } = o;
  const clips = placed(given, fps);
  const same = alike(clips);
  const speech = clips.some((c, i) => i > 0 && c.transition)
    ? chainSounds(clips, fps)
    : [`${clips.map((_, i) => `[a${i}]`).join("")}concat=n=${clips.length}:v=0:a=1[speech]`];
  const first = audio ? clips.length : 0;
  return [
    ...(audio ? [...clips.map((c, i) => clipSound(c, i, fps, same)), ...speech] : []),
    ...mixGraph(sounds, { speech: audio, length: framesOf(clips) / fps, first, whole, gain }),
  ].join(";");
}
