import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { type Palette, paletteAt } from "./hive-paint";

/** What the controls drawn in pixels share: their frames, their theme and their size. */

/**
 * Draws while `draw` says something still moves, sixty times a second whatever the screen does,
 * and then stops. The function it gives back wakes it. `still` is reduced motion, and `themed` is
 * true the first time a palette is drawn with.
 */
export function useDrawn(
  canvas: RefObject<HTMLCanvasElement | null>,
  draw: (now: number, palette: Palette, still: boolean, themed: boolean) => boolean,
): () => void {
  const latest = useRef(draw);
  latest.current = draw;
  const wake = useRef(() => {});

  useEffect(() => {
    const cv = canvas.current;
    if (!cv) return;
    const calm = matchMedia("(prefers-reduced-motion: reduce)");
    const dark = matchMedia("(prefers-color-scheme: dark)");
    let palette: Palette | undefined;
    let asleep = true;
    let frame = 0;
    let last = 0;
    const tick = (now: number) => {
      if (now - last < 12) {
        frame = requestAnimationFrame(tick);
        return;
      }
      last = now;
      const themed = !palette;
      palette ??= paletteAt(cv);
      asleep = !latest.current(now, palette, calm.matches, themed);
      if (!asleep) frame = requestAnimationFrame(tick);
    };
    wake.current = () => {
      if (!asleep) return;
      asleep = false;
      frame = requestAnimationFrame(tick);
    };
    const themed = () => {
      palette = undefined;
      wake.current();
    };
    // The second is the end of a theme's fade, when the ground behind it has its new colour.
    const seen = new MutationObserver(themed);
    seen.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "data-theming"],
    });
    dark.addEventListener("change", themed);
    return () => {
      cancelAnimationFrame(frame);
      seen.disconnect();
      dark.removeEventListener("change", themed);
      wake.current = () => {};
    };
  }, [canvas]);

  return useCallback(() => wake.current(), []);
}

/**
 * How wide `box` is and how many of the screen's pixels one of the page's takes, kept up to date.
 * The width is 0 until it's first measured, which is before anything is seen.
 */
export function useFit(box: RefObject<HTMLElement | null>): { width: number; ratio: number } {
  const [fit, setFit] = useState(() => ({ width: 0, ratio: devicePixelRatio }));

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const [width, ratio] = [el.clientWidth, devicePixelRatio];
      setFit((was) => (was.width === width && was.ratio === ratio ? was : { width, ratio }));
    };
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    // Another screen, or the page zoomed: as wide as before, with other pixels.
    const pixels = matchMedia(`(resolution: ${fit.ratio}dppx)`);
    pixels.addEventListener("change", measure);
    return () => {
      seen.disconnect();
      pixels.removeEventListener("change", measure);
    };
  }, [box, fit.ratio]);

  return fit;
}
