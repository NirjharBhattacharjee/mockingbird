import { useRef } from "react";
import { clamp, STEP } from "@/lib/layout";
import { cn } from "@/lib/utils";

/**
 * The edge between two panels: 1 px to look at, 8 px to grab. A drag
 * follows the pointer and changes the size through `live`, which writes a
 * CSS variable, so the page doesn't re-render on every move; letting go
 * `commit`s it. The arrows move a focused edge 16 px, Home and End take it
 * to its limits, and a double click puts it back.
 */
export function Splitter(props: {
  label: string;
  /** "x" for an edge that moves left and right, "y" for one that moves up and down. */
  axis: "x" | "y";
  /** 1 when moving right or down makes the panel bigger, -1 when it makes it smaller. */
  grow: 1 | -1;
  /** The panel's size now, in px. */
  size: () => number;
  /** Its smallest and largest sizes now, in px. */
  bounds: () => [number, number];
  live: (px: number) => void;
  commit: (px: number) => void;
  reset: () => void;
  /** The id of the panel it sizes. */
  controls?: string;
  className?: string;
}) {
  const { axis, grow } = props;
  const drag = useRef<{ from: number; start: number; lo: number; hi: number; at?: number }>(
    undefined,
  );
  const at = (e: { clientX: number; clientY: number }) => (axis === "x" ? e.clientX : e.clientY);
  const end = (keep: boolean) => {
    const d = drag.current;
    drag.current = undefined;
    delete document.documentElement.dataset.dragging;
    if (keep && d?.at !== undefined) props.commit(d.at);
  };
  const [lo, hi] = props.bounds();
  const now = Math.round(clamp(props.size(), lo, hi));
  const key = (by: number) => props.commit(clamp(props.size() + by, ...props.bounds()));

  return (
    // biome-ignore lint/a11y/useSemanticElements: a focusable separator is a widget; <hr> can't take focus or keys.
    <div
      role="separator"
      tabIndex={0}
      aria-label={props.label}
      aria-orientation={axis === "x" ? "vertical" : "horizontal"}
      aria-controls={props.controls}
      aria-valuenow={now}
      aria-valuemin={Math.round(lo)}
      aria-valuemax={Math.round(hi)}
      data-splitter={axis}
      className={cn("splitter", props.className)}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        e.currentTarget.focus();
        const [lo, hi] = props.bounds();
        drag.current = { from: at(e), start: props.size(), lo, hi };
        document.documentElement.dataset.dragging = axis;
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        d.at = clamp(d.start + grow * (at(e) - d.from), d.lo, d.hi);
        props.live(d.at);
      }}
      onPointerUp={() => end(true)}
      onPointerCancel={() => end(true)}
      onLostPointerCapture={() => end(true)}
      onDoubleClick={props.reset}
      onKeyDown={(e) => {
        const back = axis === "x" ? "ArrowLeft" : "ArrowUp";
        const on = axis === "x" ? "ArrowRight" : "ArrowDown";
        if (e.key === back) key(-STEP * grow);
        else if (e.key === on) key(STEP * grow);
        else if (e.key === "Home") props.commit(props.bounds()[0]);
        else if (e.key === "End") props.commit(props.bounds()[1]);
        else return;
        e.preventDefault();
      }}
    />
  );
}
