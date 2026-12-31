import { type RefObject, useEffect, useRef, useState } from "react";
import { paletteAt } from "@/lib/hive-paint";
import { paintScope } from "@/lib/scope-paint";
import { H, type Scope as Kind, PAD, SCOPES, TALL, W } from "@/lib/scopes";
import { Choices } from "./choice";
import { Section } from "./section";

const NAMES: Record<Kind, string> = {
  waveform: "Wave",
  parade: "Parade",
  vectorscope: "Vector",
  levels: "Levels",
};
/** Each in full: a button's tooltip, and what a screen reader says of the picture. */
const LONG: Record<Kind, string> = {
  waveform: "Waveform",
  parade: "RGB parade",
  vectorscope: "Vectorscope",
  levels: "Levels",
};
/** How long a picture's longer side is read at most, in px: plenty for a scope, and quick. */
const READ = 512;

/** The pixels of the picture at `src`, neither side over `READ` and never blown up. */
async function pixels(src: string) {
  const img = new Image();
  img.src = src;
  await img.decode();
  const { naturalWidth, naturalHeight } = img;
  const by = Math.min(1, READ / Math.max(1, naturalWidth, naturalHeight));
  const w = Math.max(1, Math.round(naturalWidth * by));
  const h = Math.max(1, Math.round(naturalHeight * by));
  const c = Object.assign(document.createElement("canvas"), { width: w, height: h }).getContext(
    "2d",
    { willReadFrequently: true },
  );
  if (!c) return;
  c.drawImage(img, 0, 0, w, h);
  return c.getImageData(0, 0, w, h);
}

/** The page's theme, and whether it's night, which Classic follows with no other theme set. */
function useTheme() {
  const [theme, setTheme] = useState("");
  useEffect(() => {
    const html = document.documentElement;
    const dark = matchMedia("(prefers-color-scheme: dark)");
    // Changes again at the end of a theme's fade, when the ground has its new colour.
    const read = () =>
      setTheme(`${html.dataset.theme} ${"theming" in html.dataset} ${dark.matches}`);
    const seen = new MutationObserver(read);
    seen.observe(html, { attributes: true, attributeFilter: ["data-theme", "data-theming"] });
    dark.addEventListener("change", read);
    read();
    return () => {
      seen.disconnect();
      dark.removeEventListener("change", read);
    };
  }, []);
  return theme;
}

/** How many of the screen's pixels one of the scope's takes in `box`, from 1 to 4; 0 until it's measured. */
function useScale(box: RefObject<HTMLDivElement | null>) {
  const [fit, setFit] = useState({ width: 0, ratio: devicePixelRatio });
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const [width, ratio] = [el.clientWidth, devicePixelRatio];
      // Hidden, it has no width: what's drawn stays.
      if (!width) return;
      setFit((was) => (was.width === width && was.ratio === ratio ? was : { width, ratio }));
    };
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
  // The box is as wide as the field's canvas, all `W` of it.
  return fit.width && Math.min(4, Math.max(1, (fit.width * fit.ratio) / W));
}

/**
 * A scope, drawn from the picture the player shows (`src`), with a picker for which. Wide, it's
 * beside the page.
 */
export function Scopes(props: { src?: string }) {
  const { src } = props;
  const [kind, setKind] = useState<Kind>("waveform");
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const theme = useTheme();
  const z = useScale(box);
  /** The picture last read, kept for another scope, size or theme. */
  const read = useRef<{ src: string; px: ReturnType<typeof pixels> }>(undefined);
  /** The scope on the canvas. */
  const drawn = useRef<Kind>(undefined);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new theme has new colours to draw with.
  useEffect(() => {
    let gone = false;
    let frame = 0;
    const cv = canvas.current;
    if (!cv || !z) return;
    const paint = (px?: ImageData) => {
      paintScope(cv, kind, px, paletteAt(cv), z);
      // Another scope fades in. A new picture doesn't, or a drag would flicker.
      const other = drawn.current && drawn.current !== kind;
      drawn.current = kind;
      if (other && !matchMedia("(prefers-reduced-motion: reduce)").matches)
        cv.animate([{ opacity: 0.25 }, { opacity: 1 }], { duration: 220, easing: "ease-out" });
    };
    // On the next frame, when a new theme's ground is there to be read.
    const draw = (px?: ImageData) => {
      if (!gone) frame = requestAnimationFrame(() => paint(px));
    };
    const stop = () => {
      gone = true;
      cancelAnimationFrame(frame);
    };
    if (!src) {
      draw();
      return stop;
    }
    if (read.current?.src !== src) read.current = { src, px: pixels(src) };
    const one = read.current;
    // A picture that won't load leaves the resting field, and is asked for again next time.
    void one.px.then(draw, () => {
      if (read.current === one) read.current = undefined;
      draw();
    });
    return stop;
  }, [src, kind, theme, z]);
  return (
    <Section
      name="Scope"
      well
      // In the dock its column is 288 px, the scope's 262 and as much room either side.
      className="@4xl/colour:w-[262px] @4xl/colour:in-[.dock]:w-auto @4xl/colour:in-[.dock]:px-3.25 @6xl/colour:in-[.dock]:px-3.25"
      actions={
        <Choices
          label="Which scope"
          value={kind}
          onPick={setKind}
          options={SCOPES.map((k) => ({ value: k, name: NAMES[k], title: LONG[k] }))}
        />
      }
    >
      <div
        ref={box}
        className="relative mx-auto w-full max-w-[400px]"
        style={{ aspectRatio: `${W} / ${TALL}` }}
      >
        {/* Its margin above and below the field hangs out of the box, for the light there. */}
        <canvas
          ref={canvas}
          role="img"
          aria-label={`${LONG[kind]} of the picture in the player`}
          data-scope={kind}
          className="pointer-events-none absolute left-0 block w-full"
          style={{ top: `${(-PAD / TALL) * 100}%`, height: `${(H / TALL) * 100}%` }}
        />
      </div>
    </Section>
  );
}
