import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { png, rgbaSize, rowsOf } from "../png.ts";
import { frameAt, onFrames } from "./camera.ts";

/** Caption pictures shown one after another, as one input for ffmpeg, over `start` to `end` with their top `top` pixels down. */
export type CaptionTrack = { start: number; end: number; top: number; file: string };

type Shown = { start: number; end: number; image: string };

/**
 * `cues` as tracks of frames, [from, to, image]: one track unless cues
 * overlap, and then as many as are ever on screen at once, a later cue above
 * an earlier one. A cue can change track while it shows, since its picture
 * lands in the same place on each.
 */
export function tracks(cues: Shown[], fps: number): [number, number, string][][] {
  const spans = cues
    .map((c) => ({
      from: Math.max(0, frameAt(c.start, fps)),
      to: frameAt(c.end, fps),
      image: c.image,
    }))
    .filter((c) => c.to > c.from);
  const edges = [...new Set(spans.flatMap((s) => [s.from, s.to]))].sort((a, b) => a - b);
  const starting = new Map<number, number[]>();
  for (const [i, s] of spans.entries()) starting.set(s.from, [...(starting.get(s.from) ?? []), i]);
  const out: [number, number, string][][] = [];
  let on: number[] = [];
  for (const [e, from] of edges.entries()) {
    const to = edges[e + 1];
    if (to === undefined) break;
    on = [...on.filter((i) => (spans[i]?.to ?? 0) > from), ...(starting.get(from) ?? [])].sort(
      (a, b) => a - b,
    );
    for (const [n, i] of on.entries()) {
      const image = spans[i]?.image as string;
      out[n] ??= [];
      const track = out[n];
      const last = track.at(-1);
      if (last && last[1] === from && last[2] === image) last[1] = to;
      else track.push([from, to, image]);
    }
  }
  return out;
}

/**
 * The caption pictures of `cues` for ffmpeg, each track one list its concat
 * demuxer plays, written into `dir`. A picture as an input of its own costs a
 * decoder and its threads, and about 450 of them ran out (#864). They're
 * padded with clear rows to one height, `y` of the picture's `height` down as
 * each would land alone: a new size mid-list resets the filters, and the wrong
 * caption shows. A clear picture fills the gaps and ends the list.
 */
export function captionTracks(
  cues: Shown[],
  { dir, fps, height, y }: { dir: string; fps: number; height: number; y: number },
): CaptionTrack[] {
  const laid = tracks(cues, fps);
  const images = [...new Set(laid.flatMap((t) => t.map(([, , image]) => image)))];
  const boxes = images.map((image) => {
    const { width, height: tall } = rgbaSize(readFileSync(image), image);
    // Where overlay puts it: whole pixels, then an even row, for yuv420p.
    return { image, width, tall, top: Math.trunc(height * y - tall / 2) & ~1 };
  });
  const top = Math.min(...boxes.map((b) => b.top));
  const tall = Math.max(...boxes.map((b) => b.top + b.tall)) - top;
  const padded = new Map<string, string>();
  for (const [i, b] of boxes.entries()) {
    const file = join(dir, `line-${i}.png`);
    const stride = b.width * 4 + 1;
    const rows = Buffer.alloc(stride * tall);
    rows.set(rowsOf(readFileSync(b.image)), stride * (b.top - top));
    writeFileSync(file, png({ width: b.width, height: tall, alpha: true }, rows, 1));
    padded.set(b.image, file);
  }
  const clear = join(dir, "line-clear.png");
  const width = boxes[0]?.width ?? 0;
  if (width)
    writeFileSync(
      clear,
      png({ width, height: tall, alpha: true }, Buffer.alloc((width * 4 + 1) * tall)),
    );
  return laid.map((track, n) => {
    // Half a frame before each frame, as every layer's edge is, in the milliseconds below.
    const at = (f: number) =>
      Math.max(0, Math.round(onFrames({ start: f / fps, end: 0 }, fps).start * 1000));
    const entries: [string, number, number][] = [];
    let now = 0;
    for (const [from, to, image] of track) {
      if (from > now) entries.push([clear, now, from]);
      entries.push([padded.get(image) as string, from, to]);
      now = to;
    }
    entries.push([clear, now, now + 1]);
    const file = join(dir, `captions-${n}.txt`);
    // At its own 25 a second a picture's times would snap to 40 ms.
    const list = entries.flatMap(([image, from, to]) => [
      `file '${image.replaceAll("'", "'\\''")}'`,
      "option framerate 1000",
      `duration ${((at(to) - at(from)) / 1000).toFixed(3)}`,
    ]);
    writeFileSync(file, `ffconcat version 1.0\n${list.join("\n")}\n`);
    return { start: (track[0]?.[0] ?? 0) / fps, end: now / fps, top, file };
  });
}

/** ffmpeg's inputs for `tracks`. */
export const trackInputs = (tracks: CaptionTrack[]) =>
  tracks.flatMap((t) => ["-f", "concat", "-safe", "0", "-i", t.file]);
