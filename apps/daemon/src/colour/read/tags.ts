/**
 * What a file says of itself that a colourist would ask: the camera, and when
 * it was filmed. ffprobe is asked for those tags by name, so where it was
 * filmed is never read.
 */
import { spawn } from "@mockingbird/motion/children";
import { seekable } from "../../inspect/stream.ts";

const APPLE = "com.apple.quicktime";
const ANDROID = "com.android";
const VIDEO = [
  ...["make", "model", "creation_time"],
  ...["make", "model", "creationdate"].map((k) => `${APPLE}.${k}`),
  ...["manufacturer", "model"].map((k) => `${ANDROID}.${k}`),
];
/** A photo's are on its frame. */
const PHOTO = ["Make", "Model", "DateTimeOriginal", "ExifIFD/DateTimeOriginal"];

/** `path`'s camera and time in words, or "" when it says neither. */
export async function tagsOf(path: string, photo: boolean): Promise<string> {
  const ask = photo
    ? ["-read_intervals", "%+#1", "-show_entries", `frame_tags=${PHOTO.join()}`]
    : ["-show_entries", `format_tags=${VIDEO.join()}`];
  try {
    const file = photo ? path : await seekable(path);
    const proc = spawn(["ffprobe", "-v", "error", ...ask, "-of", "json", file], {
      stderr: "ignore",
    });
    const { format, frames } = JSON.parse(await new Response(proc.stdout).text());
    return tagWords((photo ? frames?.[0]?.tags : format?.tags) ?? {});
  } catch {
    return "";
  }
}

/** The tags in words. A web video's `date` is when it was put up, so it isn't asked for. */
export function tagWords(tags: Record<string, string>): string {
  const tag = (...keys: string[]) => {
    const found = keys.map((k) => tags[k]?.replace(/[\s\p{Cc}]+/gu, " ").trim()).find(Boolean);
    return found?.slice(0, 40) ?? "";
  };
  const make = tag("make", `${APPLE}.make`, `${ANDROID}.manufacturer`, "Make");
  const model = tag("model", `${APPLE}.model`, `${ANDROID}.model`, "Model");
  const camera = model.toLowerCase().startsWith(make.toLowerCase()) ? model : `${make} ${model}`;
  const local = momentOf(tag(`${APPLE}.creationdate`));
  const taken = momentOf(tag("DateTimeOriginal", "ExifIFD/DateTimeOriginal"));
  // Always UTC, and in a video somebody exported it's when they did.
  const made = momentOf(tag("creation_time"));
  const when =
    (local && `filmed ${local}`) ||
    (taken && `taken ${taken}, its camera's clock`) ||
    (made && `file made ${made.slice(0, 16)} UTC`);
  return [camera.trim(), when].filter(Boolean).join(", ");
}

/** A tag's date and time to the minute, with its zone if it has one. Nothing for the date a camera with no clock writes. */
function momentOf(text: string): string | undefined {
  const m = text.match(
    /^(\d{4})[-:](\d\d)[-:](\d\d)[T ](\d\d:\d\d)(?::\d\d(?:\.\d+)?)?\s*(?:(Z)|([+-]\d\d):?(\d\d))?/,
  );
  if (!m) return;
  const [, year, month, date, time, utc, hours, minutes] = m;
  const day = `${year}-${month}-${date}`;
  // 1904, 1970 and 1 January 2000, or the evening before where the clock is behind UTC.
  if (Number(year) < 1980 || day === "2000-01-01" || day === "1999-12-31") return;
  const zone = utc ? " UTC" : hours ? ` ${hours}:${minutes}` : "";
  return `${day} ${time}${zone}`;
}
