import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { probe } from "../inspect/probe.ts";
import { seekClips, timeline } from "./camera.ts";
import { renderGraph } from "./graph.ts";
import { ffmpeg, graphFile } from "./run.ts";
import type { Area, Shaped } from "./types.ts";

/**
 * The most clips one ffmpeg opens at once. Each is an input with its own
 * decoder, about 23 MB at 1080p, so 100 is about 2.3 GB. More are rendered
 * in batches and joined (#137).
 */
export const CLIPS_PER_PASS = 100;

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
    await Promise.all(items.slice(i, i + n).map((item, k) => run(item, i + k)));
  }
}

/**
 * Where `clips` are cut into batches, as [first, end) indexes: each as long
 * as CLIPS_PER_PASS allows, but never ending where a transition joins two
 * clips, since both have to be in one ffmpeg to blend (#740).
 */
export function batches(clips: Pick<Shaped, "transition">[]): [number, number][] {
  const runs: [number, number][] = [];
  for (let first = 0; first < clips.length; ) {
    let end = Math.min(first + CLIPS_PER_PASS, clips.length);
    while (end > first && clips[end]?.transition) end--;
    if (end === first) {
      const next = clips.findIndex((c, i) => i > first && !c.transition);
      const last = next < 0 ? clips.length : next;
      throw new Error(
        `Clips ${first + 1} to ${last} are all joined by transitions, ${last - first} in a row, and render can join ${CLIPS_PER_PASS} in a row at most. Take the transition off at least one of them.`,
      );
    }
    runs.push([first, end]);
    first = end;
  }
  return runs;
}

/** How long before its picture a clip's sound starts, in the finished video: less than 0 for an L cut. */
const leadOf = (c?: Shaped) => (c?.sound ? (c.from - c.sound.from) / (c.speed ?? 1) : 0);

/**
 * `clips` cut, framed and joined into one file in `dir`, a batch at a time:
 * each is encoded at a high quality, and they're joined without encoding
 * again. The sound is levelled after render's last pass, over all of it.
 * `heard`: the seconds of the cut made so far, over all batches.
 */
export async function joinBatches(
  path: string,
  clips: Shaped[],
  dir: string,
  look: {
    audio: boolean;
    size: string;
    fps: number;
    split?: { top: Area; bottom: Area };
  },
  heard?: (seconds: number) => void,
): Promise<string> {
  const runs = batches(clips);
  const leads = runs.map(([a], k) => (k ? leadOf(clips[a]) : 0));
  // A J or L cut where two batches meet: one's sound is shorter than its
  // picture and the other's longer, and concat would start both of the next
  // file's streams after the longer. So the sound is kept and joined apart.
  const apart = look.audio && leads.some((l) => l !== 0);
  const files: string[] = [];
  let done = 0;
  for (const [k, [a, b]] of runs.entries()) {
    const batch = clips.slice(a, b);
    const file = `batch-${k}.mkv`;
    const sound = ["-map", "[a]", "-c:a", "pcm_f32le"];
    await ffmpeg(
      [
        ...seekClips(path, batch),
        ...graphFile(renderGraph(batch, { ...look, whole: true }), dir),
        ...(apart ? [...sound, join(dir, `${file}.mka`)] : []),
        "-map",
        "[v]",
        ...(look.audio && !apart ? sound : []),
        // Encoded once more in the last pass, so near-lossless here.
        ...["-c:v", "libx264", "-crf", "10", "-preset", "veryfast", "-pix_fmt", "yuv420p"],
        join(dir, file),
      ],
      `render clips ${a + 1}-${b} of ${path}`,
      heard && ((s) => heard(done + s)),
    );
    done += timeline(batch).length;
    files.push(file);
  }
  // Each batch's sound runs from its own lead to the next one's, against its picture's real length.
  const slots: string[] = [];
  for (const [k, file] of apart ? files.entries() : []) {
    const { seconds } = await probe(join(dir, file), { grid: false });
    const slot = seconds + (leads[k] ?? 0) - (leads[k + 1] ?? 0);
    slots.push(`[${k + 1}:a]apad,atrim=duration=${slot.toFixed(6)}[s${k}]`);
  }
  // Names beside the list, so no path in it needs quoting.
  const list = join(dir, "batches.txt");
  writeFileSync(list, files.map((f) => `file '${f}'`).join("\n"));
  const joined = join(dir, "joined.mkv");
  const mix = `${slots.join(";")};${slots.map((_, k) => `[s${k}]`).join("")}concat=n=${slots.length}:v=0:a=1[a]`;
  await ffmpeg(
    [
      ...["-f", "concat", "-i", list],
      ...(apart
        ? [
            ...files.flatMap((f) => ["-i", join(dir, `${f}.mka`)]),
            ...["-filter_complex", mix, "-map", "0:v", "-map", "[a]", "-c:a", "pcm_f32le"],
            ...["-c:v", "copy"],
          ]
        : ["-c", "copy"]),
      joined,
    ],
    `join ${path}'s clips`,
  );
  // Only the joined file is needed now, which halves the disk this takes.
  for (const f of files.flatMap((f) => [f, `${f}.mka`])) rmSync(join(dir, f), { force: true });
  return joined;
}
