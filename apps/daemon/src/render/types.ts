import type { Compiled, Move } from "@mockingbird/timeline";
import type { Effect } from "../effects/catalog.ts";
import type { SoundFrames } from "../inspect/sound-frames.ts";
import type { TrackPoint } from "../inspect/track.ts";

/**
 * A stretch of the source to keep, in seconds. `focus` is the point to keep
 * in frame (0–1 of the width and height, default the middle) and `zoom`
 * how far to punch in on it (1 to 4, default 1). `path` is its own source,
 * for a project's clips; without it, render's.
 */
export type Clip = {
  from: number;
  to: number;
  focus?: { x: number; y: number };
  zoom?: number;
  /** Shows the whole picture, on `background` (`#rrggbb`, default black), in place of a crop (#977). */
  fit?: "contain";
  background?: string;
  path?: string;
  /** A project's: played faster or slower, framed differently as it plays, and how it comes in. */
  speed?: number;
  moves?: Move[];
  transition?: { type: string; duration: number };
  /** Where its sound comes from in the source, when a J or L cut moves it off the picture's stretch. */
  sound?: { from: number; to: number };
  /** From the effects catalog (#197), on its picture and its sound. */
  effects?: Effect[];
  /** Set by render, never given: when the frame on screen at `from` starts, in a source without a grid (#846, #851). Its input opens there, and each frame is timed from it. */
  held?: number;
  /** Set by render, never given: the stretch its picture's frames are in, on a source's grid (#1152). See `stretch`. */
  shown?: { from: number; to: number };
  /** Set by render, never given: the hardware decodes its picture, so its input has two threads, not one for each core. See `inHardware`. */
  hardware?: boolean;
};

/** An area of the source: its left, top, width and height, each 0–1 of the picture. */
export type Area = { x: number; y: number; w: number; h: number };

/**
 * A clip as render hands it on: `silent` if its source has no sound, and
 * `sdr`, the filters that bring an HDR source's picture to SDR, or label an
 * SDR clip BT.709 to match in an edit with HDR (#252) or a grade in it, or make a BT.601 one that (#1080).
 */
/** `at`, `frames` and `heard`: its place in the finished video, see place (#837). `piece`: see inPieces (#567). */
export type Shaped = Clip & {
  silent?: boolean;
  /** A `contain` clip's: the size its picture is framed to, inside the video's, which `background` pads it out to. */
  inner?: string;
  /** Its source's sound channels, as probe gives them. */
  sides?: { layout: string; channels: number };
  sdr?: string;
  at?: number;
  frames?: number;
  heard?: { from: number; to: number };
  piece?: boolean;
  /** A piece's: where the frames of its file's sound are, when their times are rounded (#1148). */
  soundFrames?: SoundFrames;
  /** Of a clip's first piece, how long its picture is on before its sound starts, in seconds. */
  hush?: number;
};

/** Text drawn over a stretch of the finished video, its middle at `x` and `y` of the picture; `fontFile` is a library font's file (#396). */
export type Text = Compiled["texts"][number] & { fontFile?: string };

/** A picture or video laid over the finished video from `from` to `to` seconds; its sound isn't used. */
export type Insert = { path: string; from: number; to: number } & Look;

/** Blend modes an insert can be laid with: ffmpeg's blend names. */
export const BLENDS = [
  "normal",
  "screen",
  "multiply",
  "overlay",
  "softlight",
  "lighten",
  "darken",
  "addition",
  "difference",
];

/**
 * How an insert is laid over the cut (#198): in a `box` (0-1 of the picture;
 * a picture in the picture), with a blend mode, through catalog effects (a
 * chroma key keys it over the cut), and moving like a clip's `moves` (a Ken
 * Burns pan over a still).
 */
export type Look = {
  /** `path`, from `track`: the box's top left over time, from the insert's start. */
  box?: { x: number; y: number; w: number; h: number; path?: TrackPoint[] };
  blend?: string;
  effects?: Effect[];
  moves?: Move[];
  /** Seconds of its start a trim hid: its picture and `moves` play on from there (#645). */
  trimmed?: number;
  /** Seconds of `trimmed` its file already starts past: a page drawn from there (#649). */
  drawnFrom?: number;
};
