import { copyFileSync, existsSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "@mockingbird/motion/children";
import { clock, fineClock } from "../clock.ts";
import { requireFile } from "../runtime.ts";
import { toSdrFor } from "./hdr.ts";
import { EARLY, firstOf } from "./held.ts";
import { heldFrom, ON_TIME, probe, quoted } from "./probe.ts";
import { seekable } from "./stream.ts";

/**
 * Stills this many seconds apart or closer, on 1080p, come from one ffmpeg
 * reading the stretch once; further apart, each still seeks to its time, so
 * a long video isn't decoded end to end (#326). One pass costs the same per
 * second of video at any spacing, and a seek costs per still, so the
 * break-even spacing falls as pictures get bigger: on a 60 s 4K HEVC clip,
 * about 1.2 s (one pass 14.6 s against 18.8 s of seeks at 1 s, 17.7 s
 * against 7.1 s at 2 s); on 1080p, 5 to 8 s. `denseLimit` scales this by
 * the picture's pixel count.
 */
export const DENSE = 5;

/** The most stills in a call: 0.04 s apart over a long file would write thousands. */
export const MOST = 200;

/** The widest spacing, in seconds, at which a `WxH` picture is read in one pass. */
export function denseLimit(size: string): number {
  const [w = 0, h = 0] = size.split("x").map(Number);
  return w * h > 0 ? Math.min(DENSE, (DENSE * 1920 * 1080) / (w * h)) : DENSE;
}

/**
 * The filters for one pass from `-ss from`, a still every `every` seconds:
 * each still is the first frame at or past its time, as a seek to it gives,
 * or up to `early` seconds before it, and leaves with its still's number as
 * its timestamp, printed to `list`.
 */
export function oncePass(every: number, list: string, early = 0): string {
  const past = Number((early + 1e-6).toFixed(6));
  // ld(0) is the next still's number; each frame stores the one after its own time.
  const next = `floor((t+${past})/${every})+1`;
  return [
    `select='gte(t,ld(0)*${every}-${past})*st(0,${next})'`,
    `setpts='floor((T+${past})/${every})/TB'`,
    "settb=1",
    "metadata=add:still:1",
    `metadata=print:file=${quoted(list)}`,
  ].join(",");
}

/**
 * How ffmpeg reads the frame on screen at `from`, and every `every` seconds after it for `seconds`,
 * as render shows them (#1169), from a source whose frames aren't on a grid. `held` is when the
 * first one starts, or one before it: `heldFrom` can say that where frames are stored out of
 * order around a gap, so each is picked by its time.
 */
export function onScreen(from: number, held: number, every = 1, seconds = 1) {
  // A millisecond before it, so a rounding doesn't lose it.
  const open = Math.max(0, held - 1e-3);
  const filters = [
    `tpad=stop_mode=clone:stop_duration=${(from + seconds - Math.min(from, held)).toFixed(6)}`,
    `settb=AVTB,setpts=PTS-STARTPTS-(${(from - held + ON_TIME).toFixed(6)})/TB`,
    `fps=1000000/${Math.round(every * 1e6)}:start_time=0:round=up`,
  ];
  return { seek: open ? ["-ss", String(open)] : [], filters: filters.join(",") };
}

/** ffmpeg, failing with what it said. */
async function ffmpeg(path: string, args: string[]) {
  const proc = spawn(["ffmpeg", "-nostdin", "-loglevel", "error", ...args], { stderr: "pipe" });
  if ((await proc.exited) !== 0) {
    const why = (await new Response(proc.stderr).text()).trim();
    throw new Error(`ffmpeg couldn't read frames from ${path}: ${why}`);
  }
}

/**
 * Stills from a video, one every `every` seconds, as JPEGs in a new temp
 * folder; from `from` to `to` seconds if given.
 */
export async function frames(
  path: string,
  every: number,
  { from = 0, to }: { from?: number; to?: number } = {},
): Promise<string> {
  requireFile(path, "File");
  const file = await seekable(path);
  const source = await probe(file);
  if (!source.video) return `${path} has no video, only audio. \`transcribe\` reads it.`;
  // Stills from an HDR source as SDR, as render shows it, not flat and grey.
  const sdr = toSdrFor(source.transfer);
  // A picture has no length: it's one still, at 0 (#898).
  const seconds = source.seconds || (/\.png$/i.test(file) ? 1e-3 : 0);
  const stop = Math.min(to ?? seconds, seconds);
  const times: number[] = [];
  for (let i = 0; i < MOST && from + i * every < stop; i++) times.push(from + i * every);
  const end = Math.min(stop, from + MOST * every);
  if (!times.length) throw new Error(`No stills from ${from}s: ${path} is ${source.seconds}s.`);
  const dir = mkdtempSync(join(tmpdir(), "mockingbird-frames-"));
  const name = (i: number) => join(dir, `${String(i + 1).padStart(4, "0")}.jpg`);
  const scale = `${sdr ? `${sdr},` : ""}scale='min(1280,iw)':-2`;
  const made: number[] = [];
  try {
    // On screen at a time: in a gap the frame before it, unless every frame is on a grid (#1169).
    const on = (t: number) =>
      source.grid ? undefined : heldFrom(file, t, source.zero).then((held) => held ?? t);
    const held = await on(from);
    // On a grid, the frame nearest a time, as a clip cut there opens on (#1152).
    const { grid } = source;
    const nearest = (t: number) => (grid ? grid.start + firstOf(grid, { from: t }) / grid.rate : t);
    const open = Math.max(0, grid ? nearest(from) - EARLY : from);
    // The nearest to the last time can be half a frame after `end`.
    const last = grid ? end + 0.5 / grid.rate + EARLY : end;
    // From that frame, the one nearest each time is the first from half a frame before it.
    const early = grid ? Math.max(0, 0.5 / grid.rate - (from - nearest(from)) - 3e-6) : 0;
    // On its place to the microsecond: a Matroska file's times are rounded to the millisecond.
    const placed = grid
      ? `settb=AVTB,setpts='round((PTS-STARTPTS)*TB*${grid.rate})/${grid.rate}/TB',`
      : "";
    if (held !== undefined && every <= denseLimit(source.size)) {
      const { seek, filters } = onScreen(from, held, every, end - from);
      await ffmpeg(path, [
        ...[...seek, "-i", file, "-vf", `${filters},${scale}`],
        ...["-fps_mode", "passthrough", "-frames:v", String(times.length)],
        ...["-q:v", "5", join(dir, "%04d.jpg")],
      ]);
      made.push(...times.keys());
    } else if (every <= denseLimit(source.size)) {
      const list = join(dir, "stills.txt");
      // No `-hwaccel auto` here, though the seeks below use it: on 60 s of 4K HEVC it took
      // the pass from 14.1 s to 9.7 s with the same stills, but the cutoff above was
      // measured without it, so adding it means measuring the cutoff again.
      await ffmpeg(path, [
        ...["-ss", String(open), "-t", String(last - open), "-i", file],
        ...["-vf", `${placed}${oncePass(every, list, early)},${scale}`, "-fps_mode", "passthrough"],
        // A fixed quality, what a seek's still gets from HD footage: left to itself,
        // the encoder lowers it still by still (55 KB to 19 KB over ten).
        ...["-q:v", "5", join(dir, "pass-%d.jpg")],
      ]);
      const numbers = existsSync(list)
        ? [...readFileSync(list, "utf8").matchAll(/ pts:(\d+)/g)].map((m) => Number(m[1]))
        : [];
      numbers.forEach((n, i) => {
        const still = join(dir, `pass-${i + 1}.jpg`);
        // A gap in the frames (a variable-rate recording) holds the stills
        // before it, as each one's seek would land on this same frame.
        for (let k = (made.at(-1) ?? -1) + 1; k < Math.min(n, times.length); k++) {
          copyFileSync(still, name(k));
          made.push(k);
        }
        // ffmpeg can number a still past the last time asked for: it isn't one.
        if (n < times.length) {
          renameSync(still, name(n));
          made.push(n);
        } else rmSync(still);
      });
      rmSync(list, { force: true });
    } else {
      for (const [i, t] of times.entries()) {
        const shown = i ? await on(t) : held;
        const { seek, filters } =
          shown === undefined
            ? { seek: ["-ss", String(Math.max(0, nearest(t) - EARLY))], filters: "null" }
            : onScreen(t, shown);
        await ffmpeg(path, [
          ...["-hwaccel", "auto", ...seek, "-i", file],
          ...["-frames:v", "1", "-vf", `${filters},${scale}`, name(i)],
        ]);
        // A time in the last moments, after the final frame, gives no still.
        if (existsSync(name(i))) made.push(i);
      }
    }
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
  // Whole seconds where every still is on one; else to the hundredth, or two read the same.
  const label = Number.isInteger(every) && Number.isInteger(from) ? clock : fineClock;
  const lines = made.map((i) => `[${label(Math.round((times[i] as number) * 1000))}] ${name(i)}`);
  if (end < stop) {
    const rest = Math.round(end * 1000) / 1000;
    lines.push(
      `${made.length} stills; a call reads at most ${MOST} times, so call again with from: ${rest} for the rest.`,
    );
  }
  return lines.join("\n");
}
