import { CURVE_POINTS, curveError, type Grade, type GradeCurve } from "@mockingbird/wire";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { curveAt, curveText, type Point, points } from "@/lib/grade";
import { cn } from "@/lib/utils";

const SIZE = 164;
const CHANNELS: { k: GradeCurve; name: string; colour: string }[] = [
  { k: "curve", name: "Luma", colour: "#e8e8ee" },
  { k: "curveR", name: "Red", colour: "#ff6b6b" },
  { k: "curveG", name: "Green", colour: "#5be37d" },
  { k: "curveB", name: "Blue", colour: "#6aa2ff" },
];
const HIT = 0.05;

/**
 * The four curves. Click to add a point, drag one to move it, double-click
 * one to take it off. The ends stay at the left and right edges. With the
 * curve focused, `[` and `]` pick a point, the arrows move it (Shift by ten
 * steps, Alt by a tenth) and Delete takes it off. Its points can be typed
 * too, as `x/y` pairs.
 */
export function Curves(props: {
  g: Grade;
  onLive: (p: Partial<Grade>) => void;
  onCommit: () => void;
  disabled?: boolean;
}) {
  const [ch, setCh] = useState<GradeCurve>("curve");
  const [sel, setSel] = useState(0);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<number | null>(null);
  const ps = points(props.g[ch]);
  const colour = CHANNELS.find((c) => c.k === ch)?.colour ?? "#fff";

  // biome-ignore lint/correctness/useExhaustiveDependencies: redrawn whenever any curve changes.
  useEffect(() => {
    const cv = canvas.current;
    const c = cv?.getContext("2d");
    if (!cv || !c) return;
    const px = SIZE * devicePixelRatio;
    cv.width = cv.height = px;
    c.scale(devicePixelRatio, devicePixelRatio);
    // The viewer's surround, dark in every theme, as a scope is.
    c.fillStyle = getComputedStyle(cv).getPropertyValue("--viewer").trim() || "#0b0b10";
    c.fillRect(0, 0, SIZE, SIZE);
    c.strokeStyle = "rgba(255,255,255,0.08)";
    c.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      const v = Math.round((i * SIZE) / 4) + 0.5;
      c.beginPath();
      c.moveTo(v, 0);
      c.lineTo(v, SIZE);
      c.moveTo(0, v);
      c.lineTo(SIZE, v);
      c.stroke();
    }
    c.setLineDash([3, 3]);
    c.beginPath();
    c.moveTo(0, SIZE);
    c.lineTo(SIZE, 0);
    c.stroke();
    c.setLineDash([]);
    // The other channels' curves, faint, so the whole grade is in view.
    for (const o of CHANNELS) {
      const these = points(props.g[o.k]);
      const mine = o.k === ch;
      if (!mine && props.g[o.k] === "") continue;
      c.strokeStyle = o.colour;
      c.globalAlpha = mine ? 1 : 0.3;
      c.lineWidth = mine ? 2 : 1;
      c.beginPath();
      for (let x = 0; x <= SIZE; x++) {
        const y = SIZE - curveAt(these, x / SIZE) * SIZE;
        if (x === 0) c.moveTo(x, y);
        else c.lineTo(x, y);
      }
      c.stroke();
    }
    c.globalAlpha = 1;
  }, [props.g.curve, props.g.curveR, props.g.curveG, props.g.curveB, ch]);

  const put = (next: Point[]) => props.onLive({ [ch]: curveText(next) } as Partial<Grade>);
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
    next[i] = [Math.min(hi, Math.max(lo, x)), Math.min(1, Math.max(0, p[1]))];
    put(next);
  };
  const remove = (i: number) => {
    if (i <= 0 || i >= ps.length - 1) return;
    put(ps.filter((_, n) => n !== i));
    setSel(Math.max(0, i - 1));
  };
  const key = (e: KeyboardEvent) => {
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
    e.preventDefault();
  };

  return (
    <div className="grid w-[11rem] shrink-0 content-start gap-1.5">
      <div role="toolbar" aria-label="Curve" className="flex gap-0.5">
        {CHANNELS.map((c) => (
          <button
            key={c.k}
            type="button"
            aria-pressed={ch === c.k}
            onClick={() => {
              setCh(c.k);
              setSel(0);
            }}
            className={cn(
              "flex h-6 flex-1 items-center justify-center gap-1 rounded-sm text-(length:--text-label) font-medium uppercase tracking-[0.04em] text-muted-foreground transition-colors duration-(--dur-1) hover:bg-accent hover:text-foreground",
              ch === c.k && "bg-accent text-foreground",
            )}
          >
            <span className="size-1.5 rounded-full" style={{ background: c.colour }} aria-hidden />
            {c.name}
            {props.g[c.k] !== "" && <span className="sr-only"> (changed)</span>}
          </button>
        ))}
      </div>
      <div
        className={cn("relative", props.disabled && "pointer-events-none opacity-50")}
        style={{ width: SIZE, height: SIZE }}
      >
        {/* biome-ignore lint/a11y/noInteractiveElementToNoninteractiveRole: the curve is drawn, so the canvas itself is the control and says how its keys work. */}
        <canvas
          ref={canvas}
          tabIndex={props.disabled ? -1 : 0}
          role="application"
          aria-label={`${CHANNELS.find((c) => c.k === ch)?.name} curve: [ and ] pick a point, arrows move it, Delete takes it off`}
          className="size-full cursor-crosshair touch-none rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
          onPointerUp={() => {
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
            if (/^(Arrow|Delete|Backspace)/.test(e.key)) props.onCommit();
          }}
        />
        {ps.map(([x, y], i) => (
          <span
            // biome-ignore lint/suspicious/noArrayIndexKey: points are their order.
            key={i}
            className={cn(
              "pointer-events-none absolute size-2.5 -translate-1/2 rounded-full border-2",
              i === sel ? "bg-white" : "bg-(--viewer)",
            )}
            style={{ left: `${x * 100}%`, top: `${(1 - y) * 100}%`, borderColor: colour }}
            aria-hidden
          />
        ))}
      </div>
      <CurveText
        key={ch}
        value={props.g[ch]}
        label={`${CHANNELS.find((c) => c.k === ch)?.name} curve points`}
        disabled={props.disabled}
        onCommit={(v) => {
          props.onLive({ [ch]: v } as Partial<Grade>);
          props.onCommit();
        }}
      />
    </div>
  );
}

/** A curve's points to type, kept only when they make a curve. */
function CurveText(props: {
  value: string;
  label: string;
  disabled?: boolean;
  onCommit: (v: string) => void;
}) {
  const [text, setText] = useState(props.value);
  const [why, setWhy] = useState<string>();
  useEffect(() => setText(props.value), [props.value]);
  const keep = () => {
    const err = curveError(text);
    setWhy(err);
    if (!err && text.trim() !== props.value) props.onCommit(text.trim());
  };
  return (
    <div className="grid gap-0.5">
      <input
        aria-label={props.label}
        aria-invalid={!!why}
        placeholder="Straight"
        disabled={props.disabled}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={keep}
        onKeyDown={(e) => e.key === "Enter" && keep()}
        className="h-6 w-full rounded-sm border border-input bg-background px-1.5 font-mono text-(length:--text-label) tabular-nums outline-none focus:border-ring aria-invalid:border-destructive"
      />
      {why && <span className="text-(length:--text-label) text-destructive">{why}</span>}
    </div>
  );
}
