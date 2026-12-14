import { GRADE_RANGES, type Grade } from "@mockingbird/wire";
import { type KeyboardEvent, useEffect, useRef } from "react";
import { puckOf, puckToRgb, round, type WheelName, wheelAt } from "@/lib/grade";
import { cn } from "@/lib/utils";
import { NumberField } from "./number";
import { Slider } from "./slider";

export const SIZE = 124;
const NAMES: Record<WheelName, string> = {
  lift: "Lift",
  gamma: "Gamma",
  gain: "Gain",
  offset: "Offset",
};

/** The hue wheel itself, drawn once: each point is the colour its puck would push towards. */
function paintWheel(canvas: HTMLCanvasElement) {
  const px = SIZE * devicePixelRatio;
  canvas.width = canvas.height = px;
  const c = canvas.getContext("2d");
  if (!c) return;
  const img = c.createImageData(px, px);
  const r0 = px / 2;
  for (let y = 0; y < px; y++) {
    for (let x = 0; x < px; x++) {
      const dx = (x - r0) / r0;
      const dy = (r0 - y) / r0;
      const d = Math.hypot(dx, dy);
      if (d > 1) continue;
      const [r, g, b] = puckToRgb(dx, dy);
      const i = (y * px + x) * 4;
      const k = 0.62 * Math.min(1, d) ** 0.8;
      img.data[i] = (0.36 + r * k) * 255;
      img.data[i + 1] = (0.36 + g * k) * 255;
      img.data[i + 2] = (0.36 + b * k) * 255;
      // A soft rim rather than a jagged one.
      img.data[i + 3] = Math.min(1, (1 - d) * r0) * 255;
    }
  }
  c.putImageData(img, 0, 0);
}

/**
 * A colour wheel's disc and puck, for any pair of settings: drag the puck (Shift for fine),
 * double-click to centre it, or use the arrows (Shift by ten steps, Alt by a tenth). `x` and `y`
 * are where it sits, the rim at 1, and `onMove` is told where it's put, kept inside the disc.
 */
export function Puck(props: {
  label: string;
  /** What the page's tests and styles call it. */
  name: string;
  x: number;
  y: number;
  /** Said to a screen reader: the settings in words. */
  said: string;
  paint: (canvas: HTMLCanvasElement) => void;
  onMove: (x: number, y: number) => void;
  onReset: () => void;
  onCommit: () => void;
  disabled?: boolean;
}) {
  const { x, y } = props;
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ x: number; y: number; px: number; py: number; fine: boolean } | null>(null);
  const { paint } = props;
  useEffect(() => {
    if (canvas.current) paint(canvas.current);
  }, [paint]);
  const to = (a: number, b: number) => {
    const d = Math.hypot(a, b);
    if (d > 1) props.onMove(a / d, b / d);
    else props.onMove(a, b);
  };
  const fromPointer = (cx: number, cy: number, fine: boolean) => {
    const box = canvas.current?.getBoundingClientRect();
    if (!box) return;
    const r = box.width / 2;
    const d = drag.current;
    if (fine && d) to(d.px + (cx - d.x) / r / 10, d.py - (cy - d.y) / r / 10);
    else to((cx - box.left - r) / r, (box.top + r - cy) / r);
  };
  const key = (e: KeyboardEvent) => {
    const by = 0.02 * (e.shiftKey ? 10 : e.altKey ? 0.1 : 1);
    const moves: Record<string, [number, number]> = {
      ArrowRight: [by, 0],
      ArrowLeft: [-by, 0],
      ArrowUp: [0, by],
      ArrowDown: [0, -by],
    };
    const m = moves[e.key];
    if (m) to(x + m[0], y + m[1]);
    else if (e.key === "Delete" || e.key === "Backspace") props.onReset();
    else return;
    e.preventDefault();
  };
  const moved = Math.hypot(x, y) > 0.001;

  return (
    <div
      role="slider"
      tabIndex={props.disabled ? -1 : 0}
      aria-label={props.label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(Math.hypot(x, y) * 100)}
      aria-valuetext={props.said}
      aria-disabled={props.disabled}
      title={`${props.label}: drag the dot, Shift for fine, double-click to centre`}
      data-wheel={props.name}
      className={cn(
        "relative cursor-crosshair touch-none rounded-full outline-none ring-offset-2 ring-offset-background focus-visible:ring-2 focus-visible:ring-ring",
        props.disabled && "pointer-events-none opacity-50",
      )}
      style={{ width: SIZE, height: SIZE }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, y: e.clientY, px: x, py: y, fine: e.shiftKey };
        if (!e.shiftKey) fromPointer(e.clientX, e.clientY, false);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        if (e.shiftKey !== d.fine) {
          drag.current = { x: e.clientX, y: e.clientY, px: x, py: y, fine: e.shiftKey };
        } else fromPointer(e.clientX, e.clientY, e.shiftKey);
      }}
      onPointerUp={() => {
        if (!drag.current) return;
        drag.current = null;
        props.onCommit();
      }}
      onDoubleClick={() => {
        props.onReset();
        props.onCommit();
      }}
      onKeyDown={key}
      onKeyUp={(e) => {
        if (/^(Arrow|Delete|Backspace)/.test(e.key)) props.onCommit();
      }}
    >
      <canvas ref={canvas} className="size-full rounded-full" aria-hidden />
      {/* The crosshair at the centre, and a ring for half way. */}
      <span
        className="pointer-events-none absolute inset-[25%] rounded-full border border-white/15"
        aria-hidden
      />
      <span
        className="pointer-events-none absolute top-1/2 left-1/2 h-px w-3 -translate-1/2 bg-white/40"
        aria-hidden
      />
      <span
        className="pointer-events-none absolute top-1/2 left-1/2 h-3 w-px -translate-1/2 bg-white/40"
        aria-hidden
      />
      <span
        className={cn(
          "pointer-events-none absolute size-3.5 -translate-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.6),0_2px_6px_rgba(0,0,0,0.5)]",
          moved ? "bg-white/30" : "bg-transparent",
        )}
        style={{ left: `${50 + x * 50}%`, top: `${50 - y * 50}%` }}
        aria-hidden
      />
    </div>
  );
}

/**
 * One of the four colour wheels. Drag the puck to push the picture's colour
 * that way. The master slider and the four numbers under it set the same
 * settings.
 */
export function Wheel(props: {
  name: WheelName;
  g: Grade;
  onLive: (p: Partial<Grade>) => void;
  onCommit: () => void;
  disabled?: boolean;
}) {
  const { name, g } = props;
  const [x, y] = puckOf(g, name);
  const reset = () => {
    const d = GRADE_RANGES[`${name}R`].default;
    props.onLive({ [`${name}R`]: d, [`${name}G`]: d, [`${name}B`]: d } as Partial<Grade>);
  };
  const said = (["R", "G", "B"] as const).map((c) => `${c} ${g[`${name}${c}`]}`).join(", ");

  return (
    <div className="grid w-[9.5rem] shrink-0 justify-items-center gap-1.5">
      <span className="text-(length:--text-label) font-medium uppercase tracking-[0.04em] text-muted-foreground">
        {NAMES[name]}
      </span>
      <Puck
        label={`${NAMES[name]} wheel`}
        name={name}
        x={x}
        y={y}
        said={said}
        paint={paintWheel}
        onMove={(a, b) => props.onLive(wheelAt(name, a, b))}
        onReset={reset}
        onCommit={props.onCommit}
        disabled={props.disabled}
      />
      <div className="w-full">
        <Slider
          bare
          label={`${NAMES[name]} master`}
          range={GRADE_RANGES[`${name}M`]}
          value={g[`${name}M`]}
          disabled={props.disabled}
          onLive={(v) => props.onLive({ [`${name}M`]: round(`${name}M`, v) } as Partial<Grade>)}
          onCommit={props.onCommit}
        />
      </div>
      <div className="grid w-full grid-cols-3">
        {(["R", "G", "B"] as const).map((c) => {
          const k = `${name}${c}` as const;
          const r = GRADE_RANGES[k];
          return (
            <span key={c} className="flex items-center gap-0.5 text-(length:--text-label)">
              <span
                className={cn(
                  "font-semibold",
                  c === "R" ? "text-[#ff6b6b]" : c === "G" ? "text-[#5be37d]" : "text-[#6aa2ff]",
                )}
                aria-hidden
              >
                {c}
              </span>
              <NumberField
                label={`${NAMES[name]} ${c === "R" ? "red" : c === "G" ? "green" : "blue"}`}
                value={g[k]}
                min={r.min}
                max={r.max}
                step={(r.max - r.min) / 200}
                disabled={props.disabled}
                className="w-[2.6rem] px-0.5 text-(length:--text-label)"
                onCommit={(v) => {
                  props.onLive({ [k]: v } as Partial<Grade>);
                  props.onCommit();
                }}
              />
            </span>
          );
        })}
      </div>
    </div>
  );
}
