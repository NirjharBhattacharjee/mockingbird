import type { Fix } from "./fixes.ts";
import type { Text } from "./text.ts";
import type { Transcription } from "./transcription.ts";

/**
 * An edit kept in a file, `project.json` (#148): the clips that make the cut
 * and everything laid over it. The agent edits it with ops or by hand; the
 * engine compiles it into render's inputs. Nothing derived (transcripts,
 * probes) goes in it, so it stays a self-contained document.
 */

/** A point of a picture, 0–1 of its width and height. */
export type Point = { x: number; y: number };

/** An area of a picture: its left, top, width and height, each 0–1. */
export type Area = { x: number; y: number; w: number; h: number };

/**
 * A change of framing during a clip: by `at` seconds into the clip in the
 * finished video, the focus and zoom have moved to these, from where the
 * move before left them. `smooth` (the default) eases in and out.
 */
export type Move = { at: number; focus?: Point; zoom?: number; ease?: "linear" | "smooth" };

/** How a clip comes in over the end of the one before it: one of TRANSITIONS, for `duration` seconds. */
export type Transition = { type: string; duration: number };

/** ffmpeg's xfade transitions: the ones a clip can come in with. */
export const TRANSITIONS = [
  "fade",
  "fadeblack",
  "fadewhite",
  "fadegrays",
  "dissolve",
  "wipeleft",
  "wiperight",
  "wipeup",
  "wipedown",
  "slideleft",
  "slideright",
  "slideup",
  "slidedown",
  "smoothleft",
  "smoothright",
  "smoothup",
  "smoothdown",
  "coverleft",
  "coverright",
  "revealleft",
  "revealright",
  "circleopen",
  "circleclose",
  "radial",
  "zoomin",
  "hblur",
  "pixelize",
];

/**
 * One stretch of a source on the main track: `from`/`to` are seconds in
 * that source. Clips play in order with no gaps, unless one comes in with a
 * `transition` over the end of the one before. `speed` plays it faster or
 * slower (0.25 to 4), and `moves` change its framing as it plays. `lead`
 * moves the sound's cut away from the picture's, in seconds of the finished
 * video (after speed): positive, its sound starts that many seconds before
 * its picture (a J cut); negative, the clip before's sound carries on that
 * long over its picture (an L cut).
 */
export type Clip = {
  id: string;
  path: string;
  from: number;
  to: number;
  focus?: Point;
  zoom?: number;
  /** Shows the whole picture inside the frame, on `background`, where a clip is otherwise cropped to fill it (#977). */
  fit?: "contain";
  /** `#rrggbb` round a `contain` clip's picture; black if not set. */
  background?: string;
  speed?: number;
  moves?: Move[];
  transition?: Transition;
  lead?: number;
  /** Effects from the engine's catalog (#197), checked there: { name, ...settings }. */
  effects?: ({ name: string } & Record<string, unknown>)[];
};

/** How long a clip lasts in the finished video. */
export const lengthOf = (c: { from: number; to: number; speed?: number }) =>
  (c.to - c.from) / (c.speed ?? 1);

/** Smoothstep: eases in and out. */
const smooth = (u: number) => u * u * (3 - 2 * u);

/** Clip `c`'s focus and zoom `t` seconds into it in the finished video. */
export function framing(c: Clip, t: number): { focus: Point; zoom: number } {
  let at = 0;
  let now = { focus: c.focus ?? { x: 0.5, y: 0.5 }, zoom: c.zoom ?? 1 };
  for (const m of c.moves ?? []) {
    const next = { focus: m.focus ?? now.focus, zoom: m.zoom ?? now.zoom };
    if (t < m.at) {
      const raw = Math.min(1, Math.max(0, (t - at) / (m.at - at)));
      const u = m.ease === "linear" ? raw : smooth(raw);
      const mix = (a: number, b: number) => a + (b - a) * u;
      return {
        focus: { x: mix(now.focus.x, next.focus.x), y: mix(now.focus.y, next.focus.y) },
        zoom: mix(now.zoom, next.zoom),
      };
    }
    at = m.at;
    now = next;
  }
  return now;
}

export type Effects = ({ name: string } & Record<string, unknown>)[];
/** B-roll laid over the cut: in a box (picture in picture), blended, with effects (a chroma key), moving (Ken Burns). */
export type Insert = {
  id: string;
  path: string;
  clip?: string;
  from: number;
  to: number;
  /** Seconds of its start a trim of its clip's start hid, given back by a trim back out (#569). */
  trimmed?: number;
  /** `path`, from `track`: the box's top left over time, `at` seconds from the insert's start. */
  box?: Area & { path?: { at: number; x: number; y: number }[] };
  blend?: string;
  effects?: Effects;
  moves?: Move[];
};
/** An adjustment layer: its effects on everything under the text for its stretch (#198). */
export type Adjust = {
  id: string;
  clip?: string;
  from: number;
  to: number;
  trimmed?: number;
  effects: Effects;
};
/** Music made by a generator module (`music`'s), in place of a file (#170). */
export type Generated = {
  /** The generator: a .js module, as `music` takes. */
  generator: string;
  tempo?: number;
  key?: string;
  /** 0-1, or [seconds, level] points in time order. */
  energy?: number | [number, number][];
  seed?: number;
  /** Seconds of music; default as long as the video from where it starts (#266). */
  length?: number;
};

export type Sound = {
  id: string;
  /** A sound file; or, with `generator`, none. */
  path?: string;
  generator?: Generated;
  clip?: string;
  at: number;
  /** Seconds of its file a trim of its clip's start skipped, given back by a trim back out (#612). */
  skip?: number;
  volume?: number;
  loop?: boolean;
  duck?: boolean;
};

/**
 * Where a cue breaks (#741), for the `captions` tool and a project's captions alike: a new cue starts
 * once its words span `maxSeconds`, or after a pause of `pauseSeconds`.
 */
export const CUE_BREAKS = {
  maxSeconds: { min: 0.3, max: 10, fallback: 1.2 },
  pauseSeconds: { min: 0.05, max: 5, fallback: 0.5 },
};

/** How a ducked sound is turned down under the speech, and the range of each: ffmpeg's sidechaincompress settings. */
export type Ducking = { threshold?: number; ratio?: number; attack?: number; release?: number };
export const DUCKING = {
  threshold: [0.000976563, 1],
  ratio: [1, 20],
  attack: [0.01, 2000],
  release: [0.01, 9000],
} as const;

/** Word-by-word captions, made for the cut as it is when it's rendered. */
export type Captions = {
  /** False leaves the drawing to a page among the inserts, which gets the cues (#974). */
  draw?: boolean;
  perCue?: number;
  lit?: boolean;
  upper?: boolean;
  /** Start a new cue once its words span this long, in seconds (#741); default `CUE_BREAKS`'. */
  maxSeconds?: number;
  /** Start a new cue after a pause this long, in seconds (#741); default `CUE_BREAKS`'. */
  pauseSeconds?: number;
  y?: number;
  /** How they look: a preset's name or `{ preset?, ...fields }`, as render's captionStyle (#276). */
  style?: string | Record<string, unknown>;
};

/**
 * The video's look (#262): a style file the agent wrote for this video, the
 * mood it was made for, and whether the user approved it. Graphics in the edit
 * are drawn with it. `by` is who settled it (#321): "user" once they confirmed
 * it through their app, "agent" when the engine had no way to ask them and took
 * the agent's word. The engine sets it. A final render with graphics needs the
 * user's yes once (#964), and that yes may be to a draft, with no `file`.
 */
export type ProjectLook = {
  file?: string;
  mood?: string;
  approved?: boolean;
  skipped?: boolean;
  by?: "user" | "agent";
};

export type Project = {
  version: 1;
  /** The finished picture, `WxH`; default the first clip's source. */
  size?: string;
  fps?: number;
  split?: { top: Area; bottom: Area };
  captions?: Captions | null;
  /**
   * Even out loudness between sources (#265): render measures each source's
   * sound and brings it to `target` LUFS with a `gain` on its clips.
   */
  level?: { target: number };
  /** The finished sound's loudness in LUFS, or "off" to leave it as it's mixed (#977); render's own if not set. */
  loudness?: number | "off";
  /** How `duck` sounds are turned down, over render's defaults (#977). */
  ducking?: Ducking;
  look?: ProjectLook;
  /** The ideas already tried for this video, one line each, written by the agent (#970). */
  tried?: string[];
  /**
   * The Whisper model (a file in models/) and language its words are heard
   * with, when not the user's settings: `transcribe` with the project sets it,
   * so cut_words, captions and render hear what the transcript showed (#235).
   */
  transcription?: Transcription;
  /** Heard words corrected by hand, by source and when each is said in it (#408). */
  words?: Fix[];
  clips: Clip[];
  texts: Text[];
  inserts: Insert[];
  audio: Sound[];
  adjust?: Adjust[];
};

/** What's laid over the cut for a stretch: texts, inserts, adjustment layers. */
export const stretched = (p: Project): (Text | Insert | Adjust)[] => [
  ...p.texts,
  ...p.inserts,
  ...(p.adjust ?? []),
];

/** Everything laid over the cut. */
export const attached = (p: Project): (Text | Insert | Sound | Adjust)[] => [
  ...stretched(p),
  ...p.audio,
];
