/**
 * Effects on a picture that's see-through in places (#887): a keyed or
 * cropped insert, a transparent PNG or clip. Most of ffmpeg's filters drop the
 * transparency, or read the colours hidden under it, which show up as a
 * line round the subject.
 */

/** The pixel formats that can be see-through, as ffprobe names them; a palette can be too. */
export const CLEAR = /^(yuva|gbrap|rgba|bgra|argb|abgr|ya\d|ayuv|vuya|pal8)/;

/** The pixel formats that are RGB. */
export const RGB = /rgb|bgr|gbr|pal8/;
/**
 * An RGB picture as BT.709, which a grade reads all YUV as. Left to itself,
 * ffmpeg makes it BT.601, and pure green came out a tenth darker.
 */
export const FROM_RGB = "scale=out_color_matrix=bt709:out_range=tv,format=yuva444p10le";
/** The same for one that isn't see-through. */
export const FROM_SOLID_RGB = "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p";

/** 16 bits a channel, room for colours times their transparency. */
const WIDE = "scale=out_range=tv,format=yuva444p16le";
/** Before a split: one branch's filter takes no alpha, and ffmpeg would settle on a format without it for both. */
const KEPT = "format=yuva420p|yuva422p|yuva444p|yuva444p10le|rgba|gbrap|gbrap16le";
/** The alpha as a grey picture. One format in and out: alphaextract can't choose. */
const ALPHA = "format=yuva444p,alphaextract,format=gray";
const TIMES = "premultiply=inplace=1";
const OVER = "unpremultiply=inplace=1";
/** A grey picture on all four planes, for maskedmerge. */
const planes = (wide: string) => `mergeplanes=0x00000000:${wide.split("format=")[1]}`;

type Labels = (name: string) => string;

/** `filter`, effect `name`'s, from `from` to `to`, with the see-through area of `from` kept. */
export function clearSteps(
  name: string,
  filter: string,
  from: string,
  to: string,
  width: number,
  l: Labels,
): string[] {
  // These keep it themselves.
  if (name === "crop" || name === "freeze" || name === "reverse") return [`${from}${filter}${to}`];
  // Blurred with its colours, each counting for as much as it shows.
  if (name === "blur") return [`${from}${WIDE},${TIMES},${filter},${OVER}${to}`];
  // chromakey sets the transparency afresh, so what was see-through before is put back.
  if (name === "chromakey") {
    return [
      `${from}${KEPT},split${l("ca")}${l("cb")}`,
      `${l("cb")}${ALPHA}${l("cc")}`,
      `${l("ca")}${filter},split${l("cd")}${l("ce")}`,
      `${l("ce")}alphaextract,format=gray${l("cf")}`,
      `${l("cc")}${l("cf")}blend=all_mode=multiply${l("cg")}`,
      `${l("cd")}${l("cg")}alphamerge${to}`,
    ];
  }
  if (name === "stabilize") {
    // deshake takes three planes and reads the shake off the first. So it runs twice, each time
    // on the picture's own brightness (one spread out misleads it), carrying two of the others.
    const [shake, ...zoom] = filter.split(",");
    return [
      `${from}format=yuva444p,split=3${l("ca")}${l("cb")}${l("cc")}`,
      ...filled(l("ca"), l("cd"), width, l),
      `${l("cd")}format=yuva444p,split${l("ce")}${l("cf")}`,
      `${l("cb")}${l("ce")}mergeplanes=0x001003:yuv444p,${shake}${l("cg")}`,
      `${l("cc")}${l("cf")}mergeplanes=0x001112:yuv444p,${shake}${l("ch")}`,
      `${l("cg")}${l("ch")}${["mergeplanes=0x01111202:yuva444p", ...zoom].join(",")}${to}`,
    ];
  }
  // The rest change colours in place, so the alpha goes round them. One that reads the pixels
  // beside each (sharpen, a grade's glow) is given the subject's colours past its edge.
  const near = /gblur|unsharp/.test(filter);
  // A grade reads its picture to RGB in its own way, so it's spread out in that. The alpha there
  // is dropped by hand: ffmpeg's own gbrap16le to gbrp16le leaves rows black on several threads.
  const wide = name === "grade" ? `${filter.split(",")[0]},format=gbrap16le` : WIDE;
  const solid = name === "grade" ? "mergeplanes=0x000102:gbrp16le," : "";
  // It reads YUV as BT.709 whatever it's tagged, so ffmpeg mustn't go by the tag on the way there.
  const as709 =
    name === "grade" ? "scale=in_color_matrix=bt709:out_color_matrix=bt709:out_range=tv," : "";
  return [
    `${from}${as709}${KEPT},split${l("ca")}${l("cb")}`,
    `${l("cb")}${ALPHA}${l("cc")}`,
    ...(near ? filled(l("ca"), l("cd"), width, l, wide) : []),
    `${near ? `${l("cd")}${solid}` : l("ca")}${filter}${l("ce")}`,
    `${l("ce")}${l("cc")}alphamerge${to}`,
  ];
}

/** `from` with the hidden colours beside the subject replaced by the subject's own, spread out. Only its colours: the alpha there is blurred too. */
function filled(from: string, to: string, width: number, l: Labels, wide = WIDE): string[] {
  return [
    `${from}${wide},split=3${l("fa")}${l("fb")}${l("fc")}`,
    `${l("fa")}alphaextract,lut=c0='gt(val,0)*65535',${planes(wide)}${l("fd")}`,
    `${l("fb")}${TIMES},gblur=sigma=${Math.max(2, Math.round(width / 100))},${OVER}${l("fe")}`,
    `${l("fe")}${l("fc")}${l("fd")}maskedmerge${to}`,
  ];
}

/** `over` laid into `under` where `mask` (grey) is white, transparency and all. */
export function laidIn(under: string, over: string, mask: string, to: string, l: Labels): string[] {
  return [
    `${under}${WIDE},${TIMES}${l("la")}`,
    `${over}${WIDE},${TIMES}${l("lb")}`,
    `${mask}format=gray16le,${planes(WIDE)}${l("lc")}`,
    `${l("la")}${l("lb")}${l("lc")}maskedmerge,${OVER}${to}`,
  ];
}
