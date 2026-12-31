import type { Grade } from "@mockingbird/wire";
import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";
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
  outAt,
  SIDE,
  shown,
  turned,
  WIDE,
  WIDTH,
} from "@/lib/hive";
import { painter } from "@/lib/hive-paint";
import { useDrawn, useFit } from "@/lib/use-drawn";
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
  /** `g` is only read for the brightness it keeps. */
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
    said: (g: Grade) => `green to red ${g[w.a]}, blue to yellow ${g[w.b]}`,
  })),
];

/** The mouse's crosshair, as thin and as small as the puck's, and in its colours. */
const cursor = (line: string, edge: string) =>
  `url("data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns='http://www.w3.org/2000/svg' width='13' height='13'><path d='M6.5 1v11M1 6.5h11' stroke='${edge}' stroke-opacity='.7' stroke-width='2.4'/><path d='M6.5 1.5v10M1.5 6.5h10' stroke='${line}'/></svg>`,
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
  const { width, ratio } = useFit(box);
  const cell = cellIn(width || FULL);
  /**
   * The puck being dragged, and by which finger. `from` is where it was, and (x, y) where the
   * pointer was, when the drag or its fine part began; `most` is how far out it may go.
   */
  const drag = useRef<{
    k: number;
    id: number;
    x: number;
    y: number;
    from: Point;
    puck: Point;
    most: number;
    fine: boolean;
  } | null>(null);
  /** The grade before the last press, whose brightness a drag and a double-click keep. */
  const before = useRef<{ k: number; at: number; g: Grade }>(undefined);
  /** Whether a key has moved one since it was last kept. */
  const keyed = useRef(false);
  const scale = cell / ratio / CELL;

  const paint = useRef<ReturnType<typeof painter>>(undefined);
  const wake = useDrawn(canvas, (now, palette, still, themed) => {
    const cv = canvas.current;
    if (!cv) return false;
    paint.current ??= painter(cv);
    if (themed) {
      const [line, edge] = palette.light ? ["#0b0b10", "#fff"] : ["#fff", "#0b0b10"];
      cv.parentElement?.style.setProperty("--cross", cursor(line, edge));
    }
    const moving = hive.step(now, still);
    paint.current(hive, palette, cell, ratio);
    return moving;
  });

  // Shut in the middle of a drag, it lets go of the puck there.
  useEffect(() => {
    if (!disabled) return;
    drag.current = null;
    hive.drop(performance.now());
    hive.leave();
  }, [hive, disabled]);

  // What the grade says is what shows, but for the one being dragged, which is with the pointer.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new size is drawn again too, and a drag cut short leaves the puck to the grade.
  useEffect(() => {
    HEXAGONS.forEach((h, k) => {
      if (k !== hive.held()) hive.pucks[k] = shown(k, h.puck(g));
    });
    wake();
  }, [hive, g, cell, ratio, disabled, wake]);

  const at = (e: { clientX: number; clientY: number }): Point => {
    const b = comb.current?.getBoundingClientRect();
    return b ? [(e.clientX - b.left) / scale, (e.clientY - b.top) / scale] : [0, 0];
  };
  const hexagon = (k: number) => HEXAGONS[k] as (typeof HEXAGONS)[number];
  const start = (k: number, e: PointerEvent) => {
    const [x, y] = at(e);
    const [cx, cy] = CENTRES[k] as Point;
    const was = drag.current;
    const puck = was?.puck ?? hexagon(k).puck(g);
    // A plain press takes the puck to the pointer; a fine one, and a change to or from fine,
    // goes on from where the puck is.
    const from: Point = was || e.shiftKey ? turned(k, puck) : [(x - cx) / SIDE, (cy - y) / SIDE];
    const most = was || e.shiftKey ? Math.max(1, outAt(from)) : 1;
    drag.current = { k, id: e.pointerId, x, y, from, puck, most, fine: e.shiftKey };
  };
  const follow = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const [x, y] = at(e);
    const by = d.fine ? 0.1 : 1;
    const to: Point = [d.from[0] + ((x - d.x) / SIDE) * by, d.from[1] - ((y - d.y) / SIDE) * by];
    // Near enough to the middle is the middle.
    d.puck = !d.fine && Math.hypot(...to) < 0.05 ? [0, 0] : asked(d.k, to, d.most);
    hive.pucks[d.k] = shown(d.k, d.puck);
    props.onLive(hexagon(d.k).at(...d.puck, before.current?.g ?? g));
    wake();
  };
  const reset = (k: number, was: Grade) => {
    hive.burst(k, performance.now());
    props.onLive(hexagon(k).at(0, 0, was));
    wake();
  };
  const key = (k: number, e: KeyboardEvent) => {
    // It can shut while it has the focus.
    if (disabled) return;
    const by = 0.02 * EDGE * (e.shiftKey ? 10 : e.altKey ? 0.1 : 1);
    const moves: Record<string, Point> = {
      ArrowRight: [by, 0],
      ArrowLeft: [-by, 0],
      ArrowUp: [0, by],
      ArrowDown: [0, -by],
    };
    const m = moves[e.key];
    if (!m && e.key !== "Delete" && e.key !== "Backspace") return;
    e.preventDefault();
    keyed.current = true;
    if (!m) return reset(k, g);
    const h = hexagon(k);
    const from = turned(k, h.puck(g));
    // A fine step can be less than the settings are rounded to: then it's the least that shows.
    for (let n = 1; n <= 10; n++) {
      const to: Point = [from[0] + m[0] * n, from[1] + m[1] * n];
      const next = h.at(...asked(k, to, Math.max(1, outAt(from))), g);
      if (Object.entries(next).every(([name, v]) => g[name as keyof Grade] === v)) continue;
      return props.onLive(next);
    }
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
      // The dimmed names are shut with their hexagons.
      aria-disabled={disabled}
      // In the dock it's `--down` lower, so the canvas, glow and all, starts where the well does,
      // and there's a little of the well under the bottom row's names.
      className="relative h-(--tall) min-w-0 [--down:0px] in-[.dock]:h-[calc(var(--tall)+var(--down)+8px)] in-[.dock]:[--down:var(--glow)]"
      style={
        { "--tall": `${Math.round(end) + 14}px`, "--glow": `${LINE - top}px` } as CSSProperties
      }
    >
      {/* What it's cut into: under the top row's names, which stay on the panel. */}
      <div
        className="well absolute inset-x-0 bottom-0 in-[.dock]:rounded-(--corner)"
        style={{ top: LINE }}
      >
        <div
          ref={comb}
          className={cn("absolute left-1/2 -translate-x-1/2", disabled && "opacity-50")}
          style={{
            top: `calc(${top - LINE}px + var(--down))`,
            width: WIDTH * scale,
            height: HEIGHT * scale,
          }}
          onPointerMove={(e) => {
            if (disabled) return;
            hive.over(...at(e));
            wake();
          }}
          onPointerLeave={() => {
            hive.leave();
            wake();
          }}
        >
          <canvas ref={canvas} className="absolute inset-0 size-full" aria-hidden />
          {HEXAGONS.map((h, k) => {
            const [cx, cy] = CENTRES[k] as Point;
            const [x, y] = h.puck(g);
            const set = x !== 0 || y !== 0;
            const far = set ? Math.min(100, Math.max(1, Math.round(Math.hypot(x, y) * 100))) : 0;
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
                  aria-description="The arrows move it, up towards red. Shift for more, Alt for less, Delete to centre it."
                  aria-disabled={disabled}
                  title={`${h.name} colour: drag towards a colour, Shift for fine, double-click to centre`}
                  data-wheel={h.id}
                  className={cn(
                    // The puck's own cross shows where it is while it's held.
                    "peer absolute -translate-1/2 cursor-(--cross) touch-none outline-none active:cursor-none",
                    disabled && "pointer-events-none",
                  )}
                  style={{
                    left: cx * scale,
                    top: cy * scale,
                    width: WIDE * scale,
                    height: 2 * SIDE * scale,
                    clipPath: PRESSED,
                  }}
                  onPointerDown={(e) => {
                    // One puck at a time: a second finger waits for the first.
                    if (e.button !== 0 || disabled || drag.current) return;
                    e.currentTarget.setPointerCapture(e.pointerId);
                    const was = before.current;
                    // The second press of a double-click keeps what was there before the first.
                    if (was?.k !== k || e.timeStamp - was.at > 500)
                      before.current = { k, at: e.timeStamp, g };
                    hive.grab(k, ...at(e));
                    start(k, e);
                    if (!e.shiftKey) follow(e);
                    wake();
                  }}
                  onPointerMove={(e) => {
                    const d = drag.current;
                    if (d?.id !== e.pointerId || disabled) return;
                    if (e.shiftKey !== d.fine) start(k, e);
                    else follow(e);
                  }}
                  // Let go, or taken away: the system cancels a touch without a pointerup (#956).
                  onLostPointerCapture={(e) => {
                    if (drag.current?.id !== e.pointerId) return;
                    drag.current = null;
                    hive.drop(performance.now());
                    wake();
                    props.onCommit();
                  }}
                  onDoubleClick={() => {
                    if (disabled) return;
                    reset(k, before.current?.g ?? g);
                    props.onCommit();
                  }}
                  onKeyDown={(e) => key(k, e)}
                  onKeyUp={(e) => {
                    if (!keyed.current || !/^(Arrow|Delete|Backspace)/.test(e.key)) return;
                    keyed.current = false;
                    props.onCommit();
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
                    set ? "text-foreground" : "text-muted-foreground",
                    k > 3 && "leading-none",
                  )}
                  style={{
                    left: cx * scale,
                    top: k > 3 ? end + 2 - top : `calc(${-top}px - var(--down))`,
                  }}
                  aria-hidden
                >
                  {h.name}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
