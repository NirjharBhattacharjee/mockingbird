// The scene camera (#274): layers at different depths, moved and focused by one camera.

import { type CameraMove, cameraAt, depthScale, project } from "./camera.ts";
import { type Core, canvasLike } from "./core.ts";

export function scene({ ctx, t, W, H, u, layer }: Core) {
  /**
   * Draws `paint` out of focus by about `blur` pixels: alone on a cleared
   * canvas, shrunk and scaled back up, then laid over what was there. A blur
   * filter over the frame cost 10x the whole render once motion blur read
   * the frame back; this is a few copies.
   * ponytail: halving steps leave a soft blockiness at big blurs; a real
   * gaussian pass if a look needs creamy bokeh.
   */
  function defocus(paint: () => void, blur: number) {
    // A fade the page has on is the blurred layer's alone, so it goes on last, as that's laid down.
    const faded = ctx.globalAlpha;
    const under = canvasLike(W, H, 0);
    const u0 = under.getContext("2d");
    u0.clearRect(0, 0, W, H);
    u0.drawImage(ctx.canvas, 0, 0);
    layer(() => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, W, H);
    });
    layer(() => {
      ctx.globalAlpha = 1;
      paint();
    });
    // Halve until a pixel is about the blur's size, then draw it back up smoothed.
    let src: any = ctx.canvas;
    let [w, h] = [W, H];
    let i = 1;
    // At least once: drawing the canvas back onto itself would lose the layer.
    while (i === 1 || (W / w < blur / 1.5 && w > 8)) {
      [w, h] = [Math.ceil(w / 2), Math.ceil(h / 2)];
      const c = canvasLike(w, h, i++);
      const c2 = c.getContext("2d");
      c2.clearRect(0, 0, w, h);
      c2.imageSmoothingQuality = "high";
      c2.drawImage(src, 0, 0, w, h);
      src = c;
    }
    layer(() => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, W, H);
      ctx.globalAlpha = 1;
      ctx.drawImage(under, 0, 0);
      ctx.globalAlpha = faded;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(src, 0, 0, w, h, 0, 0, W, H);
    });
  }

  /**
   * A camera for any scene, footage or not. Draw each layer through it with
   * `cam.layer(depth, draw)`: depth 0 is the subject's plane, 1 is far
   * behind (moves half as much), -0.4 is in front. `moves` are named
   * presets on the spring; `shakes` are noise that fades out. With
   * `aperture`, layers away from `focus` blur by how far off they are.
   */
  function view({
    moves = [] as CameraMove[],
    shakes = [] as { at: number; amount?: number }[],
    focus = 0,
    aperture = 0,
    seed = 1,
  } = {}) {
    const cam = cameraAt(t, { moves, shakes, seed });
    return {
      ...cam,
      /** Draw `paint` on a layer `depth` away, moved and blurred by the camera. */
      layer(depth: number, paint: () => void) {
        const placed = () =>
          layer(() => {
            const scale = depthScale(depth, cam);
            const k = 1 / Math.max(0.05, 1 + depth);
            ctx.translate(W / 2, H / 2);
            ctx.rotate(cam.roll);
            ctx.translate(cam.sx * u, cam.sy * u);
            ctx.scale(scale, scale);
            ctx.translate(-W / 2 - cam.x * W * k, -H / 2 - cam.y * H * k);
            paint();
          });
        const blur = Math.abs(depth - focus) * aperture * u;
        if (blur < 1.5) return placed();
        defocus(placed, blur);
      },
      /** Where a point (pixels) on a layer `depth` away is on the canvas, to pin something to it. */
      project: (x: number, y: number, depth = 0) => project(x, y, depth, cam, W, H, u),
    };
  }

  return { view };
}
