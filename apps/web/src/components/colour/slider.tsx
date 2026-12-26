import type { Range } from "@mockingbird/wire";
import { type CSSProperties, type KeyboardEvent, useRef } from "react";
import { rounded } from "@/lib/grade";
import { cn } from "@/lib/utils";
import { NumberField } from "./number";

/**
 * A grading slider. It follows the pointer 1:1 and snaps to its default
 * near it (Shift drags finely, without the snap), a double click resets it,
 * the arrows nudge it (Shift by ten steps, Alt by a tenth), and its number
 * can be typed. `onLive` is every move, `onCommit` the settled value.
 */
export function Slider(props: {
  label: string;
  range: Range;
  value: number;
  onLive: (v: number) => void;
  onCommit: (v: number) => void;
  /** A background for the track, such as blue to orange for temperature. */
  track?: string;
  disabled?: boolean;
  /** Hides the label, for a slider whose name is said beside it. */
  bare?: boolean;
  /** What the setting does, for the tooltip. */
  about?: string;
  /** What a screen reader calls it, when the label alone isn't enough. */
  name?: string;
}) {
  const { range, value, label } = props;
  const name = props.name ?? label;
  const { min, max } = range;
  const span = max - min;
  const step = span / 200;
  const bar = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; v: number; fine: boolean } | null>(null);
  const last = useRef(value);
  const fix = (v: number) => rounded(Math.min(max, Math.max(min, v)), min, max);
  const live = (v: number) => {
    last.current = fix(v);
    props.onLive(last.current);
  };
  const at = (clientX: number, fine: boolean) => {
    const box = bar.current?.getBoundingClientRect();
    if (!box) return value;
    const d = drag.current;
    if (fine && d) return d.v + ((clientX - d.x) / box.width) * span * 0.1;
    const v = min + ((clientX - box.left) / box.width) * span;
    return Math.abs(v - range.default) < span * 0.025 ? range.default : v;
  };
  const pct = (v: number) => ((v - min) / span) * 100;
  const from = pct(range.default);
  const to = pct(value);

  const key = (e: KeyboardEvent) => {
    const by = step * (e.shiftKey ? 10 : e.altKey ? 0.1 : 1);
    const moves: Record<string, number> = {
      ArrowRight: by,
      ArrowUp: by,
      ArrowLeft: -by,
      ArrowDown: -by,
      PageUp: span / 10,
      PageDown: -span / 10,
    };
    if (e.key in moves) live(value + (moves[e.key] as number));
    else if (e.key === "Home") live(min);
    else if (e.key === "End") live(max);
    else if (e.key === "Delete" || e.key === "Backspace") live(range.default);
    else return;
    e.preventDefault();
  };

  return (
    <div
      className={cn(
        "grid items-center gap-2",
        // Bare, in a wheel's column: the number goes under the track when the column is narrow,
        // so the track keeps room to drag.
        props.bare
          ? "grid-cols-1 justify-items-center gap-1 @[9rem]:grid-cols-[1fr_auto] @[9rem]:justify-items-stretch @[9rem]:gap-2"
          : "grid-cols-[5.5rem_1fr_auto]",
      )}
    >
      <span
        className={cn(
          "truncate text-(length:--text-label) font-medium text-muted-foreground",
          props.bare && "sr-only",
        )}
      >
        {label}
      </span>
      <div
        ref={bar}
        role="slider"
        tabIndex={props.disabled ? -1 : 0}
        aria-label={name}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-disabled={props.disabled}
        title={`${name}${props.about ? `, ${props.about}` : ""}: drag, Shift for fine, double-click to reset`}
        className={cn(
          "group relative h-8 w-full cursor-ew-resize touch-none rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring",
          props.disabled && "pointer-events-none opacity-50",
        )}
        style={
          { "--from": `${Math.min(from, to)}%`, "--to": `${Math.max(from, to)}%` } as CSSProperties
        }
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, v: value, fine: e.shiftKey };
          if (!e.shiftKey) live(at(e.clientX, false));
        }}
        onPointerMove={(e) => {
          if (!drag.current) return;
          if (e.shiftKey !== drag.current.fine)
            drag.current = { x: e.clientX, v: last.current, fine: e.shiftKey };
          else live(at(e.clientX, e.shiftKey));
        }}
        // Let go, or taken away: the system cancels a touch without a pointerup (#956).
        onLostPointerCapture={() => {
          if (!drag.current) return;
          drag.current = null;
          props.onCommit(last.current);
        }}
        onDoubleClick={() => {
          live(range.default);
          props.onCommit(range.default);
        }}
        onKeyDown={key}
        onKeyUp={(e) => {
          if (/^(Arrow|Page|Home|End|Delete|Backspace)/.test(e.key)) props.onCommit(last.current);
        }}
      >
        <span
          className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-muted"
          style={props.track ? { background: props.track, opacity: 0.85 } : undefined}
        />
        <span className="absolute top-1/2 h-1 -translate-y-1/2 rounded-full bg-primary left-(--from) right-[calc(100%-var(--to))]" />
        <span
          className="absolute top-1/2 h-2.5 w-px -translate-y-1/2 bg-muted-foreground/60"
          style={{ left: `${from}%` }}
          aria-hidden
        />
        <span
          className="absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-primary bg-background shadow-sm transition-transform duration-(--dur-1) group-active:scale-110"
          style={{ left: `${to}%` }}
          aria-hidden
        />
      </div>
      <NumberField
        label={`${name}, as a number`}
        value={value}
        min={min}
        max={max}
        step={step}
        disabled={props.disabled}
        onCommit={(v) => {
          live(v);
          props.onCommit(fix(v));
        }}
      />
    </div>
  );
}
