/** Which files are see-through in places, and how a still of one is drawn (#887, #997, #1083). */

/** The pixel formats that can be see-through, as ffprobe names them; a palette can be too. */
export const CLEAR = /^(yuva|gbrap|rgba|bgra|argb|abgr|ya\d|ayuv|vuya|pal8)/;

/**
 * The decoders that read VP8's and VP9's transparency: ffmpeg's own leave it out, so the picture
 * came out solid black there (#1083).
 */
const SEES_THROUGH: Record<string, string> = { vp8: "libvpx", vp9: "libvpx-vp9" };

/** Those of them this ffmpeg has, asked only when a picture needs one, and again until there are some: one can be installed. */
let has: string[] = [];
export function decoderFor(codec: string): string | undefined {
  if (!has.length)
    has =
      Bun.spawnSync(["ffmpeg", "-hide_banner", "-decoders"], { stderr: "ignore" })
        .stdout.toString()
        .match(/\blibvpx\S*/g) ?? [];
  return has.find((name) => name === SEES_THROUGH[codec]);
}

/**
 * The label a picture `decoder` reads starts with: libvpx hands over VP8 without the file's
 * `matrix` tag, and ffmpeg took it for BT.601 (#983).
 */
export const labelled = (decoder: string | undefined, matrix: string) =>
  decoder === "libvpx" && matrix && matrix !== "unknown"
    ? `setparams=colorspace=${matrix}`
    : undefined;

/**
 * How a still of a file that can be see-through is made (#997): `open`, what ffmpeg needs before
 * its `-i`, and `grey`, the filters that lay it over mid grey, with a comma after. Left out, a
 * still shows the colours hidden under the clear parts. Grey, as black type would vanish on black.
 * Undefined for any other file, and for a WebM this ffmpeg can't see through.
 */
export function overGrey(file: { pix: string; codec: string; alpha: boolean; matrix: string }) {
  const decoder = file.alpha ? decoderFor(file.codec) : undefined;
  if (!decoder && !CLEAR.test(file.pix)) return;
  const label = labelled(decoder, file.matrix);
  return {
    open: decoder ? ["-c:v", decoder] : [],
    grey: `${label ? `${label},` : ""}split[clear][own];[clear]drawbox=color=0x808080:t=fill:replace=1[grey];[grey][own]overlay=format=auto,`,
  };
}
