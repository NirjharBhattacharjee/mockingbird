import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { spawn } from "@mockingbird/motion/children";
import { clock, fineClock } from "../clock.ts";
import { contactSheet, GAP, layout, ffmpeg as piped, STRIP } from "../contact-sheet.ts";
import { requireFile } from "../runtime.ts";
import { overGrey } from "./clear.ts";
import { toSdrFor } from "./hdr.ts";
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

/** The most stills in a call: a frame apart over a long file would write thousands. A sheet's have to be big enough to read. */
export const MOST = 200;
export const ON_SHEET = 40;

/** The widest spacing, in seconds, at which a `WxH` picture is read in one pass. */
export function denseLimit(size: string): number {
  const [w = 0, h = 0] = size.split("x").map(Number);
  return w * h > 0 ? Math.min(DENSE, (DENSE * 1920 * 1080) / (w * h)) : DENSE;
}

/**
 * The filters for one pass from `-ss from`, a still every `every` seconds:
 * each still is the first frame at or past its time, as a seek to it gives,
 * and leaves with its still's number as its timestamp, printed to `list`.
 */
export function oncePass(every: number, list: string): string {
  // ld(0) is the next still's number; each frame stores the one after its own time.
  const next = `floor((t+1e-6)/${every})+1`;
  return [
    `select='gte(t,ld(0)*${every}-1e-6)*st(0,${next})'`,
    `setpts='floor((T+1e-6)/${every})/TB'`,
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

/** How long the stills of a thread's earlier calls are kept: the newest calls', and the last hour's. */
const [CALLS, RECENT_MS] = [10, 3_600_000];

/**
 * A new folder for a call's stills: in `thread`'s `.stills/`, a hidden folder that no version
 * holds and the page never lists, or the system's temp folder outside a thread.
 */
function newFolder(thread?: string): string {
  const top = thread && join(thread, ".stills");
  // A link there would lead the stills, and what's cleared away, somewhere else.
  if (!top || !existsSync(thread) || lstatSync(top, { throwIfNoEntry: false })?.isSymbolicLink())
    return mkdtempSync(join(tmpdir(), "mockingbird-frames-"));
  mkdirSync(top, { recursive: true });
  const old = readdirSync(top, { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name.startsWith("frames-"))
    .map((e) => ({
      path: join(top, e.name),
      at: statSync(join(top, e.name), { throwIfNoEntry: false })?.mtimeMs ?? 0,
    }))
    .sort((a, b) => b.at - a.at);
  for (const { path, at } of old.slice(CALLS - 1))
    if (Date.now() - at > RECENT_MS) rmSync(path, { recursive: true, force: true });
  return mkdtempSync(join(top, "frames-"));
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
 * Stills from a video, one every `every` seconds, as JPEGs in a new folder (`newFolder`);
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
  const frame = 1 / source.fps;
  // A little under a frame is one rounded down, as 0.033 is at 30 a second.
  if (every < Math.min(0.04, frame * 0.95))
    throw new Error(`every must be at least one frame of ${path}: ${frame.toFixed(4)} s.`);
  const most = sheet ? ON_SHEET : MOST;
  // Stills from an HDR source as SDR, as render shows it, not flat and grey.
  const sdr = toSdrFor(source.transfer);
  const clear = overGrey(source);
  const stop = Math.min(to ?? source.seconds, source.seconds);
  const times: number[] = [];
  for (let i = 0; i < most && from + i * every < stop; i++) times.push(from + i * every);
  const end = Math.min(stop, from + most * every);
  if (!times.length) throw new Error(`No stills from ${from}s: ${path} is ${source.seconds}s.`);
  const dir = newFolder(thread);
  const name = (i: number) => join(dir, `${String(i + 1).padStart(4, "0")}.jpg`);
  const scale = `${clear?.grey ?? ""}${sdr ? `${sdr},` : ""}scale='min(1280,iw)':-2`;
  const made: number[] = [];
  try {
    // On screen at a time: in a gap the frame before it, unless every frame is on a grid (#1169).
    const on = (t: number) =>
      source.grid ? undefined : heldFrom(file, t, source.zero).then((held) => held ?? t);
    const held = await on(from);
    if (held !== undefined && every <= denseLimit(source.size)) {
      const { seek, filters } = onScreen(from, held, every, end - from);
      await ffmpeg(path, [
        ...[...seek, ...(clear?.open ?? []), "-i", file, "-vf", `${filters},${scale}`],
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
        ...["-ss", String(from), "-t", String(end - from), ...(clear?.open ?? []), "-i", file],
        ...["-vf", `${oncePass(every, list)},${scale}`, "-fps_mode", "passthrough"],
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
          shown === undefined ? { seek: ["-ss", String(t)], filters: "null" } : onScreen(t, shown);
        await ffmpeg(path, [
          ...[...(clear?.open ?? ["-hwaccel", "auto"]), ...seek, "-i", file],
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
  const whole = Number.isInteger(every) && Number.isInteger(from);
  const label = (i: number) => {
    const ms = Math.round((times[i] as number) * 1000);
    // A frame or so apart, to the thousandth.
    if (every < 0.05) return `${clock(ms)}.${String(ms % 1000).padStart(3, "0")}`;
    return whole ? clock(ms) : fineClock(ms);
  };
  let lines = made.map((i) => `[${label(i)}] ${name(i)}`);
  if (sheet && made.length) {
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
  if (end < stop) {
    const rest = Math.round(end * 1000) / 1000;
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
