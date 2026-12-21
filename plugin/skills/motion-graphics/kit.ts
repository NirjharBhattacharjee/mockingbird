// The motion-graphics kit: a design system for mockingbird's `motion` tool.
// An HTML page imports kit.js (built from this file: `bun run kit`) by
// absolute path, hands its draw function to `page()`, makes one
// `kit(ctx, t, m, THEMES.x)` per frame and draws with it on the page's
// canvas. Every piece is a pure function of time.
//
// What it's built from is in docs/STYLE-STUDY.md: depth (parallax, blur,
// vignette), light (gradients, glow), texture (grain), a camera that never
// stops, soft staggered reveals, and a sound on every beat.

import { annotations } from "./kit/annotations.ts";
import { atmosphere } from "./kit/atmosphere.ts";
import { cards } from "./kit/cards.ts";
import { core } from "./kit/core.ts";
import { effects } from "./kit/effects.ts";
import { footage } from "./kit/footage.ts";
import { light } from "./kit/light.ts";
import { panels } from "./kit/panels.ts";
import { paperPieces } from "./kit/paper.ts";
import { scene } from "./kit/scene.ts";
import { THEMES, type Theme } from "./kit/themes.ts";
import { type } from "./kit/type.ts";

export { sfx } from "./assets.ts";
export {
  type Cam,
  type CameraMove,
  cameraAt,
  handheld,
  move,
  noise,
  type Preset,
  project,
  REST,
  shake,
} from "./kit/camera.ts";
export {
  alpha,
  clamp,
  cutPoints,
  easeIn,
  expo,
  hash,
  lerp,
  presence,
  spring,
  words,
} from "./kit/math.ts";
export { page, picture } from "./kit/page.ts";
export { THEMES, type Theme } from "./kit/themes.ts";

// ---------------------------------------------------------------- the kit

export function kit(ctx: any, t: number, m: any, theme: Theme = THEMES.night as Theme) {
  // Each module takes the one core and returns its pieces.
  const shared = core(ctx, t, m, theme);
  const { W, H, u, T, font, fit, layer, fade } = shared;
  const lit = light(shared);
  const air = atmosphere(shared);
  const typed = type(shared, lit);
  const marks = annotations(shared);

  return {
    W,
    H,
    u,
    /** The canvas context and the scene, for pieces a script draws itself. */
    ctx,
    m,
    theme: T,
    font,
    fit,
    layer,
    fade,
    ...lit,
    ...scene(shared),
    ...air,
    ...footage(shared, lit),
    ...paperPieces(shared, lit),
    ...panels(shared, lit),
    ...cards(shared, lit, air, typed, (c: any): any => kit(c, t, m, T).backdrop),
    ...effects(shared, marks.stroke),
    ...typed,
    ...marks,
  };
}
