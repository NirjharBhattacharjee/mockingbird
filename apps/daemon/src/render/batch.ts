import { rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { Effect } from "../effects/catalog.ts";
import { sideBySide } from "../inspect/threads.ts";
import { seekClips } from "./camera.ts";
import { renderGraph } from "./graph.ts";
import { framesOf, type Placed } from "./place.ts";
import { ffmpeg, graphFile, ranOut, spawn } from "./run.ts";
import { soundGraph } from "./sound-graph.ts";
import type { Area, Shaped } from "./types.ts";

/**
 * The most clips one ffmpeg opens at once, however small: each is an input with threads and files
 * of its own. More are rendered in batches and joined (#137), and so are fewer that would take more
 * memory than there is for them: see `room` (#1356).
 */
export const CLIPS_PER_PASS = 100;

/** What's laid over the cut, in seconds of it: an insert, with a `path`, or an adjustment layer. */
export type Over = {
  from: number;
  to: number;
  path?: string;
  effects?: Effect[];
  /** The part of the picture an insert is laid in, 0-1 of it. */
  box?: { w: number; h: number };
};

/** Whether one ffmpeg should open these clips together, with these layers over them. */
export type Fits = (clips: Shaped[], over?: Over[]) => boolean;

/** By their number alone. */
export const fewEnough: Fits = (clips) => clips.length <= CLIPS_PER_PASS;

/**
 * `run` over `items`, at most `n` at a time, in order of starting. Render
 * uses it so a long edit's ffmpeg and ffprobe calls don't all start at once
 * (#328): 100 clips can make 300 pieces.
 */
export async function inBatches<T>(
  items: T[],
  n: number,
  run: (item: T, index: number) => Promise<unknown>,
): Promise<void> {
  for (let i = 0; i < items.length; i += n) {
    const some = items.slice(i, i + n);
    await sideBySide(some.length, () => Promise.all(some.map((item, k) => run(item, i + k))));
  }
}

/**
 * Where `clips` are cut into batches, as [first, end) indexes: each as long
 * as `fits` allows, one clip at least, but never ending where a transition joins
 * two clips, since both have to be in one ffmpeg to blend (#740). So more than
 * that in a row, all joined, are one batch: see `together`.
 */
export function batches(clips: Shaped[], fits: Fits = fewEnough): [number, number][] {
  const runs: [number, number][] = [];
  for (let first = 0; first < clips.length; ) {
    let end = first + 1;
    while (end < clips.length && fits(clips.slice(first, end + 1))) end++;
    while (end > first && clips[end]?.transition) end--;
    if (end === first) {
      const next = clips.findIndex((c, i) => i > first && !c.transition);
      end = next < 0 ? clips.length : next;
    }
    runs.push([first, end]);
    first = end;
  }
  return runs;
}

/** What ffmpeg says when a pass wants more threads or open files than there are. */
const TOO_MANY = /Resource temporarily unavailable|Too many open files/i;

/**
 * Runs `pass`, one ffmpeg over clips `first` up to `end` (from 0). `over`: they're more than fit,
 * which is only so when transitions join them all. This computer may have room for that all the
 * same, so it's tried, and refused in words the user can act on only if it hasn't (#901, #1356).
 */
export async function together<T>(
  first: number,
  end: number,
  pass: () => Promise<T>,
  over = end - first > CLIPS_PER_PASS,
): Promise<T> {
  try {
    return await pass();
  } catch (error) {
    if (!over || !(ranOut(error) || TOO_MANY.test((error as Error).message))) throw error;
    throw new Error(
      `Clips ${first + 1} to ${end} are all joined by transitions, ${end - first} in a row, and this computer hasn't the memory or open files to render that many at once. Take the transition off at least one of them.`,
      { cause: error },
    );
  }
}

/** A file's sound as `ffprobe` says it, `rate,channels`; empty if it has none. */
async function soundFormat(file: string): Promise<string> {
  const show = ["-select_streams", "a:0", "-show_entries", "stream=sample_rate,channels"];
  const proc = spawn(["ffprobe", "-v", "error", ...show, "-of", "csv=p=0", file], {
    stderr: "pipe",
  });
  const said = (await new Response(proc.stdout).text()).trim();
  if ((await proc.exited) === 0) return said;
  throw new Error(
    `ffprobe couldn't read ${file}: ${(await new Response(proc.stderr).text()).trim()}`,
  );
}

/**
 * `files`, ready for the concat demuxer to join with `-c copy`: it reads every
 * file's sound in the first one's format, so mono then stereo would play at
 * half speed. If their sample rates or channels differ, those not at the
 * highest of each are written again in `dir` with the sound converted and the
 * picture copied. If they don't, these are the same paths (#740, #836).
 * With 28 segments of 13 MB, 0.25 s to find they match and 2.3 s to convert 27 of them.
 */
export async function sameSound(files: string[], dir: string): Promise<string[]> {
  const formats: string[] = [];
  await inBatches(files, 8, async (file, i) => {
    formats[i] = await soundFormat(file);
  });
  const heard = formats.filter(Boolean).map((f) => f.split(",").map(Number));
  const rate = Math.max(...heard.map(([r = 0]) => r));
  const channels = Math.max(...heard.map(([, c = 0]) => c));
  const same = [...files];
  for (const [i, file] of files.entries()) {
    if (!formats[i] || formats[i] === `${rate},${channels}`) continue;
    same[i] = join(dir, `same-sound-${i}.mkv`);
    await ffmpeg(
      [
        ...["-i", file, "-map", "0", "-c", "copy"],
        ...["-c:a", "pcm_f32le", "-ar", String(rate), "-ac", String(channels), same[i]],
      ],
      `convert the sound of ${file}`,
    );
  }
  return same;
}

/**
 * `clips` cut, framed and joined into one file in `dir`, a batch at a time:
 * each is encoded at a high quality, and they're joined without encoding
 * again. The sound is levelled after render's last pass, over all of it.
 * `heard`: the seconds of the cut made so far, over all batches. `number`:
 * the first clip's in the whole edit, from 0. `soundOnly`: the file has no
 * picture, and none is read or encoded for it (#906). `fits`: see `batches`.
 */
export async function joinBatches(
  path: string,
  clips: (Shaped & Placed)[],
  dir: string,
  look: {
    audio: boolean;
    size: string;
    fps: number;
    split?: { top: Area; bottom: Area };
    soundOnly?: boolean;
  },
  heard?: (seconds: number) => void,
  number = 0,
  fits: Fits = fewEnough,
): Promise<string> {
  const runs = batches(clips, fits);
  // A J or L cut where two batches meet: one's sound is shorter than its
  // picture and the other's longer, and concat would start both of the next
  // file's streams after the longer. So the sound is kept and joined apart.
  const { soundOnly = false } = look;
  const apart =
    soundOnly || (look.audio && runs.some(([a]) => clips[a]?.at !== clips[a]?.heard.from));
  const sound = ["-map", "[a]", "-c:a", "pcm_f32le"];
  const files: string[] = [];
  const lasts: string[] = [];
  let done = 0;
  for (const [k, [a, b]] of runs.entries()) {
    const batch = clips.slice(a, b);
    const file = `batch-${k}.mkv`;
    const args = [
      ...seekClips(path, batch),
      ...graphFile((soundOnly ? soundGraph : renderGraph)(batch, { ...look, whole: true }), dir),
      ...(apart ? [...sound, join(dir, `${file}.mka`)] : []),
      ...(soundOnly
        ? []
        : [
            ...["-map", "[v]", ...(look.audio && !apart ? sound : [])],
            // Encoded once more in the last pass, so near-lossless here.
            ...["-c:v", "libx264", "-crf", "10", "-preset", "veryfast", "-pix_fmt", "yuv420p"],
            join(dir, file),
          ]),
    ];
    const [from, to] = [number + a, number + b];
    await together(
      from,
      to,
      () =>
        ffmpeg(
          args,
          `render clips ${from + 1}-${to} of ${path}`,
          heard && ((s) => heard(done + s)),
        ),
      batch.length > 1 && !fits(batch),
    );
    const seconds = framesOf(batch) / look.fps;
    done += seconds;
    files.push(file);
    // Its real length: the file's own is rounded to the millisecond, and that would add up (#837).
    lasts.push(`duration ${seconds.toFixed(6)}`);
  }
  // Names beside the list, so no path in it needs quoting.
  const list = join(dir, "batches.txt");
  // Joined apart, the sounds are files of their own, and concat would take the first's channels.
  const own = files.map((f) => join(dir, apart ? `${f}.mka` : f));
  const ready = look.audio ? await sameSound(own, dir) : own;
  const shown = apart ? files : ready;
  writeFileSync(list, shown.flatMap((f, k) => [`file '${basename(f)}'`, lasts[k]]).join("\n"));
  const joined = join(dir, "joined.mkv");
  // Each batch's sound runs from its own first clip's to the next one's, exactly.
  const mix = `${files.map((_, k) => `[${soundOnly ? k : k + 1}:a]`).join("")}concat=n=${files.length}:v=0:a=1[a]`;
  await ffmpeg(
    [
      ...(soundOnly ? [] : ["-f", "concat", "-i", list]),
      ...(apart
        ? [
            ...ready.flatMap((f) => ["-i", f]),
            ...["-filter_complex", mix, ...(soundOnly ? [] : ["-map", "0:v", "-c:v", "copy"])],
            ...sound,
          ]
        : ["-c", "copy"]),
      joined,
    ],
    `join ${path}'s clips`,
  );
  // Only the joined file is needed now, which halves the disk this takes.
  for (const f of [...files.flatMap((f) => [f, `${f}.mka`]), ...ready.map((f) => basename(f))]) {
    rmSync(join(dir, f), { force: true });
  }
  return joined;
}

/**
 * A segment's `clips`, placed from its start, joined into one file in `dir` when they're more than
 * one ffmpeg should open with `over` over them: the file, the one clip it is, and the look that's
 * left to give it. Undefined when they fit, or are one, or transitions join them all and nothing can
 * part them.
 */
export async function asOneClip(
  path: string,
  clips: (Shaped & Placed)[],
  dir: string,
  look: Parameters<typeof joinBatches>[3],
  heard: (seconds: number) => void,
  number: number,
  fits: Fits,
  over: Over[],
) {
  if (fits(clips, over) || clips.length < 2) return;
  if (!fits(clips) && batches(clips, fits).length === 1) return;
  const file = await joinBatches(path, clips, dir, look, heard, number, fits);
  const frames = framesOf(clips);
  // An L cut on the last clip plays on past the picture (#853).
  const to = clips.at(-1)?.heard.to ?? frames;
  const clip: Shaped & Placed = {
    ...{ from: 0, to: frames / look.fps, at: 0, frames, heard: { from: 0, to } },
    ...(to > frames && { sound: { from: 0, to: to / look.fps } }),
  };
  const size = look.split ? "1080x1920" : look.size;
  return { path: file, clip, look: { ...look, size, split: undefined } };
}
