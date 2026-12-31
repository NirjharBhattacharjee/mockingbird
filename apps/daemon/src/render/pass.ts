import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type CaptionStyle,
  type Cue,
  drawCaptions,
  lineOf,
  parseSrt,
  toSrt,
} from "@mockingbird/captions";
import { callSignal, Stalled } from "@mockingbird/motion/children";
import { noNetwork } from "@mockingbird/motion/sandbox";
import { lengthOf } from "@mockingbird/timeline";
import { captionFonts, unloaded } from "../captions/burn.ts";
import { fineClock } from "../clock.ts";
import type { Effect } from "../effects/catalog.ts";
import { probe } from "../inspect/probe.ts";
import { findChrome } from "../install/chrome.ts";
import { spokenLanguage } from "../runtime.ts";
import type { Fits } from "./batch.ts";
import { seekClips } from "./camera.ts";
import { captionTracks, trackInputs } from "./caption-track.ts";
import { alike, soundOf } from "./clip-sound.ts";
import { copyRender } from "./copy.ts";
import { CAPTIONS, renderGraph } from "./graph.ts";
import { opening, type Read } from "./insert.ts";
import { level, levelledNote, speechGain, type Target } from "./loudness.ts";
import { atLevel, onTime, type Sound, soundFiles } from "./mix.ts";
import { canBurn, outputFor, srtFor } from "./output.ts";
import { framesOf, type Placed } from "./place.ts";
import { ENCODING, type Fraction, outTimes, PROGRESS } from "./progress.ts";
import { ffmpeg, graphFile, ranOut, spawn, whyStopped } from "./run.ts";
import { SMALL } from "./segmented.ts";
import { lineCache } from "./segments.ts";
import { soundGraph } from "./sound-graph.ts";
import type { Area, Shaped, Text } from "./types.ts";

/**
 * The captions and texts drawn as images in `dir`. When they can't be, the
 * captions are burned in by ffmpeg if it can, or go in a `sidecar`.
 */
async function drawLines(
  dir: string,
  text: string | undefined,
  cues: Cue[],
  texts: Text[],
  { size, language, style }: { size: string; language?: string; style: CaptionStyle },
) {
  const lines = [...cues.map((c) => c.text), ...texts.map(lineOf)];
  const [width, height] = size.split("x").map(Number);
  // Drawn in the pinned Chrome, started under the no-network sandbox where there is one (#157).
  const chrome = lines.length ? findChrome() : undefined;
  const wrap = noNetwork();
  const fonts = captionFonts(style, texts);
  const drawn = await drawCaptions(lines, dir, width ?? 1080, height, {
    ...{ chrome, wrap, fonts, language: language ?? spokenLanguage(), style },
    cache: lineCache(fonts),
  });
  const images = "files" in drawn ? drawn.files : undefined;
  const why = "error" in drawn ? ` (${drawn.error})` : "";
  const burn = !!text && !images && (await canBurn());
  const sidecar = !!text && !images && !burn;
  return { drawn, images, why, burn, sidecar };
}

/**
 * Everything drawn over `clips` and their sounds mixed, in one ffmpeg, or
 * the clips copied where they can be; then the loudness, the file and what
 * render says of it. Undefined, with no file made, if they were `onlyCopied`
 * and couldn't be.
 */
export async function onePass(
  path: string,
  clips: (Shaped & Placed)[],
  {
    audio,
    size,
    fps,
    split,
    captions,
    captionsY,
    captionStyle: style,
    texts,
    inserts,
    adjust,
    sounds: given,
    loudness,
    out,
    named,
    kind,
    draft,
    soundOnly,
    language,
    progress,
    bare,
    probes,
    fits,
    onlyCopied = false,
  }: {
    audio: boolean;
    size: string;
    fps: number;
    split?: { top: Area; bottom: Area };
    captions?: string;
    captionsY: number;
    captionStyle: CaptionStyle;
    texts: Text[];
    inserts: Read[];
    adjust: { from: number; to: number; effects: Effect[] }[];
    sounds: (Sound & { path: string })[];
    loudness?: Target;
    out?: string;
    named: string;
    kind: string;
    draft: boolean;
    soundOnly: boolean;
    language?: string;
    progress?: Fraction;
    /** Nothing drawn over the clips and each as it was recorded, so they may be copied (#166). */
    bare: boolean;
    /** What each source is, by its path. */
    probes: Map<string, Awaited<ReturnType<typeof probe>>>;
    /** How many of the pieces beside the copied ones are encoded at once: see `batches`. */
    fits?: Fits;
    /** The clips are too much for one ffmpeg to encode, so they're copied or left (#1356). */
    onlyCopied?: boolean;
  },
): Promise<string | undefined> {
  const timed = await onTime(given);
  const text = captions?.trim();
  const cues = text ? parseSrt(text) : [];

  const dir = mkdtempSync(join(tmpdir(), "mockingbird-render-"));
  let target: string | undefined;
  let sidecar = false;
  let made = false;
  try {
    const { drawn, images, why, burn, ...shown } = await drawLines(dir, text, cues, texts, {
      ...{ size: split ? "1080x1920" : size, language, style },
    });
    sidecar = shown.sidecar;
    target = outputFor(named, out, sidecar, kind, soundOnly ? ".m4a" : ".mp4");
    const srt = text && !images ? join(dir, CAPTIONS) : undefined;
    // One cue a word for libass and other players, which can't light a word in a page (#354).
    if (srt) writeFileSync(srt, `${toSrt(cues)}\n`);
    const raise =
      audio && timed.length
        ? await speechGain(
            seekClips(path, clips),
            clips.flatMap((c, i) => {
              if (c.silent) return [];
              const ctx = { width: 1, height: 1, fps, length: lengthOf(c) };
              return [`${soundOf(c, i, ctx)}${alike(clips)}[m${i}]`];
            }),
          )
        : 0;
    const { sounds, gain } = atLevel(timed, raise, loudness);
    const tracks = images
      ? captionTracks(
          cues.map((c, i) => ({ ...c, image: images[i] as string })),
          { dir, fps, height: Number((split ? "1080x1920" : size).split("x")[1]), y: captionsY },
        )
      : [];
    const graph = soundOnly
      ? soundGraph(clips, { audio, fps, sounds, gain })
      : renderGraph(clips, {
          audio,
          size,
          fps,
          split,
          burn,
          captionsY,
          overlays: images && [
            ...tracks,
            ...texts.map(({ from, to, y }) => ({ start: from, end: to, y, held: true })),
          ],
          inserts: inserts.map(({ from, to, path: _, ...look }) => ({
            start: from,
            end: to,
            ...look,
          })),
          adjust: adjust.map(({ from, to, effects }) => ({ start: from, end: to, effects })),
          sounds,
          gain,
        });
    const extras = [
      ...trackInputs(tracks),
      ...(images ?? []).slice(cues.length).flatMap((image) => ["-i", image]),
      ...opening(inserts),
      ...soundFiles(sounds),
    ];
    // The sound alone opens no picture, and the clips only if they have sound (#906).
    const inputs = soundOnly
      ? [...(audio ? seekClips(path, clips) : []), ...soundFiles(sounds)]
      : [...seekClips(path, clips), ...extras, ...(sidecar ? ["-i", CAPTIONS] : [])];
    const hasSound = audio || sounds.length > 0;
    if (soundOnly && !hasSound) throw new Error("This edit has no sound to render on its own.");
    const unlevelled = join(dir, "unlevelled.mkv");
    // Nothing drawn over the picture, no split, and every clip played as it
    // was recorded: the stretches already in the output's codec, size and rate
    // can be copied (#166). If copying fails, the whole picture is encoded, but not if the
    // memory ran out: that takes more of it (#1356).
    const copied =
      bare &&
      (await copyRender(path, clips, dir, unlevelled, {
        audio,
        size,
        fps,
        sounds,
        probes,
        gain,
        fits,
      }).catch((error) => {
        if (ranOut(error) || error instanceof Stalled || callSignal()?.aborted) throw error;
        return false;
      }));
    if (!copied && onlyCopied) return undefined;
    if (!copied) {
      const proc = spawn(
        [
          "ffmpeg",
          ...["-nostdin", "-y", "-loglevel", "error", ...PROGRESS, ...inputs],
          ...(draft && !soundOnly
            ? graphFile(`${graph};[v]${SMALL}[small]`, dir)
            : graphFile(graph, dir)),
          ...(soundOnly ? [] : ["-map", draft ? "[small]" : "[v]"]),
          // Uncompressed until `level` sets the volume, and in floating point:
          // music and effects mixed over speech can go past full scale, which
          // 16-bit samples would clip before the limiter could hold it.
          ...(hasSound ? ["-map", "[a]", "-c:a", "pcm_f32le"] : []),
          ...(soundOnly
            ? []
            : [
                // The subtitle file is the input after the clips and the extras.
                ...(sidecar
                  ? ["-map", `${clips.length + extras.filter((a) => a === "-i").length}:s`]
                  : []),
                ...(sidecar ? ["-c:s", "srt"] : []),
                ...["-c:v", "libx264", "-crf", draft ? "23" : "18"],
                ...["-preset", draft ? "ultrafast" : "veryfast", "-pix_fmt", "yuv420p"],
              ]),
          unlevelled,
        ],
        { cwd: dir, stderr: "pipe" },
      );
      const length = framesOf(clips) / fps;
      await outTimes(proc.stdout, (s) => progress?.((s / length) * ENCODING));
      if ((await proc.exited) !== 0) {
        throw new Error(`ffmpeg couldn't render ${target}: ${await whyStopped(proc)}`);
      }
    }
    const loud = hasSound ? levelledNote(await level(unlevelled, target, undefined, loudness)) : "";
    if (!hasSound) {
      await ffmpeg(
        [
          "-i",
          unlevelled,
          "-map",
          "0",
          "-c",
          "copy",
          "-c:s",
          "mov_text",
          "-movflags",
          "+faststart",
          target,
        ],
        `save ${target}`,
      );
    }
    const length = fineClock((await probe(target, { grid: false })).seconds * 1000);
    // Over the empty file outputFor claimed.
    if (srt && sidecar) copyFileSync(srt, srtFor(target));
    made = true;
    const lost =
      texts.length && !images ? `; the text couldn't be drawn${why}, so it's left out` : "";
    if (!text) return `${target} (${length})${loud}${lost}${unloaded(drawn)}`;
    if (burn) return `${target} (${length})${loud}, captions burned in by ffmpeg${why}${lost}`;
    if (!sidecar)
      return `${target} (${length})${loud}, captions drawn on the picture${lost}${unloaded(drawn)}`;
    return `${target} (${length})${loud}, captions as a subtitle track and in ${srtFor(target)}${lost}. They couldn't be drawn onto the picture here${why}; an editor such as CapCut can burn in the .srt.`;
  } finally {
    // The claimed names stay only if the video and its .srt were both made.
    if (!made && target) {
      rmSync(target, { force: true });
      if (sidecar) rmSync(srtFor(target), { force: true });
    }
    rmSync(dir, { recursive: true, force: true });
  }
}
