/**
 * Subject masks (#260): a grey video of a clip's stretch of its source, white
 * where MODNet sees the person, for a mask with `shape: "subject"`. Made
 * before the render and kept in the cache, keyed by the source (path, mtime,
 * bytes), the stretch, the frame rate and the model, so a second render reuses it.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, renameSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { matteSize, SubjectMatte } from "@mockingbird/matte";
import { alsoMoving, removeFile, spawn } from "@mockingbird/motion/children";
import { hit, isCached } from "../install/cache.ts";
import { MODNET_FILE } from "../install/download.ts";
import type { Effect } from "./catalog.ts";
import type { Mask } from "./masks.ts";

export type MaskJob = {
  path: string;
  from: number;
  to: number;
  /** The source's picture as played, `WxH`, and its frame rate. */
  size: string;
  fps: number;
  /** Filters before the matte: HDR to SDR, square pixels. */
  prefix: string;
  home: string;
};

let loaded: { model: string; matte: Promise<SubjectMatte> } | undefined;

export const isSubject = (e: Effect) => (e.mask as Mask | undefined)?.shape === "subject";

/** For a sound-only pass, which needs no matte: the effect stays for its sound (reverse). */
export const unmaskSubjects = (effects?: Effect[]) =>
  effects?.map((e) => (isSubject(e) ? { ...e, mask: undefined } : e));

/** The frames a mask should have; ffmpeg can give one more or less. */
export const framesOf = (job: MaskJob) => Math.max(1, Math.round((job.to - job.from) * job.fps));

/** Where a job's mask is cached. */
export function maskFile(job: MaskJob): string {
  const path = resolve(job.path);
  const stat = statSync(path);
  // The filters before the matte are in the key too: a changed HDR conversion makes a new mask.
  const key = createHash("sha256")
    .update(
      [
        path,
        // An MPEG-TS's copy, whose time is when it was last used (#900).
        isCached(path) ? 0 : stat.mtimeMs,
        stat.size,
        job.from,
        job.to,
        job.size,
        job.fps,
        job.prefix,
        MODNET_FILE.sha256,
      ].join("|"),
    )
    .digest("hex")
    .slice(0, 16);
  return join(job.home, "cache", "masks", `${key}.mkv`);
}

/** Makes `job`'s mask in `file` if it isn't cached, telling `progress` how far it is, 0 to 1. Logs its speed. */
export async function subjectMask(
  job: MaskJob,
  file: string,
  log: (m: string) => void,
  progress?: (fraction: number) => void,
): Promise<void> {
  // A cached mask needs no model.
  if (hit(file)) return;
  const path = resolve(job.path);
  const model = join(job.home, "models", MODNET_FILE.file);
  if (!existsSync(model)) {
    throw new Error(
      "A subject mask needs MODNet: run `mockingbird models pull modnet` (26 MB), then try again.",
    );
  }
  mkdirSync(dirname(file), { recursive: true });
  if (loaded?.model !== model) {
    // A load that failed isn't kept: pulling the model again and re-rendering works.
    const matte = SubjectMatte.load(model).catch((error) => {
      loaded = undefined;
      throw error;
    });
    loaded = { model, matte };
  }
  const matte = await loaded.matte;

  const [w = 1, h = 1] = job.size.split("x").map(Number);
  const { width, height } = matteSize(w, h);
  const part = `${file}.${process.pid}-${Date.now()}.part.mkv`;
  const started = performance.now();
  const decode = spawn(
    [
      ...["ffmpeg", "-nostdin", "-loglevel", "error"],
      ...["-ss", String(job.from), "-t", String(job.to - job.from), "-i", path, "-map", "0:v:0"],
      // At the rate the encoder labels it, so a variable-rate phone clip doesn't drift.
      ...["-vf", `${job.prefix}fps=${job.fps},scale=${width}:${height},format=rgb24`],
      ...["-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
    ],
    { stdout: "pipe", stderr: "pipe" },
  );
  const encode = spawn(
    [
      ...["ffmpeg", "-nostdin", "-loglevel", "error", "-y"],
      ...["-f", "rawvideo", "-pix_fmt", "gray", "-s", `${width}x${height}`, "-r", String(job.fps)],
      ...["-i", "-", "-c:v", "ffv1", part],
    ],
    { stdin: "pipe", stderr: "pipe" },
  );
  const frame = new Uint8Array(width * height * 3);
  let filled = 0;
  let frames = 0;
  const expected = framesOf(job);
  // Both wait on the matte through their pipes, so the frames matted count too.
  for (const proc of [decode, encode]) alsoMoving(proc, () => frames);
  try {
    for await (const chunk of decode.stdout) {
      let at = 0;
      while (at < chunk.length) {
        const n = Math.min(frame.length - filled, chunk.length - at);
        frame.set(chunk.subarray(at, at + n), filled);
        filled += n;
        at += n;
        // ponytail: every frame through MODNet, about 250 ms each on an M3's CPU;
        // matte every other frame and let the mask hold if long clips need it faster.
        if (filled === frame.length) {
          // Awaited, so an encoder killed by a cancel fails here and not as an unhandled rejection.
          await encode.stdin.write(await matte.matte(frame, width, height));
          filled = 0;
          frames++;
          progress?.(Math.min(1, frames / expected));
        }
      }
    }
    await encode.stdin.end();
    const [dc, ec] = await Promise.all([decode.exited, encode.exited]);
    if (dc !== 0 || ec !== 0 || !frames) {
      const why = `${await new Response(decode.stderr).text()}${await new Response(encode.stderr).text()}`;
      throw new Error(`couldn't make a subject mask of ${path}: ${why.trim() || "no frames"}`);
    }
    renameSync(part, file);
    progress?.(1);
  } catch (error) {
    // SIGKILL: an ffmpeg blocked on a pipe doesn't act on SIGTERM.
    decode.kill("SIGKILL");
    encode.kill("SIGKILL");
    // Windows won't remove a file a program still has open (#1093).
    const ends = await Promise.allSettled([decode.exited, encode.exited]);
    await removeFile(part);
    // Why it hung, over the broken pipe that came of ending it.
    throw ends.find((end) => end.status === "rejected")?.reason ?? error;
  }
  const s = (performance.now() - started) / 1000;
  log(`subject mask: ${frames} frames of ${job.path} at ${width}x${height} in ${s.toFixed(1)} s`);
}
