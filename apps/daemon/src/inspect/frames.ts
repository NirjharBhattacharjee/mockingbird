import { copyFileSync, existsSync, readFileSync, renameSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { spawn } from "@mockingbird/motion/children";
import { clock, fineClock } from "../clock.ts";
import { contactSheet, GAP, layout, ffmpeg as piped, STRIP } from "../contact-sheet.ts";
import { requireFile } from "../runtime.ts";
import { overGrey } from "./clear.ts";
import { toSdrFor } from "./hdr.ts";
import { firstOf, heldAt } from "./held.ts";
import { to709, toJpeg } from "./matrix.ts";
import { type Grid, ON_TIME, probe, quoted } from "./probe.ts";
import { stillFolder } from "./still-folder.ts";
import { seekable } from "./stream.ts";

/**
 * Stills this many seconds apart or closer, on 1080p, come from one ffmpeg
 * reading the stretch once; further apart, each still seeks to its time, so
 * a long video isn't decoded end to end (#326). One pass costs the same per
 * second of video at any spacing, and a seek costs per still, so the
 * break-even spacing falls as pictures get bigger: on a 60 s 4K HEVC clip,
 * about 1.2 s (one pass 14.6 s against 18.8 s of seeks at 1 s, 17.7 s
 * against 7.1 s at 2 s); on 1080p, 5 to 8 s. A minute of 1080p at 1 s went
 * from 21.0 s to 0.8 s. `denseLimit` scales this by
 * the picture's pixel count.
 */
export const DENSE = 5;

/** The most stills in a call: a frame apart over a long file would write thousands. A sheet's have to be big enough to read. */
export const MOST = 200;
export const ON_SHEET = 40;

/** The widest spacing, in seconds, at which a `WxH` picture is read in one pass. */
export function denseLimit(size: string): number {
  const [w = 0, h = 0] = size.split("x").map(Number);
  return w * h > 0 ? Math.min(DENSE, (DENSE * 1920 * 1080) / (w * h)) : DENSE;
}

/**
 * Times are asked for to the millisecond, and a .mkv keeps its frames' so: a frame that starts
 * this little after a time is the one meant.
 */
const ROUNDED = 6e-4;

/**
 * What ffmpeg needs to open a picture on `grid` at the frame nearest `t`, as a clip cut there
 * opens on (#1152): half a frame before it.
 */
const seekTo = (grid: Grid, t: number) =>
  Math.max(0, grid.start + (firstOf(grid, { from: t }) - 0.5) / grid.rate);

/**
 * The filters for one pass over a picture on `grid`, opened at `open` seconds, a still every
 * `every` seconds from `from`: each still is the frame nearest its time, the first from half a
 * frame before it, and leaves with its still's number as its timestamp, printed to `list`. A frame's time is
 * its place on the grid: a .mkv's own is rounded, and one-frame steps then repeated some (#969).
 */
export function oncePass(
  every: number,
  list: string,
  { rate, start }: Grid,
  from = 0,
  open = 0,
): string {
  // Half a frame less the hair by which `firstOf` takes the later of two as near.
  const early = (0.5 - 1e-6) / rate;
  const since = (t: string) =>
    `(round((${t}+${open - start})*${rate})/${rate}+${start - from + early})`;
  // ld(0) is the next still's number; each frame stores the one after its own time.
  return [
    `select='gte(${since("t")},ld(0)*${every})*st(0,floor(${since("t")}/${every})+1)'`,
    `setpts='floor(${since("T")}/${every})/TB'`,
    "settb=1",
    "metadata=add:still:1",
    `metadata=print:file=${quoted(list)}`,
  ].join(",");
}

/**
 * How ffmpeg reads the frame on screen at `from`, and every `every` seconds after it for `seconds`,
 * as render shows them (#1169), from a source whose frames aren't on a grid. `held` is when the
 * first one starts, or one before it: `heldFrom` can say that where frames are stored out of
 * order around a gap, so each is picked by its time. One that starts `early` after a time counts.
 */
export function onScreen(from: number, held: number, every = 1, seconds = 1, early = ON_TIME) {
  // A millisecond before it, so a rounding doesn't lose it.
  const open = Math.max(0, held - 1e-3);
  const filters = [
    `tpad=stop_mode=clone:stop_duration=${(from + seconds - Math.min(from, held)).toFixed(6)}`,
    `settb=AVTB,setpts=PTS-STARTPTS-(${(from - held + early).toFixed(6)})/TB`,
    `fps=1000000/${Math.round(every * 1e6)}:start_time=0:round=up`,
  ];
  return { seek: open ? ["-ss", String(open)] : [], filters: filters.join(",") };
}

/** ffmpeg, failing with what it said, but not where there's no frame to make a still of. */
async function ffmpeg(path: string, args: string[]) {
  const proc = spawn(["ffmpeg", "-nostdin", "-loglevel", "error", ...args], { stderr: "pipe" });
  if ((await proc.exited) !== 0) {
    const why = (await new Response(proc.stderr).text()).trim();
    if (why.includes("received no packets")) return; // no frame there: the picture ends before it
    throw new Error(`ffmpeg couldn't read frames from ${path}: ${why}`);
  }
}

/** The JPEGs `stills` on one sheet, `file`, cells in the shape of a `size` picture; returns how many across. */
async function onSheet(stills: { at: number; path: string }[], size: string, file: string) {
  const [vw = 16, vh = 9] = size.split("x").map(Number);
  const { w, h, columns } = layout(stills.length, 1, vw / vh || 16 / 9, STRIP);
  const jpegs = Buffer.concat(stills.map((s) => readFileSync(s.path)));
  const rgb = await piped(
    [
      ...["-f", "image2pipe", "-c:v", "mjpeg", "-i", "-", "-fps_mode", "passthrough"],
      ...["-vf", `scale=${w}:${h}:flags=area,format=rgb24`, "-f", "rawvideo", "-"],
    ],
    jpegs,
  );
  const cell = w * h * 3;
  const cells = stills.map(({ at }, i) => ({ at, rgb: rgb.subarray(i * cell, (i + 1) * cell) }));
  const { width, height, sheet } = contactSheet(cells, columns, w, h, GAP);
  await piped(
    [
      ...["-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${width}x${height}`, "-i", "-"],
      ...["-frames:v", "1", "-q:v", "3", file],
    ],
    sheet,
  );
  return columns;
}

/**
 * Stills from a video, one every `every` seconds, as JPEGs in a new folder (`stillFolder`);
 * from `from` to `to` seconds if given. With `sheet`, one picture of them all too, which
 * `show` is given.
 */
export async function frames(
  path: string,
  every: number,
  {
    from = 0,
    to,
    sheet = false,
    thread,
    show,
  }: {
    from?: number;
    to?: number;
    sheet?: boolean;
    thread?: string;
    show?: (jpeg: string) => void;
  } = {},
): Promise<string> {
  requireFile(path, "File");
  const file = await seekable(path);
  const source = await probe(file);
  if (!source.video) return `${path} has no video, only audio. \`transcribe\` reads it.`;
  const frame = 1 / (source.grid?.rate ?? source.fps);
  // A little under a frame is one rounded down, as 0.033 is at 30 a second.
  if (every < Math.min(0.04, frame * 0.95))
    throw new Error(`every must be at least one frame of ${path}: ${frame.toFixed(4)} s.`);
  // About a frame is exactly one: a step of 0.0167 at 60 a second went past the second frame.
  if (Math.abs(every / frame - 1) < 0.05) every = frame;
  const most = sheet ? ON_SHEET : MOST;
  // Stills from an HDR source as SDR, as render shows it, not flat and grey.
  const as = toSdrFor(source.transfer) ?? to709(source.matrix, false);
  const clear = overGrey(source);
  // A picture has no length: it's one still, at 0 (#898).
  const seconds = source.seconds || (/\.png$/i.test(file) ? 1e-3 : 0);
  // Steady frames end where the picture does, though the sound can go on.
  const over = source.grid ? Math.min(seconds, source.pictureEnd) : seconds;
  const stop = Math.min(to ?? over, over);
  const times: number[] = [];
  for (let i = 0; i < most && from + i * every < stop - ROUNDED; i++) times.push(from + i * every);
  const end = Math.min(stop, from + most * every);
  const early = `No stills from ${from}s: the picture in ${path} ends before it.`;
  if (!times.length)
    throw new Error(
      from >= over && from < seconds
        ? early
        : `No stills from ${from}s: ${path} is ${source.seconds}s.`,
    );
  const dir = stillFolder(thread);
  const name = (i: number) => join(dir, `${String(i + 1).padStart(4, "0")}.jpg`);
  const scale = `${clear?.grey ?? ""}${as ? `${as},` : ""}${toJpeg("'min(1280,iw)'")}`;
  const made: number[] = [];
  let lines: string[] = [];
  try {
    // On screen at a time: in a gap the frame before it (#1169). On a grid it's the next one, which
    // is what a seek finds, or the last one until its own frame is over.
    const on = async (t: number) => {
      const held = await heldAt(file, t, source);
      if (!source.grid) return held ?? t;
      const last = held !== undefined && held < t && t < held + 1 / source.grid.rate - ROUNDED;
      return last ? held : undefined;
    };
    const held = await on(from);
    if (held !== undefined && every <= denseLimit(source.size)) {
      const { seek, filters } = onScreen(from, held, every, end - from, ROUNDED);
      await ffmpeg(path, [
        ...[...seek, ...(clear?.open ?? []), "-i", file, "-vf", `${filters},${scale}`],
        ...["-fps_mode", "passthrough", "-frames:v", String(times.length)],
        ...["-q:v", "5", join(dir, "%04d.jpg")],
      ]);
      made.push(...times.keys());
    } else if (source.grid && every <= denseLimit(source.size)) {
      const open = seekTo(source.grid, from);
      // The frame nearest the last time can start half a frame after `end`. Before the picture
      // starts it's the first one, however far after (#1281).
      const length = Math.max(end, source.grid.start) + frame - open;
      const list = join(dir, "stills.txt");
      // No `-hwaccel auto` here, though the seeks below use it: on 60 s of 4K HEVC it took
      // the pass from 14.1 s to 9.7 s with the same stills, but the cutoff above was
      // measured without it, so adding it means measuring the cutoff again.
      await ffmpeg(path, [
        ...["-ss", String(open), "-t", String(length), ...(clear?.open ?? []), "-i", file],
        ...[
          "-vf",
          `${oncePass(every, list, source.grid, from, open)},${scale}`,
          "-fps_mode",
          "passthrough",
        ],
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
    }
    // Each one by itself: far apart, or shown by the last frame, which the pass above has gone past.
    for (let i = (made.at(-1) ?? -1) + 1; i < times.length; i++) {
      const t = times[i] as number;
      const shown = i ? await on(t) : held;
      const { seek, filters } =
        source.grid && shown === undefined
          ? { seek: ["-ss", String(seekTo(source.grid, t))], filters: "null" }
          : onScreen(t, shown ?? t);
      await ffmpeg(path, [
        ...[...(clear?.open ?? ["-hwaccel", "auto"]), ...seek, "-i", file],
        ...["-frames:v", "1", "-vf", `${filters},${scale}`, name(i)],
      ]);
      // A time in the last moments, after the final frame, gives no still, nor does one after it.
      if (!existsSync(name(i))) break;
      made.push(i);
    }
    if (!made.length) throw new Error(early);
    // Whole seconds where every still is on one; else to the hundredth, or two read the same.
    const whole = Number.isInteger(every) && Number.isInteger(from);
    const label = (i: number) => {
      const ms = Math.round((times[i] as number) * 1000);
      // A frame or so apart, to the thousandth.
      if (every < 0.05) return `${clock(ms)}.${String(ms % 1000).padStart(3, "0")}`;
      return whole ? clock(ms) : fineClock(ms);
    };
    lines = made.map((i) => `[${label(i)}] ${name(i)}`);
    if (sheet) {
      const file = join(dir, "sheet.jpg");
      const stills = made.map((i) => ({ at: times[i] as number, path: name(i) }));
      const across = await onSheet(stills, source.size, file);
      show?.(file);
      const [first, last] = [made[0] as number, made.at(-1) as number];
      lines = [
        `${file}: ${made.length} stills from ${label(first)} to ${label(last)}, ${Number(every.toFixed(4))} s apart, ${across} across, left to right and down, each with its time under it.`,
        `Each at full size: ${name(first)} to ${basename(name(last))}.`,
      ];
    }
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
  if (stop - end > ROUNDED) {
    // To the millionth: a millisecond is enough to miss a frame by.
    const rest = Number(end.toFixed(6));
    lines.push(
      `${made.length} stills; a call reads at most ${most} times, so call again with from: ${rest} for the rest.`,
    );
  }
  if (clear) lines.push("This file can be see-through: any clear part is drawn mid grey here.");
  else if (source.alpha)
    lines.push(
      "This file is see-through in places, but this ffmpeg has no libvpx to read that, so it's drawn solid here.",
    );
  return lines.join("\n");
}
