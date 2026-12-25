import { overGrey } from "../inspect/clear.ts";
import { isHeif } from "../inspect/photo.ts";
import { asPng } from "../inspect/stream.ts";
import type { turns } from "./in-turn.ts";

/** The ffmpeg readers a still may use: video and picture files, never hls, concat, dash or the like. */
export const FORMATS =
  "mov,matroska,avi,mpegts,mpeg,flv,asf,mxf,image2,png_pipe,jpeg_pipe,webp_pipe,bmp_pipe,tiff_pipe,gif,apng";

/** A picture file: its plain still was right before #1213, so it's made as it was and keeps its key. */
export const PICTURE = /\.(jpe?g|png|gif|bmp)$/i;

/** Footage that's never see-through, so nothing is asked of it. */
const SOLID = /\.(mp4|m4v|jpe?g|ts|mts|m2ts)$/i;
/** What `clearly` found, by file: a page asks for many stills of one. */
const known = new Map<string, { stamp: string; clear: Promise<ReturnType<typeof overGrey>> }>();

/**
 * How to draw the clear parts of `real` as grey, or undefined when it can't be see-through (#997).
 * A HEIC's or an AVIF's are looked for in its PNG: the photo has them in a stream of their own.
 */
export function clearly(
  home: string,
  real: string,
  size: number,
  mtimeMs: number,
  turn: ReturnType<typeof turns>,
) {
  if (SOLID.test(real) || !Bun.which("ffprobe")) return;
  const stamp = `${size} ${mtimeMs}`;
  const had = known.get(real);
  if (had?.stamp === stamp) return had.clear;
  const found = async () => {
    // Before its turn: a big photo's PNG takes a while.
    const read = isHeif(real) ? await asPng(real, home).catch(() => "") : real;
    // None yet, without ffmpeg: asked again when there may be one.
    if (!read) known.delete(real);
    return read ? turn(() => look(read)) : undefined;
  };
  const look = async (read: string) => {
    const proc = Bun.spawn(
      [
        ...["ffprobe", "-v", "error", "-protocol_whitelist", "file", "-format_whitelist", FORMATS],
        ...["-select_streams", "v:0", "-show_entries"],
        ...["stream=codec_name,pix_fmt,color_space:stream_tags=alpha_mode", "-of", "json", read],
      ],
      { stdin: "ignore", stderr: "ignore", timeout: 10_000 },
    );
    const out = await new Response(proc.stdout).text();
    if ((await proc.exited) !== 0) return;
    const s = JSON.parse(out).streams?.[0] ?? {};
    const alpha = Object.values(s.tags ?? {}).includes("1");
    return overGrey({
      pix: s.pix_fmt ?? "",
      codec: s.codec_name ?? "",
      alpha,
      matrix: s.color_space ?? "",
    });
  };
  const clear = found();
  known.set(real, { stamp, clear });
  return clear;
}
/** In a see-through file's keys: before #997 its stills showed the colours under its clear parts. */
export const greyed = (clear?: object) => (clear ? ["grey"] : []);
