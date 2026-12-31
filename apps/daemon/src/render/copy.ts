import { renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { onClock, TRACK } from "@mockingbird/audio";
import { spawn } from "@mockingbird/motion/children";
import { copyKeys } from "../inspect/keys.ts";
import { LABEL, RGB_709 } from "../inspect/matrix.ts";
import type { probe } from "../inspect/probe.ts";
import { batches, type Fits, fewEnough, inBatches } from "./batch.ts";
import { frameAt, num, opened, seekClips } from "./camera.ts";
import { alike, fitted } from "./clip-sound.ts";
import { renderGraph } from "./graph.ts";
import { mixGraph, type Sound, soundFiles } from "./mix.ts";
import { framesOf, type Placed } from "./place.ts";
import { ffmpeg, graphFile } from "./run.ts";
import type { Clip, Shaped } from "./types.ts";

/**
 * A stretch of a clip's picture, frames `a` to `b` of its source: copied as it
 * is, or encoded. The clip has none past `end`: a piece that runs on holds its last.
 */
export type Piece = { clip: Clip; a: number; b: number; end: number; copy: boolean };

/**
 * How each clip's picture is made when render can copy: a clip that `can`
 * be copied keeps the whole groups of pictures inside it, from the first
 * keyframe in `keys` (frame numbers of its source) at or after its start to
 * the last at or before its end, and only the frames either side are
 * encoded. A clip with no whole group inside, or that can't be copied, is
 * encoded. Clips are cut to whole frames at `fps`, as many as `place` gives them.
 */
export function pieces(
  clips: Shaped[],
  fps: number,
  keys: (c: Clip) => number[],
  can: (c: Clip) => boolean,
): Piece[] {
  return clips.flatMap((clip) => {
    const a = frameAt(clip.from, fps);
    const end = Math.max(a + 1, frameAt(clip.to, fps));
    const b = a + (clip.frames ?? end - a);
    const ks = can(clip) ? keys(clip) : [];
    const first = ks.find((k) => k >= a);
    // A frame held after the last one has to be encoded, with that one.
    const last = ks.findLast((k) => k <= (b > end ? end - 1 : b));
    if (first === undefined || last === undefined || first >= last) {
      return [{ clip, a, b, end, copy: false }];
    }
    return [
      { clip, a, b: first, end, copy: false },
      { clip, a: first, b: last, end, copy: true },
      { clip, a: last, b, end, copy: false },
    ].filter((p) => p.b > p.a);
  });
}

/** Whether a source's picture can go into a file of `size` and `fps` as it is. */
export const copyable = (
  p: Awaited<ReturnType<typeof probe>>,
  { size, fps }: { size: string; fps: number },
): boolean =>
  p.codec === "h264" &&
  p.pix === "yuv420p" &&
  // An HDR stretch copied as it is would land in an SDR file unconverted.
  !p.transfer &&
  p.size === size &&
  // A copy keeps the picture as it's stored: on its side, or squashed (#863).
  p.asStored &&
  p.fps === fps;

/**
 * Writes `unlevelled` (picture and unlevelled sound, as render's one pass
 * would) by copying the groups of pictures that need nothing done to them
 * and encoding only the rest: clip edges and reframed clips. The encoded
 * frames are one x264 stream, a keyframe forced at each piece, then split
 * at those frames. x264 numbers its parameter sets 1, so they never replace
 * the source's 0 where the two meet (#166). Returns false, having written
 * nothing usable, if there's nothing to copy.
 */
export async function copyRender(
  path: string,
  given: (Shaped & Placed)[],
  dir: string,
  unlevelled: string,
  {
    audio,
    size,
    fps,
    sounds,
    probes,
    gain,
    fits = fewEnough,
  }: {
    audio: boolean;
    size: string;
    fps: number;
    sounds: (Sound & { path: string })[];
    probes: Map<string, Awaited<ReturnType<typeof probe>>>;
    gain: number;
    /** How many encoded pieces go in one ffmpeg: see `batches`. */
    fits?: Fits;
  },
): Promise<boolean> {
  // ponytail: copies from the first source only, so its parameter sets are the only 0s; one per source if mixed edits need it.
  const from = given[0]?.path ?? path;
  const p = probes.get(from);
  if (!p || !copyable(p, { size, fps })) return false;
  // One from another source is made as in one pass: its frames aren't on this one's grid (#1152).
  const other = (c: Clip) => (c.path ?? path) !== from;
  const can = (c: Clip) => !other(c) && (c.zoom ?? 1) === 1 && !c.moves?.length;
  // The source's own rate, for every time in it: `fps` is rounded, 29.97 for 30000/1001. Minutes
  // in, no frame was on its grid, and a piece's time was past its first frame (#905).
  const rate = p.grid?.rate ?? fps;
  const keys = await copyKeys(from, rate, given.filter(can));
  const plan = pieces(given, rate, () => keys, can);
  if (!plan.some((q) => q.copy)) return false;
  // A copied stretch keeps its source's colour tags, and the file takes the first piece's:
  // with HDR in the edit, everything is encoded so the file is tagged BT.709.
  // One that's only labelled, or RGB, is encoded beside the copied ones, if it isn't to be copied (#1212).
  // A clip that opens on a frame from before a gap is drawn (#846).
  // Before the picture's first frame, a piece holds that frame anyway: see `pieces`.
  const drawn = (c: Shaped) => c.held !== undefined && c.held <= c.from;
  const beside = [undefined, LABEL, RGB_709];
  if (given.some((c) => !beside.includes(c.sdr) || (c.sdr && can(c)) || drawn(c))) return false;
  const files: string[] = plan.map((_, i) => `piece-${i}.ts`);
  // The encoded pieces, as many to an ffmpeg as fit, each starting on a keyframe.
  const encoded = plan.flatMap((q, i) => (q.copy ? [] : [{ q, i }]));
  const runs = batches(
    encoded.map(({ q }) => ({ ...q.clip, hardware: undefined })),
    fits,
  );
  for (const [n, end] of runs) {
    const batch = encoded.slice(n, end);
    let frame = 0;
    const starts = batch.map(({ q }) => {
      const s = frame;
      frame += q.b - q.a;
      return s;
    });
    const parts = batch.map(({ q }, k) => {
      const [at, frames] = [starts[k] as number, q.b - q.a];
      return {
        ...q.clip,
        ...(!other(q.clip) && {
          ...{ from: q.a / rate, to: Math.min(q.b, q.end) / rate },
          ...{ held: undefined, shown: undefined },
        }),
        ...{ at, frames, heard: { from: at, to: at + frames } },
        // Decoded in software, below, with all its threads.
        hardware: undefined,
      };
    });
    await ffmpeg(
      [
        // Decoded in software: a source in the output's codec and size decodes
        // fast anyway, and setting up 100 hardware decoders took longer (#166).
        ...seekClips(path, parts).filter((arg) => arg !== "-hwaccel" && arg !== "auto"),
        ...graphFile(renderGraph(parts, { audio: false, size, fps }), dir),
        "-map",
        "[v]",
        ...["-c:v", "libx264", "-crf", "18", "-preset", "veryfast", "-pix_fmt", "yuv420p"],
        ...["-x264-params", "sps-id=1", "-forced-idr", "1"],
        // A quarter frame early: a time a hair past frame s would force the keyframe onto s + 1.
        ...[
          "-force_key_frames",
          starts.map((s) => (Math.max(0, s - 0.25) / fps).toFixed(6)).join(","),
        ],
        ...["-f", "segment", "-segment_format", "mpegts"],
        ...(starts.length > 1 ? ["-segment_frames", starts.slice(1).join(",")] : []),
        join(dir, `encoded-${n}-%d.ts`),
      ],
      `encode the edges of ${path}'s clips`,
    );
    batch.forEach(({ i }, k) => {
      renameSync(join(dir, `encoded-${n}-${k}.ts`), join(dir, files[i] as string));
    });
  }
  // The copied groups, a few at a time: each is a seek and a copy.
  const copied = plan.flatMap((q, i) => (q.copy ? [{ q, i }] : []));
  await inBatches(copied, 8, ({ q, i }) =>
    ffmpeg(
      [
        // Half a frame early, and nothing from before that is kept: a seek can land on the
        // keyframe before this one, and its whole group would be copied in its place (#862).
        ...["-ss", (Math.max(0, q.a - 0.5) / rate).toFixed(6), "-i", from, "-map", "0:v:0"],
        ...["-copypriorss", "0", "-frames:v", String(q.b - q.a), "-c", "copy", "-f", "mpegts"],
        join(dir, files[i] as string),
      ],
      `copy ${from} from ${(q.a / rate).toFixed(2)}s`,
    ),
  );
  // Each piece has exactly its frames, or the picture would drift from the sound.
  await inBatches(plan, 8, async (q, i) => {
    const got = await packets(join(dir, files[i] as string));
    if (got !== q.b - q.a) {
      throw new Error(
        `piece ${i} of ${path} has ${got} frames, not ${q.b - q.a} (${q.copy ? "copied" : "encoded"}, ${q.a}-${q.b})`,
      );
    }
  });
  const list = join(dir, "pieces.txt");
  writeFileSync(list, files.map((f) => `file '${f}'`).join("\n"));
  // The sound over the same whole frames, with the sounds mixed under it. The frames can
  // start before the clip or run on past it by half of one, and what's there was cut: `fitted` fills it.
  const cut = given.map((c) => {
    const seconds = c.frames / fps;
    if (other(c)) return { ...c, hush: 0, seconds };
    const [first, end] = [frameAt(c.from, rate) / rate, frameAt(c.to, rate) / rate];
    const from = c.from - first > 1e-3 ? c.from : first;
    const to = end - c.to > 1e-3 ? c.to : end;
    return { ...c, from, to, hush: from - first, seconds };
  });
  const hasSound = audio || sounds.length > 0;
  const sound = join(dir, "sound.mkv");
  if (hasSound) {
    const same = alike(cut);
    const speech = audio
      ? [
          ...cut.map((c, i) =>
            c.silent
              ? `aevalsrc=0:c=stereo:s=48000:d=${c.seconds}${same}[a${i}]`
              : `[${i}:${TRACK}]${onClock(i)},atrim=start=${num(c.from - opened(c).from)},asetpts=PTS-STARTPTS${fitted(i, c.to - c.from, c.seconds, c.hush)}${same}[a${i}]`,
          ),
          `${cut.map((_, i) => `[a${i}]`).join("")}concat=n=${cut.length}:v=0:a=1[speech]`,
        ]
      : [];
    const length = framesOf(given) / fps;
    const graph = [
      ...speech,
      ...mixGraph(sounds, { speech: audio, length, first: cut.length, gain }),
    ].join(";");
    await ffmpeg(
      [
        ...seekClips(path, cut),
        ...soundFiles(sounds),
        ...graphFile(graph, dir, "sound"),
        ...["-map", "[a]", "-c:a", "pcm_f32le", sound],
      ],
      `cut ${path}'s sound`,
    );
  }
  await ffmpeg(
    [
      ...["-f", "concat", "-safe", "0", "-i", list],
      ...(hasSound ? ["-i", sound, "-map", "0:v", "-map", "1:a"] : []),
      ...["-c", "copy", unlevelled],
    ],
    `join ${path}'s pieces`,
  );
  return true;
}

/** How many video packets `file` has: its frames, without decoding them. */
async function packets(file: string): Promise<number> {
  const proc = spawn(
    [
      ...["ffprobe", "-v", "error", "-select_streams", "v:0", "-count_packets"],
      ...["-show_entries", "stream=nb_read_packets", "-of", "csv=p=0", file],
    ],
    { stderr: "ignore" },
  );
  const out = await new Response(proc.stdout).text();
  await proc.exited;
  // An MPEG-TS lists its stream again under its program: the first line is enough.
  return Number.parseInt(out, 10);
}
