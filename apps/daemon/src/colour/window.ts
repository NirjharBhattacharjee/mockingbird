/**
 * A soft window of light on the people in a shot, as a colourist puts one on
 * faces that are in shade against a bright sky: a second `grade` effect whose
 * mask is an ellipse round them, on a path when they move.
 */
import type { Face, Grade } from "@mockingbird/grade";
import { relight } from "@mockingbird/grade/film";
import type { Effect } from "../effects/catalog.ts";
import type { Mask } from "../effects/masks.ts";
import type { Seen } from "./see.ts";

/** Faces shorter than this, of the picture, are a crowd's. */
const SMALL = 0.06;
/** How far round the faces it goes, in face widths to the sides and heights up and down, and how soft its edge is, in widths. */
const ROUND = { side: 0.9, up: 0.6, down: 2.2, soft: 0.5 };
/** How far a face goes, in its own widths, before the window goes with it. */
const STILL = 0.8;

/** Whether `e` is a window made here, which a new one replaces: a gamma and its colour, inside an ellipse. */
export const isWindow = (e: Effect) =>
  Object.keys(e).sort().join() === "gammaM,mask,name,saturation" &&
  (e.mask as Mask).shape === "ellipse";

/** The window that gives the faces in `shot`, over its `grade`, `stops` more light, and their luma before and after. */
export function windowOn(shot: Seen, grade: Grade, stops: number) {
  const r = relight(shot.px, grade, stops);
  const mask = r && ellipse(r.faces, shot);
  if (!mask) return;
  const effect: Effect = { name: "grade", ...r.window, mask };
  return { effect, was: r.was, is: r.is, follows: !!mask.path };
}

/** The ellipse round `faces`, or nothing when there's nobody in most of the shot. */
function ellipse(faces: Face[], { size, frames, every }: Seen): Mask | undefined {
  const [W = 16, H = 9] = size.split("x").map(Number);
  const all = Array.from({ length: frames }, (_, k) =>
    faces.filter((f) => f.frame === k && f.h > SMALL),
  );
  const many = all.map((here) => here.length).filter(Boolean);
  if (many.length < frames / 3) return;
  // With one of two faces missed for a moment, the window would slide to the other and back.
  const usual = many.sort((a, b) => a - b)[many.length >> 1] as number;
  const seen = all.flatMap((here, k) => {
    if (here.length < usual) return [];
    const [w, h] = [Math.max(...here.map((f) => f.w)), Math.max(...here.map((f) => f.h))];
    const x0 = Math.min(...here.map((f) => f.x)) - ROUND.side * w;
    const x1 = Math.max(...here.map((f) => f.x + f.w)) + ROUND.side * w;
    const y0 = Math.min(...here.map((f) => f.y)) - ROUND.up * h;
    const y1 = Math.max(...here.map((f) => f.y + f.h)) + ROUND.down * h;
    const at = (k + 0.5) * every;
    return [{ at, face: w, w: x1 - x0, h: y1 - y0, x: (x0 + x1) / 2, y: (y0 + y1) / 2 }];
  });
  type Key = "face" | "w" | "h" | "x" | "y";
  const rank = (k: Key, q: number) => {
    const v = seen.map((s) => s[k]).sort((a, b) => a - b);
    return v[Math.round(q * (v.length - 1))] as number;
  };
  const short = (v: number) => Number(v.toFixed(3));
  // As big as they are when they're nearest, or nearly: one frame's false face doesn't set it.
  const [w, h] = [Math.min(2, rank("w", 0.8)), Math.min(2, rank("h", 0.8))];
  const corner = (x: number, y: number) => ({
    x: short(Math.max(-1, x - w / 2)),
    y: short(Math.max(-1, y - h / 2)),
  });
  const mask: Mask = {
    ...{ shape: "ellipse", ...corner(rank("x", 0.5), rank("y", 0.5)), w: short(w), h: short(h) },
    feather: short(Math.min(0.5, ROUND.soft * rank("face", 0.5))),
  };
  const gone = Math.hypot(
    rank("x", 0.9) - rank("x", 0.1),
    ((rank("y", 0.9) - rank("y", 0.1)) * H) / W,
  );
  if (gone < STILL * rank("face", 0.5)) return mask;
  // Each place is the middle of it and its neighbours', so the light glides.
  const near = (i: number, k: "x" | "y") => {
    const some = seen.slice(Math.max(0, i - 1), i + 2);
    return some.reduce((n, s) => n + s[k], 0) / some.length;
  };
  mask.path = seen.map((s, i) => ({ at: short(s.at), ...corner(near(i, "x"), near(i, "y")) }));
  return mask;
}
