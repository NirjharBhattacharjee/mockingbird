import { CURVE_POINTS, type Grade, type GradeCurve } from "@mockingbird/wire";
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  colsIn,
  createField,
  HEIGHT,
  movedTo,
  offOf,
  PAD,
  placeOf,
  pointAt,
  readAt,
  widthOf,
} from "@/lib/curve-field";
import { fieldPainter } from "@/lib/curve-paint";
import { curveText, type Point, points } from "@/lib/grade";
import { CELL } from "@/lib/pixels";
import { useDrawn, useFit } from "@/lib/use-drawn";
import { cn } from "@/lib/utils";
import { Choices } from "./choice";
import { CurveText } from "./curve-text";
import { SECONDARY } from "./secondary";
import { Section } from "./section";

/**
 * One curve an editor edits. A `flat` curve is saved as a line across the middle until it's moved
 * (y 0.5 changes nothing), and a `wrap` one comes back to where it began, as hue does.
 */
export type Channel = { k: GradeCurve; name: string; flat?: boolean; wrap?: boolean };
const CHANNELS: Channel[] = [
  { k: "curve", name: "Luma" },
  { k: "curveR", name: "Red" },
  { k: "curveG", name: "Green" },
  { k: "curveB", name: "Blue" },
];
/** What a hue curve is called on the page. Its own name is in its tooltip and said after. */
const SHORT: Partial<Record<GradeCurve, string>> = {
  hueHue: "Hue",
  hueSat: "Saturation",
  hueLuma: "Brightness",
};
/** How near a point a press takes it, in the page's pixels at full size. */
const HIT = 11;
/** How far out of the field its focus ring is, clear of the pixels. */
const OUT = 3;

/** The focus ring of a field `w` wide: a long hexagon, its two tips on the middle line. */
function ring(w: number): string {
  const slope = Math.sqrt(3);
  const h = HEIGHT / 2 + OUT;
  const tip = (OUT * 2) / slope;
  const top = h / slope - tip;
  const mid = HEIGHT / 2;
  const at: Point[] = [
    [-tip, mid],
    [top, mid - h],
    [w - top, mid - h],
    [w + tip, mid],
    [w - top, mid + h],
    [top, mid + h],
  ];
  return at.map((p) => p.map((n) => n.toFixed(2)).join(",")).join(" ");
}

/**
 * The Curves page: the four curves of the picture's light (luma and each colour) beside the
 * five that set one thing against another (`SECONDARY`).
 */
export function Curves(props: {
  g: Grade;
  onLive: (p: Partial<Grade>) => void;
  onCommit: () => void;
  disabled?: boolean;
}) {
  return (
    // The hue curves' five names need the more room, which a narrow dock with a wide font hasn't in halves.
    <div className="parts grid min-w-0 flex-1 grid-cols-1 gap-x-6 gap-y-4 in-[.dock]:gap-px @4xl/colour:grid-cols-2 @4xl/colour:@max-[68rem]/colour:in-[.dock]:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <CurveEditor {...props} label="Curve" heading="Light" channels={CHANNELS} />
      <CurveEditor {...props} label="Secondary curve" heading="Colour" channels={SECONDARY} />
    </div>
  );
}

/**
 * A set of curves, one edited at a time, in a field of pixels (`lib/curve-field.ts`). It shows
 * how far a curve is from no change: a line across the middle, pulled up or down. Click to add a
 * point, drag one to move it, double-click one to take it off. The ends stay at the left and
 * right tips. With the field focused, `[` and `]` pick a point, the arrows move it (Shift by ten
 * steps, Alt by a tenth) and Delete takes it off. Its points can be typed too, as `x/y` pairs.
 */
export function CurveEditor(props: {
  g: Grade;
  label: string;
  heading: string;
  channels: Channel[];
  onLive: (p: Partial<Grade>) => void;
  onCommit: () => void;
  disabled?: boolean;
}) {
  const { channels, disabled } = props;
  const [ch, setCh] = useState<GradeCurve>(channels[0]?.k ?? "curve");
  /** The point picked, or -1 until one is touched or a key is pressed. */
  const [sel, setSel] = useState(-1);
  /** The curve it's picked on. Changed from elsewhere, by a reset or by typing, none is. */
  const on = useRef("");
  const box = useRef<HTMLDivElement>(null);
  const control = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  /**
   * The point being dragged, and by which finger. `ps` is the curve when it was pressed, `x` and
   * `off` where the point was then and `by` where the pointer was. `now` is where it shows.
   */
  const drag = useRef<{
    id: number;
    i: number;
    ps: Point[];
    x: number;
    off: number;
    by: { x: number; off: number };
    now: Point;
  } | null>(null);
  /** Whether a key has changed the curve since it was last kept. */
  const keyed = useRef(false);
  /**
   * The height the left and right arrows keep. A light curve's point held at the top or the
   * bottom on the way has another, which would be lost on the way back.
   */
  const level = useRef<{ i: number; text: string; off: number }>(undefined);

  const here = channels.find((c) => c.k === ch) ?? (channels[0] as Channel);
  const { flat = false, wrap = false } = here;
  const ps = points(props.g[ch], flat);
  const picked = on.current === props.g[ch] && sel < ps.length ? sel : -1;

  // Whole pixels of the screen, so each of the field's is as sharp and as big as the next. Never
  // rounded up: its row has room for full size and no more.
  const { width, ratio } = useFit(box);
  const cell = Math.max(1, Math.floor(CELL * ratio + 0.01));
  const scale = cell / ratio / CELL;
  const cols = colsIn(width / scale);
  const wide = widthOf(cols);
  const field = useMemo(() => createField(cols), [cols]);

  const paint = useRef<ReturnType<typeof fieldPainter>>(undefined);
  const wake = useDrawn(canvas, (now, palette, still) => {
    const cv = canvas.current;
    // Nothing to draw before it has a width.
    if (!cv || !width || !field.shown()) return false;
    paint.current ??= fieldPainter(cv);
    const moving = field.step(now, still);
    const places = ps.map((p) => placeOf(cols, flat, p));
    paint.current(field, palette, cell, ratio, places, picked);
    return moving;
  });

  // What the grade says is what shows. The other curves that change something are in it too.
  const all = channels.map((c) => props.g[c.k]).join("|");
  // biome-ignore lint/correctness/useExhaustiveDependencies: shown again whenever any curve, the point picked or the size changes.
  useEffect(() => {
    const shown = (c: Channel) => ({
      k: c.k,
      flat: !!c.flat,
      wrap: !!c.wrap,
      ps: points(props.g[c.k], c.flat),
    });
    const others = channels.filter((c) => c.k !== ch && props.g[c.k] !== "").map(shown);
    field.show({ ...shown(here), others });
    wake();
  }, [field, wake, all, ch, picked, width, cell, ratio]);

  /** Lets go of the point, if one is held, with a ripple from where it is. */
  const letGo = () => {
    const d = drag.current;
    if (!d) return false;
    drag.current = null;
    keyed.current = false;
    field.drop(...d.now, performance.now());
    wake();
    return true;
  };
  // Shut in the middle of a drag, it lets go of the point there.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when it shuts.
  useEffect(() => {
    if (!disabled) return;
    letGo();
    field.leave();
    wake();
  }, [field, wake, disabled]);

  const put = (next: Point[]) => {
    // Read back rounded, so a line dragged to where it began is no change at all.
    const text = curveText(points(curveText(next, flat), flat), flat);
    on.current = text;
    props.onLive({ [ch]: text } as Partial<Grade>);
  };
  /** Where the pointer is on the canvas. */
  const at = (e: { clientX: number; clientY: number }): Point => {
    const b = control.current?.getBoundingClientRect();
    return b ? [(e.clientX - b.left) / scale + PAD, (e.clientY - b.top) / scale + PAD] : [0, 0];
  };
  /** The point nearest to a place, or -1 when none is near enough to take. */
  const near = ([x, y]: Point) => {
    const far = ps.map((p) => {
      const [a, b] = placeOf(cols, flat, p);
      return Math.hypot(a - x, b - y);
    });
    const least = Math.min(...far);
    return least <= HIT ? far.indexOf(least) : -1;
  };
  const remove = (i: number) => {
    if (i <= 0 || i >= ps.length - 1) return;
    put(ps.filter((_, n) => n !== i));
    setSel(i - 1);
  };
  const key = (e: KeyboardEvent) => {
    // It can shut while it has the focus, and a point being dragged is the pointer's.
    if (disabled || drag.current) return;
    const i = Math.max(0, picked);
    const p = ps[i] as Point;
    const pick = (n: number) => {
      on.current = props.g[ch];
      setSel(n);
    };
    const by = 0.01 * (e.shiftKey ? 10 : e.altKey ? 0.1 : 1);
    const moves: Record<string, Point> = {
      ArrowRight: [by, 0],
      ArrowLeft: [-by, 0],
      ArrowUp: [0, by],
      ArrowDown: [0, -by],
    };
    const m = moves[e.key];
    if (e.key === "[" || e.key === "]") {
      // With none picked, the first is the left end or the right one.
      pick(e.key === "]" ? (picked + 1) % ps.length : (i - 1 + ps.length) % ps.length);
    } else if (m) {
      pick(i);
      const was = level.current;
      const kept = m[0] && was?.i === i && was.text === props.g[ch];
      const off = kept ? was.off : offOf(flat, p) + m[1];
      put(movedTo(ps, i, p[0] + m[0], off, { flat, wrap }));
      level.current = m[0] ? { i, text: on.current, off } : undefined;
      keyed.current = true;
    } else if (e.key === "Delete" || e.key === "Backspace") {
      remove(i);
      keyed.current = true;
    } else return;
    e.preventDefault();
  };

  return (
    <Section
      name={props.heading}
      // The well is taller than six rows.
      className="@4xl/colour:in-[.dock]:grid-rows-[26px_auto]"
      actions={
        <Choices
          label={props.label}
          value={ch}
          onPick={(k) => {
            if (k === ch) return;
            // A finger can still be holding a point of the curve that was here.
            if (letGo()) props.onCommit();
            setCh(k);
            setSel(-1);
            field.ripple(PAD + wide / 2, PAD + HEIGHT / 2, performance.now());
            wake();
          }}
          options={channels.map((c) => {
            const name = SHORT[c.k] ?? c.name;
            const changed = props.g[c.k] !== "";
            const said = [name !== c.name && c.name, changed && "changed"];
            return {
              value: c.k,
              name,
              title: `${c.name} curve`,
              said: said.flatMap((w) => (w ? `, ${w}` : [])).join(""),
              changed,
            };
          })}
        />
      }
    >
      {/* Its padding is room for the glow and the points at the two tips. */}
      <div className="well in-[.dock]:overflow-clip in-[.dock]:rounded-(--corner) in-[.dock]:px-3.5 in-[.dock]:py-3">
        <div
          ref={box}
          className={cn("relative w-full", disabled && "pointer-events-none opacity-50")}
          style={{ height: HEIGHT * scale }}
        >
          {/* The curve is drawn, so its box is the control and says how its keys work. */}
          <div
            ref={control}
            tabIndex={disabled ? -1 : 0}
            role="application"
            aria-label={`${here.name} curve: [ and ] pick a point, arrows move it, Delete takes it off`}
            aria-disabled={disabled}
            className="group/field absolute top-0 h-full cursor-crosshair touch-none select-none outline-none"
            // In the middle, on a whole pixel of the screen.
            style={{
              left: Math.round(((width - wide * scale) / 2) * ratio) / ratio,
              width: wide * scale,
            }}
            onPointerDown={(e) => {
              // One point at a time: a second finger waits for the first.
              if (e.button !== 0 || disabled || drag.current) return;
              const to = at(e);
              const by = readAt(cols, to);
              let i = near(to);
              let from = ps;
              let { x, off } = by;
              if (i < 0) {
                if (ps.length >= CURVE_POINTS) return;
                // The engine refuses two points at one x: none closer than the gap a drag keeps.
                if (ps.some((p) => Math.abs(p[0] - x) < 0.01)) return;
                const p = pointAt(flat, x, off);
                from = [...ps, p].sort((a, b) => a[0] - b[0]);
                i = from.indexOf(p);
                put(from);
              } else {
                const p = ps[i] as Point;
                on.current = props.g[ch];
                x = p[0];
                off = offOf(flat, p);
              }
              e.currentTarget.setPointerCapture(e.pointerId);
              const now = placeOf(cols, flat, from[i] as Point);
              drag.current = { id: e.pointerId, i, ps: from, x, off, by, now };
              setSel(i);
              field.grab(...to);
              wake();
            }}
            onPointerMove={(e) => {
              if (disabled) return;
              const d = drag.current;
              if (d && d.id !== e.pointerId) return;
              const to = at(e);
              field.over(...to);
              wake();
              if (!d) return;
              // By as far as the pointer has gone, so nothing jumps when it's pressed off its middle.
              const { x, off } = readAt(cols, to);
              const next = movedTo(d.ps, d.i, d.x + x - d.by.x, d.off + off - d.by.off, {
                flat,
                wrap,
              });
              d.now = placeOf(cols, flat, next[d.i] as Point);
              put(next);
            }}
            onPointerLeave={() => {
              field.leave();
              wake();
            }}
            // Let go, or taken away: the system cancels a touch without a pointerup (#956).
            onLostPointerCapture={(e) => {
              if (drag.current?.id === e.pointerId && letGo()) props.onCommit();
            }}
            onDoubleClick={(e) => {
              if (disabled) return;
              const i = near(at(e));
              if (i <= 0 || i >= ps.length - 1) return;
              remove(i);
              props.onCommit();
            }}
            onKeyDown={key}
            onKeyUp={(e) => {
              if (!keyed.current || !/^(Arrow|Delete|Backspace)/.test(e.key)) return;
              // A drag begun since keeps both when it's let go.
              if (drag.current) return;
              keyed.current = false;
              props.onCommit();
            }}
          >
            <canvas
              ref={canvas}
              className="pointer-events-none absolute"
              style={{
                left: -PAD * scale,
                top: -PAD * scale,
                width: (wide + 2 * PAD) * scale,
                height: (HEIGHT + 2 * PAD) * scale,
              }}
              aria-hidden
            />
            <svg
              viewBox={`0 0 ${wide} ${HEIGHT}`}
              className="pointer-events-none absolute inset-0 size-full overflow-visible fill-none stroke-2 stroke-ring opacity-0 group-focus-visible/field:opacity-100"
              aria-hidden
            >
              <polygon points={ring(wide)} vectorEffect="non-scaling-stroke" />
            </svg>
          </div>
        </div>
      </div>
      <CurveText
        key={ch}
        value={props.g[ch]}
        label={`${here.name} curve points`}
        disabled={disabled}
        onCommit={(v) => {
          props.onLive({ [ch]: v } as Partial<Grade>);
          props.onCommit();
        }}
      />
    </Section>
  );
}
