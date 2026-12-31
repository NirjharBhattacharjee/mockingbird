import { statSync } from "node:fs";
import { Stalled, watched } from "./children.ts";

/**
 * Which of a file's sound tracks every tool reads and `render` plays, as an
 * ffmpeg stream (`0:${TRACK}`): the first. With none named, ffmpeg takes the
 * default-flagged track with the most channels, so the words could come from
 * one track and the sound from another (#880).
 */
export const TRACK = "a:0";

/**
 * The filters that put a track's sound at its own times, from 0: silence
 * before sound that starts late, and in a gap of more than 20 ms, where ffmpeg
 * would close it up and move what follows early (#879). `label` tells one use
 * from another in the same graph.
 *
 * aresample's async mode alone also drops sound where timestamps overlap: ones
 * that wobbled by 12 ms lost 500 pieces in five minutes. So STEADY first runs
 * each frame on from where the last one ended, unless there's a gap.
 *
 * It holds the silence it adds in memory, 4.3 GB for an hour. So a silent
 * sample is put into a gap every second, and it fills a second at a time:
 * the sound's own first sample, silenced and repeated, dropped wherever
 * there's sound. That's by giving it a time long before any sound's, which
 * atrim leaves out: in ffmpeg 8.0 aselect keeps everything (#1305).
 */
export const onClock = (label: number | string = "") => {
  const [s, m] = [`[sound${label}]`, `[mark${label}]`];
  return [
    `${STEADY},asplit${s}${m}`,
    `${m}atrim=end_sample=1,volume=0,aloop=loop=-1:size=1,asetpts=N/TB[every${label}]`,
    // ainterleave gives microseconds, whatever time base it says it has.
    `${s}[every${label}]ainterleave=duration=first,` +
      "asetpts='st(1,round(PTS/1000000/TB));if(gt(S,1),st(0,ld(1)+S)-S,if(gt(ld(1),ld(0)+0.02/TB),ld(1),-1e15))'," +
      "atrim=start_pts=-1e14," +
      "aresample=async=1:min_hard_comp=0.003:max_soft_comp=0.005:first_pts=0",
  ].join(";");
};

/**
 * Each frame on from where the last one ended, in ld(0), or at its own time
 * after a gap of more than 20 ms.
 *
 * A recorder's clock runs a little off its samples too, and that adds up to
 * 20 ms every 400 s at 50 parts in a million (#1140). aresample can stretch
 * the sound over it, but it goes by how large a difference is, and what's left
 * of a real gap can be as large. Here the two are apart: a gap is one jump. So
 * ld(1) is how far the frames are off, averaged over 4 s so that times that
 * only wobble don't count, and past 3 ms they move by at most 2 ms a second.
 * aresample then sees less than the 3 ms it fills with silence, and stretches.
 * A clock further off than that gains on it, and 40 ms is a gap whatever made it.
 */
const STEADY = `asetpts='${[
  "st(2,PTS-ld(0))",
  "if(N*lte(max(ld(2)-ld(1),ld(2)/2),0.02/TB)," +
    // Times more than 20 ms behind the sound are an overlap: it runs on as it is.
    "st(1,ld(1)+(ld(2)*gte(ld(2),-0.02/TB)-ld(1))*min(1,S/SR/4))",
  "st(3,gt(abs(ld(1)),0.003/TB)*sgn(ld(1))*0.002*S/SR/TB)",
  "st(1,ld(1)-ld(3))",
  "st(0,ld(0)+ld(3)),st(1,0)",
  "st(0,PTS))",
  "st(0,ld(0)+S/SR/TB)-S/SR/TB",
].join(";")}'`;

type Probed = {
  format?: { format_name?: string; start_time?: string; duration?: string };
  streams?: {
    codec_type?: string;
    start_time?: string;
    duration?: string;
    tags?: { DURATION?: string };
    disposition?: { attached_pic?: number };
  }[];
};

/** Containers that give each piece of sound its time. In any other, sound can't stop and go on later. */
const TIMED = /mov|matroska|mpeg|flv|nut|asf|ogg|mxf/;

type Starts = {
  picture: number;
  /** When the sound starts. */
  sound: number;
  /** Whether ffmpeg would lose that when only the sound is asked for. */
  lost: boolean;
  /** Whether its container gives each piece of sound its time. */
  timed?: boolean;
  /** When the sound ends and how long the file is, if its container says. */
  end?: number;
  length?: number;
  /** How many sound tracks it has. */
  tracks?: number;
};
/** `starts` of each file read so far, as it was then: a source is read in many stretches (#332). */
const known = new Map<string, Promise<Starts>>();

/** A file as it is now. */
function keyOf(path: string): string {
  const file = statSync(path, { throwIfNoEntry: false });
  return JSON.stringify([path, file?.size, file?.mtimeMs]);
}

/** Sound tracks counted by someone else's ffprobe of a file, so it isn't run again (#1100). */
const counted = new Map<string, number>();
export const sawTracks = (path: string, tracks: number) => counted.set(keyOf(path), tracks);

/** How many sound tracks a file has; 0 for one that can't be read. */
export const tracksOf = async (path: string): Promise<number> =>
  counted.get(keyOf(path)) ?? (await startsOf(path)).tracks ?? 0;

/** When a file's picture and sound start, and when its sound ends, in seconds of the file. */
export function startsOf(path: string, only: string[] = []): Promise<Starts> {
  // What's let in is part of it: a file refused for one reader is still read for the next.
  const key = JSON.stringify([keyOf(path), only]);
  const found = known.get(key) ?? starts(path, only);
  known.set(key, found);
  // Asked again next time: the drive may answer by then.
  found.catch(() => known.delete(key));
  return found;
}

async function starts(path: string, only: string[]): Promise<Starts> {
  try {
    const proc = Bun.spawn(
      [
        ...["ffprobe", "-v", "error", ...only, "-show_entries"],
        "format=format_name,start_time,duration:stream=codec_type,start_time,duration:stream_tags=DURATION:stream_disposition=attached_pic",
        ...["-of", "json", path],
      ],
      { stdin: "ignore", stderr: "ignore" },
    );
    watched(proc, ["ffprobe"]);
    const text = await new Response(proc.stdout).text();
    await proc.exited;
    const { format, streams = [] } = JSON.parse(text) as Probed;
    const zero = Number(format?.start_time) || 0;
    const first = (type: string) =>
      streams.find((s) => s.codec_type === type && !s.disposition?.attached_pic);
    const start = (type: string) => Number(first(type)?.start_time) - zero || 0;
    const [sound, kind] = [start("audio"), format?.format_name ?? ""];
    // Matroska's lengths are when things end, by a clock that may not start at 0.
    const late = /matroska/.test(kind) ? zero : 0;
    const length = (TIMED.test(kind) && Number(format?.duration) - late) || undefined;
    const lasts = Number(first("audio")?.duration);
    // "00:00:07.021000000", only in Matroska.
    const [h, m, s] = first("audio")?.tags?.DURATION?.split(":").map(Number) ?? [];
    const tag = Number(h) * 3600 + Number(m) * 60 + Number(s) - late;
    return {
      picture: start("video"),
      sound,
      timed: TIMED.test(kind),
      lost: sound > 0 && !/mov|matroska/.test(kind),
      end: length && (lasts ? sound + lasts : tag || length),
      length,
      tracks: streams.filter((s) => s.codec_type === "audio").length,
    };
  } catch (error) {
    if (error instanceof Stalled) throw error;
    // Without ffprobe, or for a file it can't read, ffmpeg says what's wrong.
    return { picture: 0, sound: 0, lost: false };
  }
}

/** `holed` of each file read so far, as it was then. */
const looked = new Map<string, Promise<boolean>>();

/**
 * Whether a file's sound stops for more than 20 ms and goes on: what `onClock`
 * fills. Its packets' times are read, not its sound.
 */
export function holed(path: string): Promise<boolean> {
  const key = keyOf(path);
  const found = looked.get(key) ?? readHoles(path);
  looked.set(key, found);
  found.catch(() => looked.delete(key));
  return found;
}

async function readHoles(path: string): Promise<boolean> {
  if (!(await startsOf(path)).timed) return false;
  const proc = Bun.spawn(
    [
      ...["ffprobe", "-v", "error", "-select_streams", TRACK],
      ...["-show_entries", "packet=pts_time,duration_time", "-of", "csv=p=0", path],
    ],
    { stdin: "ignore", stderr: "ignore" },
  );
  watched(proc, ["ffprobe"]);
  const text = await new Response(proc.stdout).text();
  await proc.exited;
  const packets = text
    .split("\n")
    .map((line) => line.split(",").map(Number.parseFloat))
    .filter(([at, long]) => Number.isFinite(at) && Number.isFinite(long)) as [number, number][];
  // An MP4 has no gap between two packets: the one before it lasts that much longer.
  const usual = packets.map(([, long]) => long).sort((a, b) => a - b)[packets.length >> 1] ?? 0;
  let end = packets[0]?.[0] ?? 0;
  let last = end;
  let off = 0;
  for (const [at, long] of packets) {
    // How far from the lengths' sum, against the 4 s before, as in STEADY: a clock that's off moves
    // away with no jump, and times that wobble jump but stay near.
    if (long - usual > 0.02 || (at - end - off > 0.02 && at - last > 0.01)) return true;
    off += (at - end - off) * Math.min(1, long / 4);
    last = at + long;
    end += long;
  }
  return false;
}

/**
 * ffmpeg's arguments to read `path`'s sound from `from` to `to` seconds: the
 * `input`, the filters that `cut` it to start there, before `onClock`, and an
 * output to put `after` the others.
 *
 * A seek to before the picture starts goes to its first frame, past the sound
 * ahead of it, so that's read from the start and cut. And in an MPEG-TS,
 * ffmpeg counts from the first stream it was asked for, so sound that starts
 * after the picture would be early: the other streams are asked for too, and
 * thrown away undecoded.
 *
 * `only` is what ffprobe is held to when it reads the file (its whitelists).
 */
export async function soundInput(
  path: string,
  { from = 0, to, only }: { from?: number; to?: number; only?: string[] } = {},
): Promise<{ input: string[]; cut: string; after: string[] }> {
  const { picture, lost } = await startsOf(path, only);
  const seek = from > 0 && picture <= from;
  const start = seek ? 0 : from;
  // -to counts from where sound that starts late does, so its end is cut here.
  const trim = [
    ...(start ? [`start=${start}`] : []),
    ...(to === undefined ? [] : [`end=${to - from + start}`]),
  ].join(":");
  return {
    input: [
      ...(seek ? ["-ss", String(from)] : []),
      ...(to === undefined ? [] : ["-to", String(to)]),
      ...["-i", path],
    ],
    cut: `${trim && `atrim=${trim},`}${start ? `asetpts=PTS-${start}/TB,` : ""}`,
    after: lost ? ["-map", "0:v?", "-map", "0:a?", "-c", "copy", "-f", "null", "-"] : [],
  };
}
