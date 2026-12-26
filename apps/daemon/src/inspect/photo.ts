import { randomUUID } from "node:crypto";
import { closeSync, openSync, readFileSync, readSync, renameSync } from "node:fs";
import { basename } from "node:path";
import { callSignal, removeFile, spawn } from "@mockingbird/motion/children";
import { toSdrFor, transferOf } from "./hdr.ts";

/**
 * Photos read through a PNG of them (#898). A HEIC or AVIF is a video's file to ffmpeg: a phone's
 * is a grid of tiles no filter takes, `-loop` doesn't repeat one, and its colours can be wider than
 * a video's. A GIF of one frame isn't repeated either. `seekable` and `asPng` keep the PNGs.
 */

/** The first `most` bytes of `path`; none of a file that's not there or not readable: whoever opens it next says so. */
export function head(path: string, most: number): Buffer {
  const start = Buffer.alloc(most);
  try {
    const fd = openSync(path, "r");
    try {
      return start.subarray(0, readSync(fd, start, 0, most, 0));
    } finally {
      closeSync(fd);
    }
  } catch {
    return start.subarray(0, 0);
  }
}

/** What the user reads for a drawing, `name`, that can't be shown, or undefined for any other file. */
export const notDrawn = (name: string) =>
  /\.svg$/i.test(name)
    ? `mockingbird can't put ${name} in a video, because it's a drawing (SVG). Save it as a PNG and add that.`
    : undefined;

/** Whether `path` is a HEIC or AVIF photo, by what it says it is, or else by its name. A moving one (`avis`, `hevc`) is a video. */
export function isHeif(path: string): boolean {
  const start = head(path, 12).toString("latin1");
  if (start.slice(4, 8) === "ftyp") return /^(hei[cxms]|mif1|avif)$/.test(start.slice(8));
  // A JPEG or a PNG under a phone's name for its photos.
  return start !== "" && /\.(hei[cf]|avif)$/i.test(path);
}

/** Whether `path` is read through a PNG: a HEIC, an AVIF, or a GIF of one frame. An animated GIF is a video. */
export async function isPhoto(path: string): Promise<boolean> {
  if (isHeif(path)) return true;
  if (!head(path, 4).equals(Buffer.from("GIF8"))) return false;
  const out = await ask([
    ...["-count_packets", "-read_intervals", "%+#2", "-show_entries", "stream=nb_read_packets"],
    ...["-of", "csv=p=0", path],
  ]);
  return Number.parseInt(out, 10) === 1;
}

/** The readers a photo may use: its own, or a plain picture's under a photo's name. */
const READ = [
  ...["-protocol_whitelist", "file"],
  ...["-format_whitelist", "mov,gif,png_pipe,jpeg_pipe,webp_pipe,bmp_pipe,tiff_pipe"],
];

/** What ffprobe says of a file, or "". */
async function ask(args: string[]): Promise<string> {
  const proc = spawn(["ffprobe", "-v", "error", ...READ, ...args], { stderr: "ignore" });
  const out = await new Response(proc.stdout).text();
  return (await proc.exited) === 0 ? out.trim() : "";
}

/** The part of a HEIC or AVIF that says what's in it, as latin1 text; "" of any other file. */
function meta(path: string): string {
  const all = readFileSync(path);
  for (let at = 0; at + 8 <= all.length; ) {
    const long = all.readUInt32BE(at) === 1 && at + 16 <= all.length;
    const size = long ? Number(all.readBigUInt64BE(at + 8)) : all.readUInt32BE(at);
    if (all.toString("latin1", at + 4, at + 8) === "meta")
      return all.toString("latin1", at, at + (size || all.length));
    if (size < 8) break; // 0 runs to the end of the file
    at += size;
  }
  return "";
}

/** The boxes in `b`, each with its type. One that says it runs past the end stops there. */
function boxes(b: Buffer): [type: string, body: Buffer][] {
  const found: [string, Buffer][] = [];
  for (let at = 0; at + 8 <= b.length; ) {
    const size = b.readUInt32BE(at);
    if (size < 8) break;
    found.push([b.toString("latin1", at + 4, at + 8), b.subarray(at + 8, at + size)]);
    at += size;
  }
  return found;
}

/**
 * The width and height the file gives its picture (#1264): the primary item's `ispe`, or its `clap`
 * if it's cropped, found through `pitm` and `ipma`. A tile can be taller or wider than the whole.
 * Undefined if `said`, the file's `meta`, doesn't say: a broken or cut-off one, say.
 */
function primary(said: string): [number, number] | undefined {
  const meta = Buffer.from(said, "latin1");
  // Its own header, 8 bytes or 16, then 4 of version and flags.
  if (meta.length < 16) return;
  const inside = boxes(meta.subarray(meta.readUInt32BE(0) === 1 ? 20 : 12));
  const of = (list: typeof inside, type: string) => list.find(([t]) => t === type)?.[1];
  const pitm = of(inside, "pitm");
  const iprp = boxes(of(inside, "iprp") ?? Buffer.alloc(0));
  const [ipco, ipma] = [of(iprp, "ipco"), of(iprp, "ipma")];
  if (!pitm || !ipco || !ipma || pitm.length < 6 || ipma.length < 8) return;
  const id = pitm[0] && pitm.length >= 8 ? pitm.readUInt32BE(4) : pitm.readUInt16BE(4);
  const [idBytes, each] = [ipma[0] ? 4 : 2, (ipma[3] ?? 0) & 1 ? 2 : 1];
  const properties = boxes(ipco);
  for (let at = 8, left = ipma.readUInt32BE(4); left > 0; left--) {
    if (at + idBytes + 1 > ipma.length) return;
    const item = ipma.readUIntBE(at, idBytes);
    const count = ipma[at + idBytes] as number;
    at += idBytes + 1;
    if (at + count * each > ipma.length) return;
    if (item === id) {
      // Counted from 1, after a bit that says whether a reader must know it.
      const mine = Array.from({ length: count }, (_, i) => {
        const n = ipma.readUIntBE(at + i * each, each) & (each === 2 ? 0x7fff : 0x7f);
        return properties[n - 1];
      });
      const [clap, ispe] = ["clap", "ispe"].map((type) => mine.find((p) => p?.[0] === type)?.[1]);
      if (clap && clap.length >= 16) {
        const part = (i: number) => Math.floor(clap.readUInt32BE(i) / clap.readUInt32BE(i + 4));
        return [part(0), part(8)];
      }
      return ispe && ispe.length >= 12 ? [ispe.readUInt32BE(4), ispe.readUInt32BE(8)] : undefined;
    }
    at += count * each;
  }
}

/**
 * Whether a read of `w`x`h` is less than the whole picture `said` gives, turned or not. An ffmpeg
 * that leaves off the last row or column of an odd size still has it whole.
 */
function partOnly(said: string, w: number, h: number): boolean {
  // A PNG or a JPEG under a photo's name has no `meta`, and a GIF none to read.
  if (!said) return false;
  const size = primary(said);
  // A HEIC or an AVIF that doesn't say is broken, and ffmpeg can give one tile of it.
  if (!size) return true;
  const [W, H] = size;
  return !((w + 1 >= W && h + 1 >= H) || (w + 1 >= H && h + 1 >= W));
}

/**
 * Display P3, a phone's wide colour, to a video's (sRGB's), as a photo viewer shows it. Both have
 * the same white and curve, so it's one matrix in light. Colours no video has are clipped.
 */
const FROM_P3 = (() => {
  const each = (f: string) => `lutrgb=r='${f}':g='${f}':b='${f}'`;
  const v = "val/maxval";
  return [
    "format=gbrp16le",
    each(`maxval*if(lte(${v},0.04045),${v}/12.92,pow((${v}+0.055)/1.055,2.4))`),
    "colorchannelmixer=rr=1.2249:rg=-0.2249:gr=-0.0421:gg=1.0421:br=-0.0196:bg=-0.0786:bb=1.0983",
    each(`maxval*if(lte(${v},0.0031308),${v}*12.92,1.055*pow(${v},1/2.4)-0.055)`),
  ].join(",");
})();

/** What a photo still needs once ffmpeg has put it together: its colours made a video's, and the stream its clear parts are in. */
async function needs(path: string, said: string): Promise<{ colour?: string; clear?: string }> {
  if (!said) return {};
  type Of = Record<"pix_fmt" | "color_transfer" | "color_primaries", string | undefined> &
    Record<"index" | "width" | "height", number>;
  const out = await ask([
    ...["-show_entries", "stream=index,width,height,pix_fmt,color_transfer,color_primaries"],
    ...["-of", "json", path],
  ]);
  const streams: Of[] = out ? (JSON.parse(out).streams ?? []) : [];
  const [first, other] = streams;
  // The profile's name is in UTF-16.
  const primaries =
    first?.color_primaries !== "bt2020" && said.replaceAll("\0", "").includes("Display P3")
      ? "smpte432"
      : first?.color_primaries;
  const hdr = toSdrFor(transferOf(first?.color_transfer, primaries));
  const clearSaid = /auxiliary:alpha|auxid:1/.test(said);
  const sameSize = (s: Partial<Of> | undefined) =>
    s?.width === first?.width && s?.height === first?.height;
  const clear =
    streams.length === 2 && clearSaid && other?.pix_fmt?.startsWith("gray") && sameSize(other)
      ? `${other?.index}`
      : clearSaid
        ? await clearTiles(path)
        : undefined;
  if (clearSaid && clear === undefined) {
    throw new Unread(
      `This computer's ffmpeg can't read the clear parts of ${basename(path)}. Save it as a PNG and use that.`,
    );
  }
  return {
    ...((hdr || primaries === "smpte432") && { colour: hdr ?? FROM_P3 }),
    ...(clear !== undefined && { clear }),
  };
}

/**
 * The stream group that holds a tiled photo's clear parts (#1241): macOS writes a second grid of
 * gray tiles the picture's size. Undefined if there's none, or ffprobe is too old to list groups.
 */
async function clearTiles(path: string): Promise<string | undefined> {
  type Group = {
    components?: { width: number; height: number }[];
    streams?: { pix_fmt?: string }[];
  };
  const out = await ask(["-show_stream_groups", "-of", "json", path]);
  const [colour, ...others]: Group[] = out ? (JSON.parse(out).stream_groups ?? []) : [];
  const size = (g?: Group) => `${g?.components?.[0]?.width}x${g?.components?.[0]?.height}`;
  const at = others.findIndex(
    (g) => size(g) === size(colour) && g.streams?.[0]?.pix_fmt?.startsWith("gray"),
  );
  return at < 0 ? undefined : `g:${at + 1}`;
}

/**
 * Each colour divided by how solid its pixel is. ffmpeg's `unpremultiply` does nothing here since
 * it began tracking a frame's alpha mode (9.0), and `geq` is the same on every version. Held to
 * 255: lossy colour can be above its alpha, and `geq` wraps what's over to black.
 * ponytail: seconds on a big photo, but premultiplied AVIFs are rare.
 */
const UNDARKEN = `,geq=${["r", "g", "b"].map((c) => `${c}='min(255,${c}(X,Y)*255/max(1,alpha(X,Y)))'`).join(":")}:a='alpha(X,Y)'`;

/**
 * Makes `file`, a PNG of the photo `path`: turned as it says, at its full size, in a video's
 * colours. `same` throws if it isn't the file it was: before anyone can read the PNG.
 */
export async function toPng(path: string, file: string, same: () => void): Promise<void> {
  // One each per attempt, so what a cancelled or crashed one left is never taken for a whole picture.
  const id = `${file}.${process.pid}-${randomUUID()}`;
  const [plain, done] = [`${id}.part.png`, `${id}.2.part.png`];
  // The least squeezing: a 12-megapixel photo takes a second, not five.
  const png = ["-frames:v", "1", "-update", "1", "-compression_level", "1"];
  try {
    await run(path, [...READ, "-i", path, ...png, plain]);
    const said = meta(path);
    const [w, h] = [16, 20].map((at) => head(plain, 24).readUInt32BE(at)) as [number, number];
    // An ffmpeg that can't join a photo's tiles gives one of them.
    if (partOnly(said, w, h)) {
      throw unread(path, `it read ${w}x${h} of a bigger picture`);
    }
    const { colour, clear } = await needs(path, said);
    if (!colour && clear === undefined) {
      same();
      return renameSync(plain, file);
    }
    const seen = `[0:v]${colour ?? "null"},format=${clear === undefined ? "rgb24" : "gbrp"}`;
    await run(path, [
      ...["-i", plain],
      ...(clear === undefined
        ? ["-vf", seen.slice("[0:v]".length)]
        : [
            ...[...READ, "-i", path, "-filter_complex"],
            // An AVIF can keep its colours darkened by how clear they are (#1241).
            `${seen}[c];[1:${clear}]format=gray[a];[c][a]alphamerge${/prem\0/.test(said) ? UNDARKEN : ""},format=rgba`,
          ]),
      ...[...png, done],
    ]);
    same();
    renameSync(done, file);
  } finally {
    await Promise.all([plain, done].map((f) => removeFile(f)));
  }
}

/** A file ffmpeg couldn't copy or convert: asking again soon won't change that. */
export class Unread extends Error {}

const unread = (path: string, why: string) =>
  new Unread(
    `This computer's ffmpeg can't read ${basename(path)}. Save it as a JPEG or a PNG and use that.\n${why}`,
  );

async function run(path: string, args: string[]): Promise<void> {
  const proc = spawn(["ffmpeg", "-nostdin", "-y", "-loglevel", "error", ...args], {
    stderr: "pipe",
  });
  const said = (await new Response(proc.stderr).text()).trim();
  if ((await proc.exited) === 0) return;
  callSignal()?.throwIfAborted();
  throw unread(path, said.split("\n").slice(-3).join("\n"));
}
