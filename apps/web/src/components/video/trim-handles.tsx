import type { Bar, HandOp } from "@mockingbird/wire";
import { type PointerEvent, useState } from "react";
import { dragged, type Edge, MIN, stretchBy, stretched, trimBy } from "@/lib/hand";
import { cn } from "@/lib/utils";
import { SLOP } from "./mark";

/** The narrowest, in px, a drag leaves a clip (a handle's width), so it can still be grabbed (#423). */
const GRAB = 24;

/**
 * The two ends of the selected clip, text or overlay, to drag (#407). They
 * go inside its row, over the bars. While an end is dragged an outline shows
 * where it would sit and how long it would be; letting go makes the change.
 * A clip's ends trim its footage; a text's or an overlay's set when it
 * shows. Dragging is for a pointer only: the fields under the timeline do
 * the same from the keyboard. Each end sits inside the bar, and on a narrow
 * bar takes half of it less 4 px (a quarter at least), so the two never
 * overlap, neither takes a click meant for the bar beside it, and its middle
 * can still be clicked to move the player there (#569).
 */
export function TrimHandles(props: {
  /** What's selected; a clip's ends trim, anything else's set its times. */
  bar: Bar;
  clip: boolean;
  /** The whole video's length, which the row is as wide as. */
  length: number;
  disabled: boolean;
  onTrim: (ops: HandOp[]) => void;
}) {
  const { bar, length } = props;
  const place = (edge: Edge, by: number, least: number) =>
    props.clip ? dragged(bar, edge, by, least) : stretched(bar, edge, by, length, least);
  const opsOf = (edge: Edge, by: number, least: number) =>
    props.clip ? trimBy(bar, edge, by, least) : stretchBy(bar, edge, by, length, least);
  // `x` is where the pointer went down; `by` is how far it has gone, in seconds of the video;
  // `least` is GRAB in seconds, or the bar's length when it's narrower than that already;
  // `far` once the pointer has gone past a click's slip, and stays so if it comes back.
  const [drag, setDrag] = useState<{
    edge: Edge;
    x: number;
    by: number;
    least: number;
    far: boolean;
  }>();
  const shown = drag ? place(drag.edge, drag.by, drag.least) : bar;
  const pct = (seconds: number) => `${Math.min(100, Math.max(0, (seconds / length) * 100))}%`;
  /** A handle's width: its own, or less than half the bar where that's narrower. */
  const share = Math.max(0, (shown.length / length) * 100);
  const wide = `min(var(--grab), max(${share / 4}%, calc(${share / 2}% - 4px)))`;

  const handle = (edge: Edge) => {
    /** How far the pointer has gone since it went down, in seconds of the video. */
    const gone = (e: PointerEvent<HTMLSpanElement>, x: number) => {
      const row = e.currentTarget.parentElement?.getBoundingClientRect().width;
      return row ? ((e.clientX - x) / row) * length : 0;
    };
    return (
      // Hidden from a screen reader: the "Starts at" and "Ends at" fields are its way to trim.
      <span
        aria-hidden
        data-handle={edge}
        className={cn(
          "group/handle absolute inset-y-0 z-30 flex touch-none [--grab:1.5rem] max-lg:[--grab:2.5rem] pointer-coarse:[--grab:2.5rem]",
          // In from the end by the px between a bar and the next.
          edge === "start" ? "justify-start" : "justify-end pr-px",
          props.disabled ? "cursor-not-allowed" : "cursor-ew-resize",
        )}
        style={
          edge === "start"
            ? { left: pct(shown.start), width: wide }
            : { right: `calc(100% - ${pct(shown.start + shown.length)})`, width: wide }
        }
        onPointerDown={(e) => {
          if (props.disabled || e.button !== 0) return;
          e.preventDefault();
          // The pointer keeps the handle while it's down, wherever it goes.
          e.currentTarget.setPointerCapture(e.pointerId);
          const row = e.currentTarget.parentElement?.getBoundingClientRect().width;
          const grab = row ? (GRAB / row) * length : MIN;
          const least = Math.max(MIN, Math.min(bar.length, grab));
          setDrag({ edge, x: e.clientX, by: 0, least, far: false });
        }}
        onPointerMove={(e) => {
          if (drag?.edge !== edge) return;
          const far = drag.far || Math.abs(e.clientX - drag.x) > SLOP;
          if (far) setDrag({ ...drag, far, by: gone(e, drag.x) });
        }}
        onPointerUp={(e) => {
          if (drag?.edge !== edge) return;
          setDrag(undefined);
          if (!drag.far && Math.abs(e.clientX - drag.x) <= SLOP) return;
          props.onTrim(opsOf(edge, gone(e, drag.x), drag.least));
        }}
        // A drag that loses the pointer (a window switch, a cancelled touch) ends with no change.
        onPointerCancel={() => setDrag(undefined)}
        onLostPointerCapture={() => setDrag(undefined)}
        // The click that ends a drag isn't one on the row, which would move the player.
        onClick={(e) => e.stopPropagation()}
      >
        <span
          className={cn(
            "my-1 w-1.5 rounded-full bg-(--track-on) shadow-sm ring-1 ring-background group-hover/handle:w-2",
            props.disabled && "opacity-50",
          )}
        />
      </span>
    );
  };

  return (
    <>
      {drag?.far && (
        <span
          aria-hidden
          data-outline
          className="pointer-events-none absolute inset-y-0 z-20 flex items-start justify-center rounded-sm bg-primary/20 ring-2 ring-primary ring-inset"
          style={{ left: pct(shown.start), width: pct(shown.length) }}
        >
          <span className="mt-1 rounded bg-foreground px-1 text-[11px] leading-4 whitespace-nowrap text-background tabular-nums">
            {shown.length.toFixed(1)} s
          </span>
        </span>
      )}
      {handle("start")}
      {handle("end")}
    </>
  );
}
