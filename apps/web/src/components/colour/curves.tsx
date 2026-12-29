import { CURVE_POINTS, curveError, type Grade, type GradeCurve } from "@mockingbird/wire";
import { type KeyboardEvent, useCallback, useEffect, useRef, useState } from "react";
import { curveAt, curveText, type Point, points, wrapped } from "@/lib/grade";
import { cn } from "@/lib/utils";
import { Choices } from "./choice";
import { DIM, SET } from "./number";
import { SECONDARY } from "./secondary";
import { Section } from "./section";

/** The curve's height, which leaves a 28 px line under it; it is as wide as its column. */
const HEIGHT = 164;
/**
 * One curve an editor edits. A `flat` curve is a line across the middle until it's moved (y 0.5
 * changes nothing), and a `wrap` one comes back to where it began, as hue does. `strip` is a
 * gradient to show what its x axis is.
 */
export type Channel = {
  k: GradeCurve;
  name: string;
  colour: string;
  flat?: boolean;
  wrap?: boolean;
  strip?: string;
};
const CHANNELS: Channel[] = [
  { k: "curve", name: "Luma", colour: "#e8e8ee" },
  { k: "curveR", name: "Red", colour: "#ff6b6b" },
  { k: "curveG", name: "Green", colour: "#5be37d" },
  { k: "curveB", name: "Blue", colour: "#6aa2ff" },
];
/** What a hue curve is called on the page. Its own name is in its tooltip and said after. */
const SHORT: Partial<Record<GradeCurve, string>> = {
  hueHue: "Hue",
  hueSat: "Saturation",
  hueLuma: "Brightness",
};
const HIT = 0.05;
/** Where a point's 10 px dot goes along a side, 0 to 1. */
const inside = (n: number) => `clamp(5px, ${n * 100}%, calc(100% - 5px))`;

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
    <div className="grid min-w-0 flex-1 grid-cols-1 gap-x-6 gap-y-4 @4xl/colour:grid-cols-2">
      <CurveEditor {...props} label="Curve" heading="Light" channels={CHANNELS} />
      <CurveEditor {...props} label="Secondary curve" heading="By hue" channels={SECONDARY} />
    </div>
  );
}

/**
 * A set of curves, one edited at a time. Click to add a point, drag one to move it,
 * double-click one to take it off. The ends stay at the left and right edges. With the
 * curve focused, `[` and `]` pick a point, the arrows move it (Shift by ten
 * steps, Alt by a tenth) and Delete takes it off. Its points can be typed
 * too, as `x/y` pairs.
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
  const { channels } = props;
  const [ch, setCh] = useState<GradeCurve>(channels[0]?.k ?? "curve");
  const [sel, setSel] = useState(0);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<number | null>(null);
  const here = channels.find((c) => c.k === ch) ?? (channels[0] as Channel);
  const { flat = false, wrap = false } = here;
  const ps = points(props.g[ch], flat);
  const colour = here.colour;
  const all = channels.map((c) => props.g[c.k]).join("|");
  // Drawn again when its column's width changes.
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const cv = canvas.current;
    if (!cv) return;
    const seen = new ResizeObserver(() => setWidth(cv.clientWidth));
    seen.observe(cv);
    return () => seen.disconnect();
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: redrawn whenever any curve changes.
  useEffect(() => {
    const cv = canvas.current;
    const c = cv?.getContext("2d");
    if (!cv || !c) return;
    const W = width || cv.clientWidth;
    const H = HEIGHT;
    cv.width = W * devicePixelRatio;
    cv.height = H * devicePixelRatio;
    c.scale(devicePixelRatio, devicePixelRatio);
    // The viewer's surround, dark in every theme, as a scope is.
    c.fillStyle = getComputedStyle(cv).getPropertyValue("--viewer").trim() || "#0b0b10";
    c.fillRect(0, 0, W, H);
    c.strokeStyle = "rgba(255,255,255,0.08)";
    c.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      const x = Math.round((i * W) / 4) + 0.5;
      const y = Math.round((i * H) / 4) + 0.5;
      c.beginPath();
      c.moveTo(x, 0);
      c.lineTo(x, H);
      c.moveTo(0, y);
      c.lineTo(W, y);
      c.stroke();
    }
    c.setLineDash([3, 3]);
    c.beginPath();
    // No change: the diagonal, or for a flat curve the middle.
    c.moveTo(0, flat ? H / 2 : H);
    c.lineTo(W, flat ? H / 2 : 0);
    c.stroke();
    c.setLineDash([]);
    // The other channels' curves, faint, so the whole grade is in view.
    for (const o of channels) {
      const mine = o.k === ch;
      const these = points(props.g[o.k], o.flat);
      if (!mine && props.g[o.k] === "") continue;
      c.strokeStyle = o.colour;
      c.globalAlpha = mine ? 1 : 0.3;
      c.lineWidth = mine ? 2 : 1;
      c.beginPath();
      for (let x = 0; x <= W; x++) {
        const y = H - curveAt(o.wrap ? wrapped(these) : these, x / W) * H;
        if (x === 0) c.moveTo(x, y);
        else c.lineTo(x, y);
      }
      c.stroke();
    }
    c.globalAlpha = 1;
  }, [all, ch, width]);

  const put = (next: Point[]) => props.onLive({ [ch]: curveText(next, flat) } as Partial<Grade>);
  const where = (e: { clientX: number; clientY: number }): Point => {
    const box = canvas.current?.getBoundingClientRect();
    if (!box) return [0, 0];
    const x = (e.clientX - box.left) / box.width;
    const y = 1 - (e.clientY - box.top) / box.height;
    return [Math.min(1, Math.max(0, x)), Math.min(1, Math.max(0, y))];
  };
  const near = (p: Point) => ps.findIndex(([x, y]) => Math.hypot(x - p[0], y - p[1]) < HIT);
  /** Moves point `i` to `p`, kept between its neighbours; the ends keep their x. */
  const move = (i: number, p: Point) => {
    const next = ps.map((q) => [...q] as Point);
    const lo = i === 0 ? 0 : (ps[i - 1] as Point)[0] + 0.01;
    const hi = i === ps.length - 1 ? 1 : (ps[i + 1] as Point)[0] - 0.01;
    const x = i === 0 ? (ps[0]?.[0] ?? 0) : i === ps.length - 1 ? (ps[i]?.[0] ?? 1) : p[0];
    const y = Math.min(1, Math.max(0, p[1]));
    next[i] = [Math.min(hi, Math.max(lo, x)), y];
    // The ends of a curve that wraps are one place, so they move together.
    if (wrap && (i === 0 || i === ps.length - 1)) {
      next[0] = [next[0]?.[0] ?? 0, y];
      next[ps.length - 1] = [next[ps.length - 1]?.[0] ?? 1, y];
    }
    put(next);
  };
  const remove = (i: number) => {
    if (i <= 0 || i >= ps.length - 1) return;
    put(ps.filter((_, n) => n !== i));
    setSel(Math.max(0, i - 1));
  };
  /** Whether a key has changed the curve since it was last kept. */
  const keyed = useRef(false);
  const key = (e: KeyboardEvent) => {
    // It can shut while it has the focus.
    if (props.disabled) return;
    const p = ps[sel] ?? ps[0] ?? [0, 0];
    const by = 0.01 * (e.shiftKey ? 10 : e.altKey ? 0.1 : 1);
    if (e.key === "[" || e.key === "]") {
      setSel((s) => (s + (e.key === "]" ? 1 : -1) + ps.length) % ps.length);
    } else if (e.key === "ArrowUp") move(sel, [p[0], p[1] + by]);
    else if (e.key === "ArrowDown") move(sel, [p[0], p[1] - by]);
    else if (e.key === "ArrowLeft") move(sel, [p[0] - by, p[1]]);
    else if (e.key === "ArrowRight") move(sel, [p[0] + by, p[1]]);
    else if (e.key === "Delete" || e.key === "Backspace") remove(sel);
    else return;
    keyed.current = true;
    e.preventDefault();
  };

  return (
    <Section
      name={props.heading}
      actions={
        <Choices
          label={props.label}
          value={ch}
          onPick={(k) => {
            setCh(k);
            setSel(0);
          }}
          options={channels.map((c) => {
            const name = SHORT[c.k] ?? c.name;
            const said = [name !== c.name && c.name, props.g[c.k] !== "" && "changed"];
            return {
              value: c.k,
              name,
              title: `${c.name} curve`,
              said: said.flatMap((w) => (w ? `, ${w}` : [])).join(""),
              // Luma's own near white is for the dark graph: here it's the theme's text colour.
              dot: c.flat ? undefined : c.k === "curve" ? "var(--foreground)" : c.colour,
            };
          })}
        />
      }
    >
      <div
        className={cn("relative w-full", props.disabled && "pointer-events-none opacity-50")}
        style={{ height: HEIGHT }}
      >
        {/* biome-ignore lint/a11y/noInteractiveElementToNoninteractiveRole: the curve is drawn, so the canvas itself is the control and says how its keys work. */}
        <canvas
          ref={canvas}
          tabIndex={props.disabled ? -1 : 0}
          role="application"
          aria-label={`${here.name} curve: [ and ] pick a point, arrows move it, Delete takes it off`}
          className="absolute inset-0 size-full cursor-crosshair touch-none rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            const p = where(e);
            let i = near(p);
            if (i < 0) {
              if (ps.length >= CURVE_POINTS) return;
              // The engine refuses two points at one x: none closer than the gap a drag keeps.
              if (ps.some(([x]) => Math.abs(x - p[0]) < 0.01)) return;
              const next = [...ps, p].sort((a, b) => a[0] - b[0]);
              i = next.indexOf(p);
              put(next);
            }
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = i;
            setSel(i);
          }}
          onPointerMove={(e) => {
            if (drag.current !== null) move(drag.current, where(e));
          }}
          // Let go, or taken away: the system cancels a touch without a pointerup (#956).
          onLostPointerCapture={() => {
            if (drag.current === null) return;
            drag.current = null;
            props.onCommit();
          }}
          onDoubleClick={(e) => {
            const i = near(where(e));
            if (i > 0 && i < ps.length - 1) {
              remove(i);
              props.onCommit();
            }
          }}
          onKeyDown={key}
          onKeyUp={(e) => {
            if (!keyed.current || !/^(Arrow|Delete|Backspace)/.test(e.key)) return;
            keyed.current = false;
            props.onCommit();
          }}
        />
        {here.strip && (
          <div
            className="pointer-events-none absolute inset-x-0 bottom-0 h-1.5 rounded-b-md"
            style={{ background: here.strip }}
            aria-hidden
          />
        )}
        {ps.map(([x, y], i) => (
          <span
            // biome-ignore lint/suspicious/noArrayIndexKey: points are their order.
            key={i}
            className={cn(
              "pointer-events-none absolute size-2.5 -translate-1/2 rounded-full border-2",
              i === sel ? "bg-white" : "bg-(--viewer)",
            )}
            // Whole on the graph, also at its edges.
            style={{ left: inside(x), top: inside(1 - y), borderColor: colour }}
            aria-hidden
          />
        ))}
      </div>
      <CurveText
        key={ch}
        value={props.g[ch]}
        label={`${here.name} curve points`}
        placeholder={flat ? "Flat" : "Straight"}
        disabled={props.disabled}
        onCommit={(v) => {
          props.onLive({ [ch]: v } as Partial<Grade>);
          props.onCommit();
        }}
      />
    </Section>
  );
}

/** A curve's points to type, kept only when they make a curve. */
function CurveText(props: {
  value: string;
  label: string;
  placeholder: string;
  disabled?: boolean;
  onCommit: (v: string) => void;
}) {
  const { value } = props;
  const [text, setText] = useState(value);
  // The same, for the blur right after what changed it.
  const latest = useRef(value);
  const [why, setWhy] = useState<string>();
  const type = useCallback((s: string) => {
    latest.current = s;
    setText(s);
    setWhy(undefined);
  }, []);
  useEffect(() => type(value), [type, value]);
  const keep = () => {
    const to = latest.current.trim();
    const err = curveError(to);
    setWhy(err);
    if (!err && to !== value) props.onCommit(to);
  };
  return (
    <div className="relative">
      <input
        aria-label={props.label}
        aria-invalid={!!why}
        placeholder={props.placeholder}
        title="The curve's points, to type: x/y pairs from 0 to 1"
        disabled={props.disabled}
        value={text}
        onChange={(e) => type(e.target.value)}
        onBlur={keep}
        onKeyDown={(e) => {
          if (e.key === "Escape") type(value);
          else if (e.key !== "Enter") return;
          e.currentTarget.blur();
        }}
        className={cn(
          "-mx-1.25 block h-7 w-[calc(100%+0.625rem)] rounded-sm bg-transparent px-1.25 ring-inset text-(length:--text-label) tabular-nums outline-none transition-[background-color,box-shadow] duration-(--dur-1) placeholder:text-current hover:ring-1 hover:ring-input focus:ring-1 focus:ring-ring focus:bg-background focus:text-foreground disabled:opacity-50 aria-invalid:ring-1 aria-invalid:ring-destructive",
          text === "" ? DIM : SET,
        )}
      />
      {why && (
        <span
          role="alert"
          className="absolute bottom-full left-0 z-10 mb-1 w-max max-w-full rounded-md border border-border bg-popover px-2 py-1 text-(length:--text-label) text-popover-foreground shadow-md"
        >
          {why}
        </span>
      )}
    </div>
  );
}
