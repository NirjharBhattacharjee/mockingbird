import type { Grade } from "@mockingbird/wire";
import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from "react";
import {
  type Point,
  puckOf,
  WHEELS,
  type WheelName,
  wheelAt,
  ZONE_WHEELS,
  zoneAt,
  zonePuck,
} from "@/lib/grade";
import {
  asked,
  CELL,
  CENTRES,
  createHive,
  DRAWN,
  EDGE,
  HEIGHT,
  SIDE,
  shown,
  WIDE,
  WIDTH,
} from "@/lib/hive";
import { type Palette, painter, paletteAt } from "@/lib/hive-paint";
import { cn } from "@/lib/utils";

export const NAMES: Record<WheelName, string> = {
  lift: "Lift",
  gamma: "Gamma",
  gain: "Gain",
  offset: "Offset",
};

/** The seven hexagons, in the honeycomb's order: what each is called and the settings its puck moves. */
const HEXAGONS: {
  id: string;
  name: string;
  puck: (g: Grade) => Point;
  at: (x: number, y: number, g: Grade) => Partial<Grade>;
  /** Said to a screen reader: the settings in words. */
  said: (g: Grade) => string;
}[] = [
  ...WHEELS.map((w) => ({
    id: w,
    name: NAMES[w],
    puck: (g: Grade) => puckOf(g, w),
    at: (x: number, y: number, g: Grade) => wheelAt(w, x, y, g),
    said: (g: Grade) => (["R", "G", "B"] as const).map((c) => `${c} ${g[`${w}${c}`]}`).join(", "),
  })),
  ...ZONE_WHEELS.map((w) => ({
    id: w.name.toLowerCase(),
    name: w.name,
    puck: (g: Grade) => zonePuck(g, w),
    at: (x: number, y: number) => zoneAt(w, x, y),
    said: (g: Grade) => `a ${g[w.a]}, b ${g[w.b]}`,
  })),
];

/** The system's crosshair, as thin and as small as the puck's. */
const CURSOR = `url("data:image/svg+xml,${encodeURIComponent(
  "<svg xmlns='http://www.w3.org/2000/svg' width='13' height='13'><path d='M6.5 1v11M1 6.5h11' stroke='#0b0b10' stroke-opacity='.7' stroke-width='2.4'/><path d='M6.5 1.5v10M1.5 6.5h10' stroke='#fff'/></svg>",
)}") 6 6, crosshair`;

const CORNERS = [30, 90, 150, 210, 270, 330].map((d) => (d * Math.PI) / 180);
/** A hexagon's corners `r` from the middle of a box, as `at` writes each. */
const corners = (at: (x: number, y: number) => string, r = 1) =>
  CORNERS.map((a) => at(Math.cos(a) * r, Math.sin(a) * r)).join(",");
/** What can be pressed of a hexagon's box: its pixels, so a press in the gap between two does nothing. */
const PRESSED = `polygon(${corners(
  (x, y) => `${50 + (x * 100 * SIDE) / WIDE}% ${50 + y * 50}%`,
  DRAWN,
)})`;
/** Its focus ring, in the gap round it. */
const RING = corners((x, y) => `${(x * SIDE).toFixed(2)},${(y * SIDE).toFixed(2)}`);

/** Its width with nothing round it, at full size, and the most it's drawn at in a page of one column. */
const FULL = 4 * WIDE;
const MOST = 400;
/** The line the top row's names are on (`Section` has the same), and the bottom row's under it. */
const LINE = 26;

/**
 * How many of the screen's pixels one of the honeycomb's takes, in a box `width` across. Whole
 * ones, so every pixel is as sharp and as big as the next.
 */
const cellIn = (width: number) =>
  Math.max(1, Math.floor(((Math.min(width, MOST) + 0.01) * devicePixelRatio * CELL) / FULL));

/**
 * The seven colour controls of the Hex page as one honeycomb, drawn on one canvas (`lib/hive.ts`):
 * Lift, Gamma, Gain and Offset, with Shadows, Midtones and Highlights nested under them. In each,
 * drag the puck towards a colour to add it (Shift for fine), double-click to centre it, or use
 * the arrows (Shift by ten steps, Alt by a tenth). Red is at the top, as on the vectorscope.
 */
export function Honeycomb(props: {
  g: Grade;
  onLive: (p: Partial<Grade>) => void;
  onCommit: () => void;
  disabled?: boolean;
}) {
  const { g, disabled } = props;
  const box = useRef<HTMLDivElement>(null);
  const comb = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [hive] = useState(createHive);
  const [fit, setFit] = useState({ cell: CELL * devicePixelRatio, ratio: devicePixelRatio });
  const size = useRef(fit);
  size.current = fit;
  const wake = useRef(() => {});
  /** The puck being dragged: where it and the pointer were when the drag, or its fine part, began. */
  const drag = useRef<{ x: number; y: number; from: Point; fine: boolean } | null>(null);
  const scale = fit.cell / fit.ratio / CELL;

  // Draws while something moves, sixty times a second whatever the screen does, and then stops.
  useEffect(() => {
    const cv = canvas.current;
    if (!cv) return;
    const paint = painter(cv);
    const calm = matchMedia("(prefers-reduced-motion: reduce)");
    const dark = matchMedia("(prefers-color-scheme: dark)");
    let palette: Palette | undefined;
    let asleep = true;
    let frame = 0;
    let last = 0;
    const draw = (now: number) => {
      if (now - last < 12) {
        frame = requestAnimationFrame(draw);
        return;
      }
      last = now;
      palette ??= paletteAt(cv);
      asleep = !hive.step(now, calm.matches);
      paint(hive, palette, size.current.cell, size.current.ratio);
      if (!asleep) frame = requestAnimationFrame(draw);
    };
    wake.current = () => {
      if (!asleep) return;
      asleep = false;
      frame = requestAnimationFrame(draw);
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
  }, [hive]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const [cell, ratio] = [cellIn(el.clientWidth), devicePixelRatio];
      setFit((was) => (was.cell === cell && was.ratio === ratio ? was : { cell, ratio }));
    };
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    // Another screen, or the page zoomed: as wide as before, with other pixels.
    addEventListener("resize", measure);
    return () => {
      seen.disconnect();
      removeEventListener("resize", measure);
    };
  }, []);

  // What the grade says is what shows, but for the one being dragged, which is with the pointer.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new size is drawn again too.
  useEffect(() => {
    HEXAGONS.forEach((h, k) => {
      if (k !== hive.held()) hive.pucks[k] = shown(k, h.puck(g));
    });
    wake.current();
  }, [hive, g, fit]);

  const at = (e: { clientX: number; clientY: number }): Point => {
    const b = comb.current?.getBoundingClientRect();
    return b ? [(e.clientX - b.left) / scale, (e.clientY - b.top) / scale] : [0, 0];
  };
  /** Puts hexagon `k`'s puck where it's asked for, held to the hexagon, and sends its settings. */
  const put = (k: number, to: Point) => {
    const h = HEXAGONS[k];
    if (!h) return;
    const puck = asked(k, to);
    hive.pucks[k] = shown(k, puck);
    props.onLive(h.at(...puck, g));
    wake.current();
  };
  const follow = (k: number, e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const [x, y] = at(e);
    if (d.fine) {
      const [u, v] = d.from;
      return put(k, [u + (x - d.x) / SIDE / 10, v - (y - d.y) / SIDE / 10]);
    }
    const [cx, cy] = CENTRES[k] as Point;
    const to: Point = [(x - cx) / SIDE, (cy - y) / SIDE];
    // Near enough to the middle is the middle.
    put(k, Math.hypot(...to) < 0.05 ? [0, 0] : to);
  };
  const start = (k: number, e: PointerEvent) => {
    const [x, y] = at(e);
    drag.current = { x, y, from: hive.pucks[k] as Point, fine: e.shiftKey };
  };
  const reset = (k: number) => {
    hive.burst(k, performance.now());
    put(k, [0, 0]);
  };
  const key = (k: number, e: KeyboardEvent) => {
    const by = 0.02 * EDGE * (e.shiftKey ? 10 : e.altKey ? 0.1 : 1);
    const moves: Record<string, Point> = {
      ArrowRight: [by, 0],
      ArrowLeft: [-by, 0],
      ArrowUp: [0, by],
      ArrowDown: [0, -by],
    };
    const m = moves[e.key];
    const [u, v] = shown(k, (HEXAGONS[k] as (typeof HEXAGONS)[number]).puck(g));
    if (m) put(k, [u + m[0], v + m[1]]);
    else if (e.key === "Delete" || e.key === "Backspace") reset(k);
    else return;
    e.preventDefault();
  };

  // The box the canvas fills, a glow's width wider than the honeycomb on every side.
  const top = Math.round(LINE - ((CENTRES[0] as Point)[1] - SIDE) * scale);
  const end = top + ((CENTRES[6] as Point)[1] + SIDE) * scale;

  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset's own box can't be sized like this.
    <div
      ref={box}
      role="group"
      aria-label="Colour"
      className="relative min-w-0"
      style={{ height: Math.round(end) + 14 }}
    >
      <div
        ref={comb}
        className={cn("absolute left-1/2 -translate-x-1/2", disabled && "opacity-50")}
        style={{ top, width: WIDTH * scale, height: HEIGHT * scale }}
        onPointerMove={(e) => {
          if (disabled) return;
          hive.over(...at(e));
          wake.current();
        }}
        onPointerLeave={() => {
          hive.leave();
          wake.current();
        }}
      >
        <canvas ref={canvas} className="absolute inset-0 size-full" aria-hidden />
        {HEXAGONS.map((h, k) => {
          const [cx, cy] = CENTRES[k] as Point;
          const [x, y] = h.puck(g);
          const far = Math.min(100, Math.round(Math.hypot(x, y) * 100));
          return (
            <div key={h.id} className="contents">
              <div
                role="slider"
                tabIndex={disabled ? -1 : 0}
                aria-label={`${h.name} colour`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={far}
                aria-valuetext={h.said(g)}
                aria-disabled={disabled}
                title={`${h.name} colour: drag towards a colour, Shift for fine, double-click to centre`}
                data-wheel={h.id}
                className={cn(
                  "peer absolute -translate-1/2 touch-none outline-none",
                  disabled && "pointer-events-none",
                )}
                style={{
                  left: cx * scale,
                  top: cy * scale,
                  width: WIDE * scale,
                  height: 2 * SIDE * scale,
                  clipPath: PRESSED,
                  cursor: CURSOR,
                }}
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  e.currentTarget.style.cursor = "none";
                  hive.grab(k, ...at(e));
                  start(k, e);
                  if (!e.shiftKey) follow(k, e);
                  wake.current();
                }}
                onPointerMove={(e) => {
                  const d = drag.current;
                  if (!d || disabled) return;
                  if (e.shiftKey !== d.fine) start(k, e);
                  else follow(k, e);
                }}
                // Let go, or taken away: the system cancels a touch without a pointerup (#956).
                onLostPointerCapture={(e) => {
                  e.currentTarget.style.cursor = CURSOR;
                  if (!drag.current) return;
                  drag.current = null;
                  hive.drop(performance.now());
                  wake.current();
                  props.onCommit();
                }}
                onDoubleClick={() => {
                  reset(k);
                  props.onCommit();
                }}
                onKeyDown={(e) => key(k, e)}
                onKeyUp={(e) => {
                  if (/^(Arrow|Delete|Backspace)/.test(e.key)) props.onCommit();
                }}
              />
              <svg
                viewBox={`${-WIDE / 2} ${-SIDE} ${WIDE} ${2 * SIDE}`}
                className="pointer-events-none absolute -translate-1/2 overflow-visible fill-none stroke-2 stroke-ring opacity-0 peer-focus-visible:opacity-100"
                style={{
                  left: cx * scale,
                  top: cy * scale,
                  width: WIDE * scale,
                  height: 2 * SIDE * scale,
                }}
                aria-hidden
              >
                <polygon points={RING} vectorEffect="non-scaling-stroke" />
              </svg>
              <span
                className={cn(
                  "pointer-events-none absolute -translate-x-1/2 font-medium text-(length:--text-label) transition-colors duration-(--dur-1) peer-focus:text-foreground",
                  far ? "text-foreground" : "text-muted-foreground",
                  k > 3 && "leading-none",
                )}
                style={{ left: cx * scale, top: (k > 3 ? end + 2 : 0) - top }}
                aria-hidden
              >
                {h.name}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
