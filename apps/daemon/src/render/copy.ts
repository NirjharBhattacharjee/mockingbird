import { renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawn } from "@mockingbird/motion/children";
import { copyKeys } from "../inspect/keys.ts";
import type { probe } from "../inspect/probe.ts";
import { CLIPS_PER_PASS, inBatches } from "./batch.ts";
import { seekClips } from "./camera.ts";
import { renderGraph } from "./graph.ts";
import { mixGraph, type Sound } from "./mix.ts";
import { ffmpeg, graphFile } from "./run.ts";
import type { Clip, Shaped } from "./types.ts";

/** A stretch of a clip's picture, frames `a` to `b` of its source: copied as it is, or encoded. */
export type Piece = { clip: Clip; a: number; b: number; copy: boolean };

/**
 * How each clip's picture is made when render can copy: a clip that `can`
 * be copied keeps the whole groups of pictures inside it, from the first
 * keyframe in `keys` (frame numbers of its source) at or after its start to
 * the last at or before its end, and only the frames either side are
 * encoded. A clip with no whole group inside, or that can't be copied, is
 * encoded. Clips are cut to whole frames at `fps`.
 */
export function pieces(
  clips: Clip[],
  fps: number,
  keys: (c: Clip) => number[],
  can: (c: Clip) => boolean,
): Piece[] {
  return clips.flatMap((clip) => {
    const [a, b] = [Math.round(clip.from * fps), Math.round(clip.to * fps)];
    const ks = can(clip) ? keys(clip) : [];
    const first = ks.find((k) => k >= a);
    const last = ks.findLast((k) => k <= b);
    if (first === undefined || last === undefined || first >= last) {
      return [{ clip, a, b, copy: false }];
    }
    return [
      { clip, a, b: first, copy: false },
      { clip, a: first, b: last, copy: true },
      { clip, a: last, b, copy: false },
    ].filter((p) => p.b > p.a);
  });
}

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
  clips: Shaped[],
  dir: string,
  unlevelled: string,
  {
    audio,
    size,
    fps,
    sounds,
    probes,
    gain,
  }: {
    audio: boolean;
    size: string;
    fps: number;
    sounds: (Sound & { path: string })[];
    probes: Map<string, Awaited<ReturnType<typeof probe>>>;
    gain: number;
  },
): Promise<boolean> {
  // ponytail: copies from the first source only, so its parameter sets are the only 0s; one per source if mixed edits need it.
  const from = clips[0]?.path ?? path;
  const p = probes.get(from);
  // An HDR stretch copied as it is would land in an SDR file unconverted.
  if (
    p?.codec !== "h264" ||
    p.pix !== "yuv420p" ||
    p.transfer ||
    p.size !== size ||
    p.fps !== fps
  ) {
    return false;
  }
  const can = (c: Clip) => (c.path ?? path) === from && (c.zoom ?? 1) === 1 && !c.moves?.length;
  const keys = await copyKeys(from, fps, clips.filter(can));
  const plan = pieces(clips, fps, () => keys, can);
  if (!plan.some((q) => q.copy)) return false;
  // A copied stretch keeps its source's colour tags, and the file takes the first piece's:
  // with HDR in the edit, everything is encoded so the file is tagged BT.709.
  if (clips.some((c) => c.sdr)) return false;
  const at = (q: Piece) => ({ ...q.clip, from: q.a / fps, to: q.b / fps });
  const files: string[] = plan.map((_, i) => `piece-${i}.ts`);
  // The encoded pieces, CLIPS_PER_PASS to an ffmpeg, each starting on a keyframe.
  const encoded = plan.flatMap((q, i) => (q.copy ? [] : [{ q, i }]));
  for (let n = 0; n < encoded.length; n += CLIPS_PER_PASS) {
    const batch = encoded.slice(n, n + CLIPS_PER_PASS);
    let frame = 0;
    const starts = batch.map(({ q }) => {
      const s = frame;
      frame += q.b - q.a;
      return s;
    });
    const parts = batch.map(({ q }) => at(q));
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
        // Half a frame in, so the seek lands on this keyframe, not the one before.
        ...["-ss", ((q.a + 0.5) / fps).toFixed(6), "-i", from, "-map", "0:v:0"],
        ...["-frames:v", String(q.b - q.a), "-c", "copy", "-f", "mpegts"],
        join(dir, files[i] as string),
      ],
      `copy ${from} from ${(q.a / fps).toFixed(2)}s`,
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
  // The sound, cut to the same whole frames, with the sounds mixed under it.
  const cut = clips.map((c) => ({
    ...c,
    from: Math.round(c.from * fps) / fps,
    to: Math.round(c.to * fps) / fps,
  }));
  const hasSound = audio || sounds.length > 0;
  const sound = join(dir, "sound.mkv");
  if (hasSound) {
    const speech = audio
      ? [
          ...cut.map((c, i) =>
            c.silent
              ? `aevalsrc=0:c=stereo:s=48000:d=${c.to - c.from}[a${i}]`
              : `[${i}:a]asetpts=PTS-STARTPTS[a${i}]`,
          ),
          `${cut.map((_, i) => `[a${i}]`).join("")}concat=n=${cut.length}:v=0:a=1[speech]`,
        ]
      : [];
    const length = cut.reduce((t, c) => t + c.to - c.from, 0);
    const graph = [
      ...speech,
      ...mixGraph(sounds, { speech: audio, length, first: cut.length, gain }),
    ].join(";");
    await ffmpeg(
      [
        ...seekClips(path, cut),
        ...sounds.flatMap((s) => [...(s.loop ? ["-stream_loop", "-1"] : []), "-i", s.path]),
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
