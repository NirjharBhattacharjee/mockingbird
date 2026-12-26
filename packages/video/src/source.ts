import { statSync } from "node:fs";
import { extname } from "node:path";
import { runBoundedProcess } from "./process.ts";
import {
  compareRationals,
  decimalRational,
  parseTimeBase,
  type Rational,
  rationalToNumber,
  requireFrameData,
  ticksToTime,
} from "./timestamps.ts";

export const MAX_VIDEO_SECONDS = 7200;
const MAX_FRAMES = 1_000_000;
const REFERENCE_FORMATS = new Set(["concat", "dash", "hls"]);
const REFERENCE_EXTENSIONS = new Set([".concat", ".ffconcat", ".m3u", ".m3u8", ".mpd"]);

export type VideoGeometry = {
  encoded: { width: number; height: number };
  sampleAspectRatio: string | null;
  rotationTags: string[];
  displayMatrices: { rotation: number | null; matrix: string | null }[];
};

export type VideoMetadata = {
  path: string;
  width: number;
  height: number;
  geometry: VideoGeometry;
  audio: boolean;
  videoTiming: { timeBase?: string; startPts?: number; startTime?: string; duration?: string };
  streamStarts: { timeBase?: string; startPts?: number }[];
  formatTiming: { startTime?: string; duration?: string; name?: string };
};

export type VideoSource = VideoMetadata & {
  duration: number;
  origin: number;
  originExact: Rational;
  timeBase: Rational;
  ticks: bigint[];
};

export async function probeVideoMetadata(
  path: string,
  deadline: number,
  signal?: AbortSignal,
): Promise<VideoMetadata> {
  if (!statSync(path).isFile()) throw new Error("path must identify a local file.");
  if (REFERENCE_EXTENSIONS.has(extname(path).toLowerCase()))
    throw new Error(
      "Playlist and manifest inputs are not supported; supply a direct local media file.",
    );
  const info = JSON.parse(
    (
      await runBoundedProcess(
        [
          "ffprobe",
          "-v",
          "error",
          "-protocol_whitelist",
          "file,pipe",
          "-show_entries",
          "stream=codec_type,width,height,sample_aspect_ratio,start_time,start_pts,time_base,duration:stream_disposition=attached_pic:stream_tags=rotate:stream_side_data=side_data_type,rotation,displaymatrix:format=start_time,duration,format_name",
          "-of",
          "json",
          path,
        ],
        deadline,
        undefined,
        false,
        undefined,
        signal,
      )
    ).toString(),
  ) as {
    streams?: {
      codec_type?: string;
      width?: number;
      height?: number;
      sample_aspect_ratio?: string;
      tags?: Record<string, string>;
      side_data_list?: { side_data_type?: string; rotation?: number; displaymatrix?: string }[];
      start_time?: string;
      start_pts?: number;
      time_base?: string;
      duration?: string;
      disposition?: { attached_pic?: number };
    }[];
    format?: { start_time?: string; duration?: string; format_name?: string };
  };
  const formats = (info.format?.format_name ?? "").split(",");
  if (formats.some((format) => REFERENCE_FORMATS.has(format)))
    throw new Error(
      "Playlist and manifest inputs are not supported; supply a direct local media file.",
    );
  // The probe and the decoders all read the first video stream (`v:0`).
  // Cover art is a video stream too, so that one has to be the picture.
  const videos = (info.streams ?? []).filter((s) => s.codec_type === "video");
  const video = videos[0];
  if (!video?.width || !video.height) throw new Error("The file has no video stream.");
  if (video.disposition?.attached_pic)
    throw new Error("The file's first video stream is cover art; export the picture alone.");
  const geometry: VideoGeometry = {
    encoded: { width: video.width, height: video.height },
    sampleAspectRatio: video.sample_aspect_ratio ?? null,
    rotationTags: Object.entries(video.tags ?? {})
      .filter(([key]) => key.toLowerCase() === "rotate")
      .map(([, value]) => value),
    displayMatrices: (video.side_data_list ?? [])
      .filter(
        (item) =>
          item.side_data_type === "Display Matrix" ||
          item.displaymatrix !== undefined ||
          item.rotation !== undefined,
      )
      .map((item) => ({ rotation: item.rotation ?? null, matrix: item.displaymatrix ?? null })),
  };
  return {
    path,
    width: video.width,
    height: video.height,
    geometry,
    audio: !!info.streams?.some((s) => s.codec_type === "audio"),
    videoTiming: {
      timeBase: video.time_base,
      startPts: video.start_pts,
      startTime: video.start_time,
      duration: video.duration,
    },
    streamStarts: (info.streams ?? []).map((s) => ({
      timeBase: s.time_base,
      startPts: s.start_pts,
    })),
    formatTiming: {
      startTime: info.format?.start_time,
      duration: info.format?.duration,
      name: info.format?.format_name,
    },
  };
}

export async function probeVideoSource(
  input: string | VideoMetadata,
  deadline: number,
  signal?: AbortSignal,
): Promise<VideoSource> {
  const metadata =
    typeof input === "string" ? await probeVideoMetadata(input, deadline, signal) : input;
  const { path, videoTiming, formatTiming } = metadata;
  const base = parseTimeBase(videoTiming.timeBase);
  if (!base) throw new Error("Video has no usable presentation time base.");
  if (metadata.width * metadata.height > 40_000_000)
    throw new Error("Video dimensions exceed 40 megapixels.");
  // CSV, not JSON: about a third the size, so a two-hour 60 fps source stays under
  // runBoundedProcess's 64 MB cap and MAX_FRAMES is the real limit.
  // Each line is key=value pairs, parsed by key, because ffprobe leaves out an entry
  // it doesn't know: before FFmpeg 6.0 a frame has pkt_duration and no duration.
  // `side_data=` keeps side data off the line; a display matrix would otherwise span lines.
  // Every frame is decoded, whatever range is asked for, so on every core (#882).
  const csv = (
    await runBoundedProcess(
      [
        "ffprobe",
        "-v",
        "error",
        "-threads",
        "0",
        "-protocol_whitelist",
        "file,pipe",
        "-select_streams",
        "v:0",
        "-show_frames",
        "-show_entries",
        "frame=pts,duration,pkt_duration,width,height:side_data=",
        "-of",
        "csv=p=0:nk=0",
        path,
      ],
      deadline,
      undefined,
      false,
      undefined,
      signal,
    ).catch((e: Error) => {
      if (!/ (timed out during|ran out of time)/.test(e.message)) throw e;
      throw new Error(
        "Reading the time of every frame in this video took too long. A narrower range won't help, " +
          "as the whole file is read first: cut out the part you need, or make the picture smaller, and use that file.",
      );
    })
  ).toString();
  // ffprobe writes N/A for a value a frame doesn't have.
  const field = (v: string | undefined) => (v === undefined || v === "N/A" ? undefined : Number(v));
  const frames = {
    frames: csv
      .split("\n")
      .filter((line) => line.trim())
      .map((line) => {
        const f = new Map(
          line.split(",").map((pair) => {
            const i = pair.indexOf("=");
            return [pair.slice(0, i), pair.slice(i + 1)];
          }),
        );
        return {
          pts: field(f.get("pts")),
          duration: field(f.get("duration")) ?? field(f.get("pkt_duration")),
          width: field(f.get("width")),
          height: field(f.get("height")),
        };
      }),
  };
  if (!frames.frames.length) throw new Error("Video has no frames ffprobe can read.");
  if (frames.frames.length > MAX_FRAMES)
    throw new Error(
      `Video has ${frames.frames.length} frames; screen tools read at most ${MAX_FRAMES}. ` +
        "Cut it shorter, or lower its frame rate with screen_normalize's fps.",
    );
  if (frames.frames.some((f) => !Number.isSafeInteger(f.pts)))
    throw new Error("Video frames have missing or unordered presentation timestamps.");
  // ffmpeg restarts its frame count when the size changes, so `eq(n, …)`
  // would pick the wrong frame after the change.
  if (frames.frames.some((f) => f.width !== metadata.width || f.height !== metadata.height))
    throw new Error(
      "The picture changes size partway through; run screen_normalize to make one size first.",
    );
  const ticks = frames.frames.map((f) => BigInt(f.pts as number));
  if (ticks.some((p, i) => i > 0 && p < requireFrameData(ticks[i - 1])))
    throw new Error("Video frames have missing or unordered presentation timestamps.");
  const start = formatTiming.startTime ?? videoTiming.startTime;
  const formatStart =
    start !== undefined && Number.isFinite(Number(start)) ? Number(start) : undefined;
  const starts = metadata.streamStarts.flatMap((s) => {
    const sbase = parseTimeBase(s.timeBase);
    return sbase && Number.isSafeInteger(s.startPts)
      ? [ticksToTime(BigInt(s.startPts as number), sbase)]
      : [];
  });
  const matching = starts.filter(
    (s) => formatStart !== undefined && Math.abs(rationalToNumber(s) - formatStart) < 0.000001,
  );
  const originExact =
    matching.sort((a, b) =>
      compareRationals(a, b) < 0n ? -1 : compareRationals(a, b) > 0n ? 1 : 0,
    )[0] ??
    (formatStart !== undefined
      ? decimalRational(formatStart)
      : ticksToTime(requireFrameData(ticks[0]), base));
  const origin = rationalToNumber(originExact);
  const lastTick = requireFrameData(ticks.at(-1));
  const lastPts = rationalToNumber(ticksToTime(lastTick, base));
  const lastDuration = frames.frames.at(-1)?.duration;
  const lastEnd =
    Number.isSafeInteger(lastDuration) && (lastDuration as number) > 0
      ? rationalToNumber(ticksToTime(lastTick + BigInt(lastDuration as number), base)) - origin
      : lastPts - origin;
  const reportedDuration = Number(formatTiming.duration);
  // Matroska reports its end timestamp as duration when the timeline starts above zero.
  const formatDuration =
    formatTiming.name?.split(",").includes("matroska") && origin > 0 && reportedDuration > lastPts
      ? reportedDuration - origin
      : Number.isFinite(reportedDuration)
        ? reportedDuration
        : lastEnd; // a browser's recording doesn't say (#883)
  const videoDuration = Number(videoTiming.duration);
  const videoStart = Number.isSafeInteger(videoTiming.startPts)
    ? rationalToNumber(ticksToTime(BigInt(videoTiming.startPts as number), base))
    : Number(videoTiming.startTime);
  const videoEnd = videoStart + videoDuration - origin;
  const knownVideoEnd =
    Number.isFinite(videoEnd) && videoDuration > 0
      ? videoEnd
      : metadata.audio
        ? lastEnd
        : formatDuration;
  const duration = Math.min(formatDuration, knownVideoEnd);
  if (!Number.isFinite(duration) || duration <= 0 || duration > MAX_VIDEO_SECONDS)
    throw new Error(`Video duration must be known and at most ${MAX_VIDEO_SECONDS} seconds.`);
  return {
    ...metadata,
    duration,
    origin,
    originExact,
    timeBase: base,
    ticks,
  };
}
