import type { Grade, SourceTags } from "@mockingbird/wire";
import boxClip from "@/assets/calibrate-box.mp4";
import streamClip from "@/assets/calibrate-stream.mp4";

/**
 * How this browser turns a video's YUV into the RGB the live view gets, and
 * the colour matrix that turns that into the engine's read (#639,
 * docs/COLOUR.md §11). A file's range and matrix tags can be in its H.264
 * stream only, or in the MP4's `colr` box too, as a camera writes them. A
 * browser that decodes in hardware (Safari, Chrome or Electron with GPU
 * decode) follows the stream's; Chrome decoding in software follows only the
 * box's, so it reads a file tagged in the stream alone as video range, BT.709.
 * None says which reliably (`VideoFrame.colorSpace` gets the range wrong), so
 * the page decodes two built-in clips once and looks. Both are one flat colour
 * tagged full range and BT.601, one in the stream only and one in both.
 */

/** Whether the browser follows a full-range tag and a BT.601 matrix tag, by where they are. */
type Tagged = { range: boolean; matrix: boolean };
export type Follows = { stream: Tagged; box: Tagged };
const NOTHING: Tagged = { range: false, matrix: false };
/** What to go by when there's no answer: a browser that follows no tag. */
export const UNKNOWN: Follows = { stream: NOTHING, box: NOTHING };

/** Kr and Kb of each matrix. */
const K = { bt709: [0.2126, 0.0722], bt601: [0.299, 0.114], bt2020: [0.2627, 0.0593] } as const;
type Read = { full: boolean; k: readonly [number, number] };
/** An affine map of three values: `m` row by row, then `o`. */
type Affine = { m: number[]; o: number[] };

/** YUV code values (over 255) to RGB, as `read` takes them. */
function toRgb({ full, k: [kr, kb] }: Read): Affine {
  const kg = 1 - kr - kb;
  const [sy, sc, y0] = full ? [1, 1, 0] : [255 / 219, 255 / 224, 16 / 255];
  const [ru, rv, gu, gv] = [0, 2 * (1 - kr), (-2 * kb * (1 - kb)) / kg, (-2 * kr * (1 - kr)) / kg];
  const bu = 2 * (1 - kb);
  const m = [sy, ru * sc, rv * sc, sy, gu * sc, gv * sc, sy, bu * sc, 0];
  const at = [y0, 128 / 255, 128 / 255];
  return { m, o: [0, 1, 2].map((r) => -dot(m.slice(r * 3, r * 3 + 3), at)) };
}

/** RGB back to the YUV code values `read` gave it. */
function toYuv({ full, k: [kr, kb] }: Read): Affine {
  const kg = 1 - kr - kb;
  const [sy, sc, y0] = full ? [1, 1, 0] : [255 / 219, 255 / 224, 16 / 255];
  const [u, v] = [1 / (2 * (1 - kb) * sc), 1 / (2 * (1 - kr) * sc)];
  const m = [
    kr / sy,
    kg / sy,
    kb / sy,
    -kr * u,
    -kg * u,
    (1 - kb) * u,
    (1 - kr) * v,
    -kg * v,
    -kb * v,
  ];
  return { m, o: [y0, 128 / 255, 128 / 255] };
}

const dot = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * (b[i] as number), 0);
const apply = ({ m, o }: Affine, x: number[]) =>
  [0, 1, 2].map((r) => dot(m.slice(r * 3, r * 3 + 3), x) + (o[r] as number));
/** `b` after `a`. */
function then(a: Affine, b: Affine): Affine {
  const col = (c: number) => [a.m[c] as number, a.m[c + 3] as number, a.m[c + 6] as number];
  const m = [0, 1, 2].flatMap((r) =>
    [0, 1, 2].map((c) => dot(b.m.slice(r * 3, r * 3 + 3), col(c))),
  );
  return { m, o: apply(b, a.o) };
}

/**
 * The 4×4 matrix, column by column as `uniformMatrix4fv` takes it, that turns
 * the browser's RGB of a file with `tags` into the engine's read of it for
 * `input`: log as video range and BT.709 (BT.2020 for Apple Log), Rec.709 as
 * the file says, BT.601 too (`inputDecode` in packages/grade/src/bake.ts, `to709`
 * in apps/daemon/src/inspect/matrix.ts). A BT.2020 file is left as the browser reads it.
 * ponytail: only range and BT.601 are calibrated; add a clip per tag if another matrix shows a gap.
 */
export function fixFor(follows: Follows, tags: SourceTags, input: Grade["input"]): number[] {
  const is601 = tags.matrix === "smpte170m" || tags.matrix === "bt470bg";
  const engine: Read = {
    full: input === "rec709" && tags.range === "pc",
    k: input === "applelog" ? K.bt2020 : input === "rec709" && is601 ? K.bt601 : K.bt709,
  };
  const by = follows[tags.boxed ? "box" : "stream"];
  const browser: Read = {
    full: by.range && tags.range === "pc",
    // A browser that doesn't follow the tag reads BT.709, or a file's BT.2020 as that.
    k: is601 ? (by.matrix ? K.bt601 : K.bt709) : engine.k,
  };
  const { m, o } = then(toYuv(browser), toRgb(engine));
  return [0, 1, 2].flatMap((c) => [m[c], m[c + 3], m[c + 6], 0] as number[]).concat(o, 1);
}

/** What the two clips hold: one flat colour, as YUV code values, whose four reads are 16 in 255 apart. */
const YUV = [150, 170, 170].map((v) => v / 255);

/**
 * Which of `reads` the browser's RGB `got` (0 to 255) is nearest, or none when
 * none is within 6 in 255: a browser that does something else is left alone.
 */
export function nearest(got: number[], reads: Read[]): number | undefined {
  const off = reads.map((r) => {
    const want = apply(toRgb(r), YUV).map((v) => Math.min(1, Math.max(0, v)) * 255);
    return Math.max(...want.map((w, i) => Math.abs(w - (got[i] as number))));
  });
  const best = off.indexOf(Math.min(...off));
  return (off[best] as number) <= 6 ? best : undefined;
}

/** The middle pixel of `src`'s first frame as the live view's texture gets it, or none when it can't play. */
function sample(src: string): Promise<number[] | undefined> {
  return new Promise((done) => {
    const video = document.createElement("video");
    const finish = (rgb: number[] | undefined) => {
      video.removeAttribute("src");
      video.load();
      done(rgb);
    };
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.onerror = () => finish(undefined);
    video.onloadeddata = () => {
      const gl = document.createElement("canvas").getContext("webgl2");
      if (!gl) return finish(undefined);
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
      gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer());
      const t = gl.getParameter(gl.TEXTURE_BINDING_2D);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      const px = new Uint8Array(4);
      gl.readPixels(
        video.videoWidth >> 1,
        video.videoHeight >> 1,
        1,
        1,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        px,
      );
      gl.getExtension("WEBGL_lose_context")?.loseContext();
      finish([...px.slice(0, 3)]);
    };
    video.src = src;
  });
}

let learnt: Promise<Follows> | undefined;

/** The four ways to read the clips, in the order `learn` takes them. */
const READS: Read[] = [false, true].flatMap((full) => [K.bt709, K.bt601].map((k) => ({ full, k })));

/** What a clip's RGB says the browser followed: nothing when it was none of the four reads. */
export function learn(rgb: number[] | undefined): Tagged {
  const i = rgb && nearest(rgb, READS);
  return i === undefined ? NOTHING : { range: i >= 2, matrix: i % 2 === 1 };
}

/**
 * What this browser follows, learnt once per page: nothing when a clip doesn't play. It has no
 * time limit, since a busy computer can take many seconds over the clips (#1259): show something meanwhile.
 */
export function follows(): Promise<Follows> {
  learnt ??= Promise.all([sample(streamClip), sample(boxClip)]).then(
    ([stream, box]) => ({ stream: learn(stream), box: learn(box) }),
    () => UNKNOWN,
  );
  return learnt;
}
