import type { Cue } from "@mockingbird/captions";
import { CAPTIONS_Y } from "../captions/style.ts";
import type { Effect } from "../effects/catalog.ts";
import { effectFilters, masked, overLog, pictureSteps } from "../effects/filters.ts";
import type { Mask } from "../effects/masks.ts";
import { even, ON_TIME, quoted, SQUARE } from "../inspect/probe.ts";
import { along } from "../inspect/track.ts";
import { fill, frame, moving, num, onFrames, opened, padded } from "./camera.ts";
import { alike } from "./clip-sound.ts";
import type { Read } from "./insert.ts";
import { mixGraph, type Sound } from "./mix.ts";
import { framesOf, type Placed, placed } from "./place.ts";
import { chainSounds, clipSound } from "./sound-graph.ts";
import type { Area, Clip, Look, Shaped } from "./types.ts";

/** What an insert's file says of how to read it. */
type Picture = Pick<Read, "sdr" | "still" | "clear" | "rgb">;

/** The captions file's name in render's temp folder. */
export const CAPTIONS = "captions.srt";

/**
 * The ffmpeg filter graph that joins `clips` in order, each its own input
 * (0, 1, …, from seekClips), cropped to `size`'s shape around its focus,
 * punched in by its zoom or moved by its moves, scaled to `size` and set to
 * `fps`, so clips from any sources join; or with `split`'s two areas stacked
 * into 1080x1920. Then,
 * over the picture: `inserts` (images or videos, the inputs after the
 * overlays), and `overlays` (text drawn as images, the inputs after the
 * clips), each for its stretch of the finished video in seconds, its middle
 * at `y` of the height, or its top `top` pixels down (a caption track). `burn` draws the captions in CAPTIONS over all of it,
 * at `captionsY`. `sounds` (the inputs after the inserts) are mixed under the
 * speech, the sound cut to the picture's length unless `whole`, and left
 * for `level` to bring to LUFS. `size` is the finished picture's, `WxH` (a
 * split's clips are brought to it before their areas are taken). A `silent`
 * clip's sound is silence; an `sdr` clip's picture goes through those filters first. Ends in [v], and [a] if there's sound.
 */
export function renderGraph(
  given: Shaped[],
  {
    audio,
    size = "1920x1080",
    fps,
    split,
    burn = false,
    captionsY = CAPTIONS_Y,
    overlays = [],
    inserts = [],
    sounds = [],
    whole = false,
    gain = 0,
    adjust = [],
  }: {
    audio: boolean;
    size?: string;
    fps: number;
    split?: { top: Area; bottom: Area };
    burn?: boolean;
    captionsY?: number;
    overlays?: (Omit<Cue, "text"> & { y?: number; held?: boolean; top?: number })[];
    inserts?: (Omit<Cue, "text"> & Look & Picture)[];
    /** Adjustment layers: effects on everything under the text for a stretch (#198). */
    adjust?: (Omit<Cue, "text"> & { effects: Effect[] })[];
    sounds?: Sound[];
    whole?: boolean;
    /** The speech's gain in dB before sounds are mixed under it: see mixGraph. */
    gain?: number;
  },
): string {
  const clips = placed(given, fps);
  const out = split ? "1080x1920" : size;
  // Transitions overlap clips with xfade, which needs every input on one timebase.
  const chained = clips.some((c, i) => i > 0 && c.transition);
  // A J or L cut makes a clip's sound longer or shorter than its picture, so they're joined apart.
  const apart = clips.some((c) => c.sound);
  // A split takes its areas from the whole picture, so its clips aren't framed
  // one by one, only brought to one size if they're from different sources.
  const same = alike(clips);
  const parts = clips.map((clip, i) => {
    const speed = clip.speed && clip.speed !== 1 ? `,setpts=PTS/${clip.speed}` : "";
    // Slow motion made of new frames, not repeats (#200): motion-compensated, after the
    // framing so it works on the finished size, before fps would repeat frames.
    const rate = clip.effects?.some((e) => e.name === "interpolate")
      ? `minterpolate=fps=${fps}:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1,fps=${fps}`
      : `fps=${fps}`;
    // Exactly its frames, its last one held if its source has too few (#837).
    const kept = `tpad=stop_mode=clone:stop=${clip.frames},trim=end_frame=${clip.frames}`;
    // A `contain` clip is framed, and has its effects, at its picture's own size; the pad comes last,
    // so no grade or vignette touches the colour round it (#977).
    const shape = clip.inner ?? size;
    const look =
      split || !clip.moves?.length
        ? `${frame(split ? { from: 0, to: 0 } : clip, shape)},${rate},${kept}`
        : `,${rate},${kept},${moving(clip, shape, fps)}`;
    const pad = padded(clip, size);
    const tb = chained ? `,settb=1/${fps}` : "";
    // The input opens the picture's and the sound's stretches together; each takes its own.
    // A frame that starts at `to`, or less than half a frame of the video before it (#1152), is the
    // next shot's, and ffmpeg's own -t lets it in. The first is kept whenever it starts: a screen recording has none while nothing on it moves.
    const from = opened(clip).from;
    const start = Math.max(0, (clip.shown?.from ?? clip.from) - from);
    const half = (0.5 * (clip.speed ?? 1)) / fps;
    const late = (clip.shown?.to ?? clip.to - (clip.held === undefined ? 1e-3 : half)) - from;
    const select = `select='eq(n,0)+lt(t,${num(late)})',`;
    // Off a grid, its first frame is the one on screen at `from` (a J cut's sound opens the input
    // sooner), then each is shown from its own time, to the microsecond, until the next (#846,
    // #851). Held for the clip's length: one that starts after the source's last frame has only that one.
    const first = clip.held === undefined ? 0 : Math.max(0, clip.held - 1e-3 - from);
    const cut =
      clip.held === undefined
        ? `${num(start) !== "0" ? `trim=start=${num(start)},` : ""}${select}setpts=PTS-STARTPTS${speed},`
        : `${num(first) !== "0" ? `trim=start=${num(first)},` : ""}${select}tpad=stop_mode=clone:stop_duration=${num(late)},settb=AVTB,setpts=PTS-STARTPTS-(${num(clip.from - clip.held + ON_TIME)})/TB${speed},fps=${fps}:start_time=0:round=up,`;
    const [width, height] = shape.split("x").map(Number) as [number, number];
    const ctx = { width, height, fps, length: clip.frames / fps, speed: clip.speed ?? 1 };
    const fx = effectFilters(clip.effects, { ...ctx, tag: `c${i}` });
    // A subject mask's video goes through the clip's own speed and framing, so
    // it stays on the person through a crop, a punch-in or a move (#260).
    const effects = (clip.effects ?? []).map((e) => {
      const m = e.mask as Mask | undefined;
      if (m?.shape !== "subject" || !m.file) return e;
      // Back to the source's shape first (MODNet's sides are multiples of 32, a
      // slightly different one), 540 high: the framing scales it from there.
      const [sw = 16, sh = 9] = (m.size ?? "").split("x").map(Number);
      const back = m.size ? `,scale=${even((540 * sw) / sh)}:540` : "";
      const source = `movie=filename=${quoted(m.file)}${back},setpts=PTS-STARTPTS${speed},setsar=1${look},tpad=stop_mode=clone:stop_duration=1,trim=duration=${ctx.length}`;
      return { ...e, mask: { ...m, source } };
    });
    const head = `[${i}:v]${clip.sdr ? `${clip.sdr},` : ""}${cut}${SQUARE}${look}`;
    // A masked effect needs labels of its own (#198); the rest stay one chain.
    const v = masked(clip.effects)
      ? [
          `${head}[b${i}]`,
          ...pictureSteps(effects, `[b${i}]`, `[e${i}]`, ctx, `c${i}`),
          `[e${i}]${`${pad}${tb}`.slice(1) || "null"}[v${i}]`,
        ].join(";")
      : `${head}${fx.video ? `,${fx.video}` : ""}${pad}${tb}[v${i}]`;
    return audio ? `${v};${clipSound(clip, i, fps, same)}` : v;
  });
  const inputs = clips.map((_, i) => (audio ? `[v${i}][a${i}]` : `[v${i}]`)).join("");
  const joined = chained
    ? chain(clips, audio, fps)
    : apart
      ? [
          `${clips.map((_, i) => `[v${i}]`).join("")}concat=n=${clips.length}:v=1:a=0[joined]`,
          ...(audio
            ? [`${clips.map((_, i) => `[a${i}]`).join("")}concat=n=${clips.length}:v=0:a=1[speech]`]
            : []),
        ].join(";")
      : `${inputs}concat=n=${clips.length}:v=1:a=${audio ? 1 : 0}[joined]${audio ? "[speech]" : ""}`;
  const stacked = split && [
    "[joined]split[upper][lower]",
    `[upper]${fill(split.top, "1080x960")}[top]`,
    `[lower]${fill(split.bottom, "1080x960")}[bottom]`,
    "[top][bottom]vstack,setsar=1[stacked]",
  ];
  const base = stacked ? "[stacked]" : "[joined]";
  // Inserts go under the text, so captions stay readable over b-roll, and
  // adjustment layers between them, so they change the inserts too (#198).
  const [W, H] = out.split("x").map(Number) as [number, number];
  type Layer = {
    start: number;
    end: number;
    y?: number;
    held?: boolean;
    top?: number;
    input: number;
    kind: string;
  } & Look &
    Picture;
  const layers: Layer[] = [
    ...inserts.map((cue, i) => ({
      ...cue,
      y: 0,
      input: clips.length + overlays.length + i,
      kind: "insert",
    })),
    ...adjust.map((a) => ({ ...a, input: -1, kind: "adjust" })),
    ...overlays.map((cue, i) => ({ ...cue, input: clips.length + i, kind: "text" })),
  ];
  const label = (i: number) => (i < layers.length ? `[c${i}]` : burn ? "[laid]" : "[v]");
  const laid = layers.flatMap((layer, i) => {
    const { y = CAPTIONS_Y, input, kind } = layer;
    const { start, end } = onFrames(layer, fps);
    const when = `enable='gte(t,${start})*lt(t,${end})'`;
    if (kind === "text") {
      const at = `main_h*${y}-overlay_h/2`;
      // A text stops at the top and bottom, as its picture does at the sides (#396).
      const down = layer.held ? `'max(0,min(main_h-overlay_h,${at}))'` : at;
      // A caption track can outlast the picture, which it mustn't make longer.
      const row = layer.top === undefined ? down : `${layer.top}:eof_action=pass`;
      return `${label(i)}[${input}:v]overlay=x=(main_w-overlay_w)/2:y=${row}:${when}${label(i + 1)}`;
    }
    const ctx = { width: W, height: H, fps, length: end - start };
    if (kind === "adjust") {
      // Its stretch of everything under it, through its effects, laid back over it, on the video's
      // own frames: xfade's have no length, and tpad would lay its blank over the last one. Blank
      // frames before it stop overlay queueing (#290); one after it, or overlay drops its last.
      const skip = Math.max(0, Math.ceil(start * fps));
      return [
        `${label(i)}split[ak${i}][ae${i}]`,
        `[ae${i}]trim=start=${num(Math.max(0, start))}:end=${num(end + 1 / fps)},setpts=PTS-${skip / fps}/TB,fps=${fps}${overLog(layers, i)}[ar${i}]`,
        ...pictureSteps(layer.effects ?? [], `[ar${i}]`, `[ag${i}]`, ctx, `a${i}`),
        `[ag${i}]tpad=start=${skip}:stop=1,settb=AVTB,setpts=PTS-${0.5 / fps}/TB[ad${i}]`,
        `[ak${i}][ad${i}]overlay=eof_action=pass:${when}${label(i + 1)}`,
      ];
    }
    const { box, blend, effects = [], moves, trimmed = 0, drawnFrom = 0 } = layer;
    // HDR b-roll is brought to SDR like the clips under it (#252).
    const sdr = layer.sdr ? `${layer.sdr},` : "";
    // A trim hid its start: it plays on from there (#645). A box's `path` was moved by the trim.
    // Times are rounded to the ms, so a frame less than 1 ms before it isn't hidden (#835).
    const skip = Math.round((trimmed - drawnFrom - 1e-3) * 1e6) / 1e6;
    // At the video's own rate, a frame to spare: `when` ends it. A still comes in at 25 a second.
    const cut = `trim=${skip > 0 ? `start=${skip}:` : ""}duration=${num(end - start + 1 / fps)},setpts=PTS-STARTPTS,fps=${fps}`;
    // A still is read and brought to size once, then repeated: read again for each frame, a photo of
    // 12 megapixels took eight times the memory (#1376).
    const sized = (to: string) => {
      const filled = `${SQUARE},${fill({ x: 0, y: 0, w: 1, h: 1 }, to)}`;
      return `[${input}:v]${sdr}${layer.still ? `${filled},loop=-1:1,${cut}` : `${cut},${filled}`}`;
    };
    // Its first frame lands at `start`, and once it runs out the picture underneath shows again.
    // One blank frame after it, or overlay drops its last. AVTB holds the half frame in `start`.
    const placed = `tpad=stop=1,settb=AVTB,setpts=PTS+${start}/TB`;
    if (!box && !blend && !effects.length && !moves?.length) {
      return [
        `${sized(out)},setsar=1,${placed}[i${i}]`,
        `${label(i)}[i${i}]overlay=eof_action=pass:${when}${label(i + 1)}`,
      ];
    }
    // A box is a picture in the picture: the insert filled to the box, laid at its corner.
    const shape = box ? `${evenSize(box.w * W)}x${evenSize(box.h * H)}` : out;
    const [bw, bh] = shape.split("x").map(Number) as [number, number];
    const moved = moves?.length
      ? `,${moving({ from: 0, to: end - start, moves }, shape, fps, trimmed)}`
      : "";
    const blended = blend && blend !== "normal";
    const steps = [
      `${sized(shape)}${moved},setsar=1[ib${i}]`,
      ...pictureSteps(
        effects,
        `[ib${i}]`,
        `[ie${i}]`,
        { ...ctx, width: bw, height: bh, clear: !!layer.clear, rgb: layer.rgb },
        `i${i}`,
      ),
      `[ie${i}]${placed}[i${i}]`,
    ];
    if (blended) {
      // Blended in RGB, since a mode like screen on YUV's colour planes shifts the hue. Then laid
      // over the untouched picture, or an insert with no colour tag takes the tag off the video.
      // One that's see-through is laid as see-through as it is, or its clear parts blend as black
      // (#907). A solid one is spared the work of that (#1230): at no opacity, `blend` gives its
      // second picture, tagged as its first.
      const solid =
        !layer.clear && !effects.some((e) => e.mask || e.name === "chromakey" || e.name === "crop");
      if (solid) {
        return [
          ...steps,
          `${label(i)}split[ik${i}][iu${i}]`,
          // Said to be yuv420p, or ffmpeg runs the second `blend` in RGB. Only this branch: the
          // blend itself keeps the picture's full colour.
          `[ik${i}]format=yuv420p[iy${i}]`,
          `[iu${i}]format=gbrp[ig${i}]`,
          `[i${i}]format=gbrp[ic${i}]`,
          `[ig${i}][ic${i}]blend=all_mode=${blend}:eof_action=pass:${when},format=yuv420p[ir${i}]`,
          `[iy${i}][ir${i}]blend=all_mode=normal:all_opacity=0:eof_action=pass:${when}${label(i + 1)}`,
        ];
      }
      return [
        ...steps,
        `${label(i)}split[ik${i}][iu${i}]`,
        `[iu${i}]format=gbrp[ig${i}]`,
        `[i${i}]format=gbrap,split[ih${i}][ia${i}]`,
        `[ih${i}]format=gbrp[ic${i}]`,
        `[ia${i}]alphaextract[im${i}]`,
        `[ig${i}][ic${i}]blend=all_mode=${blend}:eof_action=pass:${when}[ir${i}]`,
        `[ir${i}][im${i}]alphamerge,format=gbrap[il${i}]`,
        `[ik${i}][il${i}]overlay=eof_action=pass:${when}${label(i + 1)}`,
      ];
    }
    const since = `(t-${num(start + 0.5 / fps)})`;
    const at = box?.path?.length
      ? `x='${along(box.path, "x", since, W)}':y='${along(box.path, "y", since, H)}':`
      : box
        ? `x=${Math.round(box.x * W)}:y=${Math.round(box.y * H)}:`
        : "";
    return [...steps, `${label(i)}[i${i}]overlay=${at}eof_action=pass:${when}${label(i + 1)}`];
  });
  // libass's captions go on last, over the inserts like the images. An .srt is
  // laid out 288 lines high: its bottom margin puts the line's middle near captionsY.
  // ffmpeg runs in the folder that holds it, so no path needs escaping in the graph.
  const margin = Math.max(0, Math.round((1 - captionsY) * 288 - 10));
  const burnt = burn
    ? [`[laid]subtitles=filename=${CAPTIONS}:force_style='Alignment=2,MarginV=${margin}'[v]`]
    : [];
  const length = framesOf(clips) / fps;
  return [
    ...parts,
    joined,
    ...(stacked || []),
    // Layers' edges are half a frame off; xfade's timebase, a tick a frame, would round them away.
    `${base}${layers.length ? "settb=AVTB" : "null"}${label(0)}`,
    ...laid,
    ...burnt,
    ...mixGraph(sounds, {
      speech: audio,
      length,
      first: clips.length + overlays.length + inserts.length,
      whole,
      gain,
    }),
  ].join(";");
}

/**
 * The clips [v0], [v1], … joined one after another into [joined], and their
 * sounds [a0], [a1], … into [speech]: by concat, or by xfade and acrossfade
 * where a clip comes in with a transition, starting where it's placed, before
 * the clip ahead of it ends. Picture and sound are joined apart, since a J or L
 * cut makes a clip's sound longer or shorter than its picture.
 */
function chain(clips: (Clip & Placed)[], audio: boolean, fps: number): string {
  const steps: string[] = [];
  const sounds = audio ? chainSounds(clips, fps) : [];
  let v = "[v0]";
  const first = (clips[0] as Placed).at;
  clips.slice(1).forEach((c, k) => {
    const i = k + 1;
    const before = clips[k] as Placed;
    // How many frames of each overlap: none if the transition is shorter than half a frame.
    const seen = before.at + before.frames - c.at;
    const nv = i === clips.length - 1 ? "[joined]" : `[jv${i}]`;
    const t = c.transition;
    steps.push(
      t && seen > 0
        ? `${v}[v${i}]xfade=transition=${t.type}:duration=${seen / fps}:offset=${((c.at - first) / fps).toFixed(6)}${nv}`
        : // concat's timebase isn't xfade's: set it back.
          `${v}[v${i}]concat=n=2:v=1:a=0,settb=1/${fps}${nv}`,
      ...sounds.slice(k, i),
    );
    v = nv;
  });
  return steps.join(";");
}

/** A size in pixels rounded to an even number, at least 2. */
const evenSize = (n: number) => Math.max(2, Math.round(n / 2) * 2);
