// The page: a canvas the size of the video, its pictures loaded, and motion blur.

import { GRAIN, PAPER, TAPE } from "../assets.ts";

const pictures = new Map<string, any>();

/**
 * A picture file, as an <img> to draw. Call it as the page loads (at the
 * top of its script), so the page waits for it before the first frame; a
 * picture asked for first while drawing hasn't loaded, and is an error.
 */
export function picture(path: string) {
  let img = pictures.get(path);
  if (!img && document.readyState === "complete") {
    throw new Error(`${path} wasn't loaded with the page: call picture() for it as the page loads`);
  }
  if (!img) {
    img = new Image();
    img.src = path;
    img.hidden = true;
    document.documentElement.append(img);
    pictures.set(path, img);
    return img;
  }
  if (!img.complete) {
    throw new Error(`${path} hasn't loaded: call picture() for it as the page loads`);
  }
  return img;
}

let under: any; // the canvas `beneath` paints on, kept between frames

/**
 * Puts what `paint(c)` draws under what `ctx` already holds, for a card that fades out over nothing
 * (#800): the theme's whole backdrop, glows included, not the black of an empty frame. `paint` draws
 * on a canvas of its own first, since the glows blend with `screen`; `destination-over` then joins
 * it under the card, keeping the card's own alpha.
 */
export function beneath(ctx: any, paint: (c: any) => void) {
  const { width, height } = ctx.canvas;
  if (!under) under = document.createElement("canvas");
  under.width = width; // sizing it clears it
  under.height = height;
  paint(under.getContext("2d"));
  ctx.save();
  ctx.globalCompositeOperation = "destination-over";
  ctx.drawImage(under, 0, 0);
  ctx.restore();
}

/**
 * Sets the page up for a kit draw function, as the canvas engine ran one: a
 * canvas the size of the video, the video's frames, if it's given one, drawn first on each frame from a fresh canvas state, then `draw(ctx, t, m)`.
 * `audio(m)` gives the sounds, as `mockingbird.audio` takes them.
 *
 * `blur` turns on motion blur (#274): each frame is drawn `samples` times,
 * spread over the `shutter` (a share of a frame; 0.5 is film's 180°) before
 * it, and averaged, so whatever moves smears along its path. It costs about
 * `samples` times the drawing.
 */
export function page(
  draw: (ctx: any, t: number, m: any) => void,
  {
    audio,
    blur,
  }: {
    audio?: (m: any) => unknown[];
    blur?: boolean | { samples?: number; shutter?: number };
  } = {},
) {
  const m = (globalThis as any).mockingbird;
  const canvas = document.createElement("canvas");
  canvas.width = m.width;
  canvas.height = m.height;
  canvas.style.cssText = "position:absolute;left:0;top:0";
  document.body.append(canvas);
  const ctx: any = canvas.getContext("2d");
  // Only if there is one: a page over a project's clips stays see-through unless it says `true` (#978).
  m.drawVideo ??= "given";
  if (audio) m.audio = audio(m);
  picture(GRAIN);
  picture(PAPER);
  picture(TAPE);
  const frame = (c: any, t: number) => {
    c.reset();
    if (m.video) c.drawImage(m.video, 0, 0, m.width, m.height);
    return draw(c, t, m);
  };
  const { samples = 4, shutter = 0.5 } = blur === true ? {} : blur || { samples: 1 };
  if (samples <= 1) {
    m.draw = (t: number) => frame(ctx, t);
    return;
  }
  // Each sample is drawn on the page's own canvas and added to `sum`: a blur
  // filter drawn straight onto a canvas that isn't shown took 25x as long.
  const sum = new OffscreenCanvas(m.width, m.height);
  // In 16 bits a channel, or adding up the shares rounds a dark gradient's shades together. A
  // browser that doesn't know the option ignores it and gives 8.
  const sctx: any = sum.getContext("2d", { colorType: "float16" } as any);
  m.draw = async (t: number) => {
    // A running average: the ones before keep i/(i+1), and sample i is added at 1/(i+1). Laid over
    // them instead, a see-through sample would leave them as strong as they were.
    sctx.reset();
    for (let i = 0; i < samples; i++) {
      // Not before 0: there's nothing there, so a first frame would come out faint.
      await frame(ctx, Math.max(0, t - (shutter / m.fps) * (i / (samples - 1))));
      sctx.globalCompositeOperation = "destination-in";
      sctx.globalAlpha = i / (i + 1);
      sctx.fillRect(0, 0, m.width, m.height);
      sctx.globalCompositeOperation = "lighter";
      sctx.globalAlpha = 1 / (i + 1);
      sctx.drawImage(canvas, 0, 0);
    }
    ctx.reset();
    ctx.drawImage(sum, 0, 0);
  };
}
