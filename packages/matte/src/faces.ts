/**
 * Where the faces are: YuNet, a face detector small enough (232 KB) to ship
 * with the engine (docs/MODELS.md §8), on onnxruntime. Like the mattes, it's
 * given a frame and knows nothing about video.
 */
import "@mockingbird/privacy";
import { fileURLToPath } from "node:url";
import * as ort from "onnxruntime-node";

/** A face's box, in shares of the frame's width and height, and how sure it is, 0 to 1. */
export type FaceBox = { x: number; y: number; w: number; h: number; score: number };

const MODEL = fileURLToPath(new URL("../yunet/face_detection_yunet_2023mar.onnx", import.meta.url));
/** The square the model reads: a frame no bigger than it goes in its corner, as it is. */
export const FACE_SIDE = 640;
/**
 * Surer than this is a face: under it, one in 15 was a wine glass, a palm or a
 * dome. Two boxes that overlap more than `SAME` are one.
 */
const [SURE, SAME] = [0.75, 0.3];

export class FaceFinder {
  private constructor(private readonly session: ort.InferenceSession) {}

  static async load(model = MODEL): Promise<FaceFinder> {
    // Its own warnings are about unused weights in the file, and go to stderr.
    return new FaceFinder(await ort.InferenceSession.create(model, { logSeverityLevel: 3 }));
  }

  /** The faces in one frame, surest first: `rgb` is 0 to 1, `width`x`height`, neither side over `FACE_SIDE`. */
  async find(rgb: ArrayLike<number>, width: number, height: number): Promise<FaceBox[]> {
    if (width > FACE_SIDE || height > FACE_SIDE)
      throw new Error(`A frame of ${width}x${height} is over ${FACE_SIDE} a side.`);
    // Planes of blue, green and red, 0 to 255: how OpenCV, which it's made for, holds a picture.
    const [S, plane] = [FACE_SIDE, FACE_SIDE * FACE_SIDE];
    const input = new Float32Array(3 * plane);
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++)
        for (let k = 0; k < 3; k++)
          input[k * plane + y * S + x] = 255 * (rgb[(y * width + x) * 3 + 2 - k] as number);
    const out = await this.session.run({
      [this.session.inputNames[0] as string]: new ort.Tensor("float32", input, [1, 3, S, S]),
    });
    const all: FaceBox[] = [];
    for (const stride of [8, 16, 32]) {
      const [cls, obj, box] = ["cls", "obj", "bbox"].map(
        (k) => out[`${k}_${stride}`]?.data as Float32Array,
      ) as [Float32Array, Float32Array, Float32Array];
      const n = S / stride;
      for (let i = 0; i < n * n; i++) {
        const score = Math.sqrt(unit(cls[i] as number) * unit(obj[i] as number));
        if (score < SURE) continue;
        const [dx, dy, dw, dh] = box.subarray(i * 4) as unknown as [number, number, number, number];
        const [w, h] = [Math.exp(dw) * stride, Math.exp(dh) * stride];
        const [x, y] = [((i % n) + dx) * stride - w / 2, (Math.floor(i / n) + dy) * stride - h / 2];
        all.push({ x: x / width, y: y / height, w: w / width, h: h / height, score });
      }
    }
    all.sort((a, b) => b.score - a.score);
    const kept: FaceBox[] = [];
    for (const f of all) if (!kept.some((k) => overlap(f, k) > SAME)) kept.push(f);
    return kept;
  }
}

const unit = (v: number) => Math.min(1, Math.max(0, v));

/** How much of the two boxes together is in both. */
function overlap(a: FaceBox, b: FaceBox): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  const both = Math.max(0, w) * Math.max(0, h);
  return both / (a.w * a.h + b.w * b.h - both);
}
