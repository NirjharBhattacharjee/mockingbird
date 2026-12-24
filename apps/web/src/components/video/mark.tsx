import type { Area, HandOp } from "@mockingbird/wire";
import { type CSSProperties, type PointerEvent, useEffect, useRef, useState } from "react";
import { dragged, type Grip, inside, type Mark, place } from "@/lib/pick";
import { cn } from "@/lib/utils";

/** The least a mark is across or tall where it's taken hold of, in pixels, so a finger can. */
const HIT = 40;
/** A pointer that has gone no further than this, in pixels, made a click and not a drag. */
export const SLOP = 4;
/** How far one press of an arrow key goes, as a share of the picture. */
const NUDGE = 0.01;
/** How long after the last arrow key the change is made, in ms. */
const PAUSE = 600;

const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

const name = (m: Mark) =>
  m.kind === "captions"
    ? "Captions in the picture"
    : `${m.kind === "text" ? "Text" : "Overlay"} in the picture: ${m.label}`;

const hint = (m: Mark) =>
  m.kind === "overlay"
    ? "Drag it to move it, or its corner to resize it. The arrow keys move it, and resize it with Shift held."
    : m.kind === "captions"
      ? "Drag them up or down. The up and down arrow keys move them too."
      : "Drag it anywhere in the picture. The arrow keys move it too.";

/**
 * One thing in the picture: nothing to see until the pointer is over it, the
 * keyboard is on it or it's selected, and then an outline. A click selects
 * it, and a click on the selected one lets go of it. A mouse can drag it
 * straight away; a finger first selects it, so a swipe over the picture
 * never moves something by accident. The outline follows a drag or the arrow
 * keys, and the change is made when the pointer lets go or the keys stop.
 */
export function MarkButton(props: {
  mark: Mark;
  /** The picture's size in pixels, and how far down it the player's own controls begin. */
  pic: { w: number; h: number; foot: number };
  selected: boolean;
  disabled: boolean;
  onPick: (to?: { kind: Mark["kind"]; id: string }) => void;
  onOps: (ops: HandOp[]) => void;
  /** A drag began or ended: the mark mustn't be taken away while it's held (#1104). */
  onHold: (held: boolean) => void;
}) {
  const { mark, pic, selected } = props;
  // Where it's being dragged or nudged to. The ref is the same, for the timer and the pointer.
  const [to, setTo] = useState<Area>();
  const pending = useRef<Area>(undefined);
  // `free`: it could be changed when the drag began. A field typed into just before is left by
  // that same press, and its save mustn't cost the drag: the drag's change waits behind it.
  const drag = useRef<{ grip: Grip; x: number; y: number; far: boolean; free: boolean }>(undefined);
  /** The click that ends a drag, or follows the press that selected it, isn't one to let go by. */
  const spent = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // What the timer sends is worked out from the mark as it is then, not as it was at the key.
  const live = useRef(props);
  live.current = props;
  // Gone from the picture with arrow keys still waiting (the playhead passed its end): they're sent now.
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      // Never a drag's: that's a place it was only passing through.
      if (drag.current) live.current.onHold(false);
      else if (pending.current) live.current.onOps(place(live.current.mark, pending.current));
    },
    [],
  );

  const fixed = props.disabled;
  const show = (area?: Area) => {
    pending.current = area;
    setTo(area);
  };
  const commit = () => {
    clearTimeout(timer.current);
    const area = pending.current;
    show(undefined);
    if (area) live.current.onOps(place(live.current.mark, area));
  };
  const drop = () => {
    if (!drag.current) return;
    drag.current = undefined;
    props.onHold(false);
    // Let go over the mark, it still gets a click: the selection stays as it was.
    spent.current = true;
    show(undefined);
  };
  const gone = (e: PointerEvent, d: NonNullable<typeof drag.current>) =>
    dragged(mark, d.grip, (e.clientX - d.x) / pic.w, (e.clientY - d.y) / pic.h);

  // The outline is the thing's own size. What takes the pointer is at least a finger's width.
  // What can't be changed just now shows where it is, not where a drag had it.
  const a = inside(((!fixed || drag.current?.free) && to) || mark.area);
  const w = Math.max(a.w * pic.w, HIT);
  const h = Math.max(a.h * pic.h, HIT);
  const top = (a.y + a.h / 2) * pic.h - h / 2;
  const cut = selected ? 0 : Math.max(0, Math.min(top + h - pic.foot, h));

  return (
    <button
      type="button"
      aria-label={name(mark)}
      aria-pressed={selected}
      title={hint(mark)}
      data-mark={mark.kind}
      data-id={mark.id}
      className={cn(
        "group pointer-events-auto absolute outline-none select-none",
        selected && "touch-none",
        // Cut off where the player's controls begin, unless the keyboard is on it.
        cut > 0 && "[clip-path:inset(-1rem_-1rem_var(--cut)_-1rem)] focus-visible:[clip-path:none]",
        props.disabled
          ? "cursor-not-allowed"
          : mark.kind === "captions"
            ? "cursor-ns-resize"
            : "cursor-move",
      )}
      style={
        {
          left: (a.x + a.w / 2) * pic.w - w / 2,
          top,
          width: w,
          height: h,
          "--cut": `${cut}px`,
        } as CSSProperties
      }
      onPointerDown={(e) => {
        spent.current = false;
        if (e.button !== 0 || (!selected && e.pointerType !== "mouse")) return;
        const grip = (e.target as HTMLElement).closest("[data-corner]") ? "size" : "move";
        drag.current = { grip, x: e.clientX, y: e.clientY, far: false, free: !fixed };
        props.onHold(true);
        // The pointer keeps the mark while it's down, and the arrow keys go to it after.
        e.currentTarget.setPointerCapture(e.pointerId);
        e.currentTarget.focus();
        if (selected) return;
        spent.current = true;
        props.onPick({ kind: mark.kind, id: mark.id });
      }}
      // Safari takes the focus off a button right after the press, which would drop the drag
      // and spend the click. The press has put the focus here itself, so it stays.
      onMouseDown={(e) => {
        if (drag.current) e.preventDefault();
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        d.far ||= Math.hypot(e.clientX - d.x, e.clientY - d.y) > SLOP;
        if (d.far && d.free) show(gone(e, d));
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        drag.current = undefined;
        if (d) props.onHold(false);
        if (!d?.far) return;
        spent.current = true;
        // Begun while nothing could be changed. If the agent began mid-drag, `onOps` refuses it.
        if (!d.free) return show(undefined);
        pending.current = gone(e, d);
        commit();
      }}
      // A drag that loses the pointer (a window switch, a cancelled touch) ends with no change.
      onPointerCancel={drop}
      onLostPointerCapture={drop}
      onClick={(e) => {
        // A press from the keyboard has no pointer before it.
        if (e.detail !== 0 && spent.current) return;
        props.onPick(selected ? undefined : { kind: mark.kind, id: mark.id });
      }}
      onKeyDown={(e) => {
        const step = ARROWS[e.key];
        if (!selected || (!step && e.key !== "Escape")) return;
        e.preventDefault();
        // Mid-drag nothing is saved: Escape drops the drag, and an arrow key waits for the mouse.
        if (drag.current) return step ? undefined : drop();
        if (!step) {
          commit();
          return props.onPick(undefined);
        }
        if (fixed) return;
        const from = { ...mark, area: pending.current ?? mark.area };
        show(dragged(from, e.shiftKey ? "size" : "move", step[0] * NUDGE, step[1] * NUDGE));
        clearTimeout(timer.current);
        timer.current = setTimeout(commit, PAUSE);
      }}
      // A window switch blurs before the pointer is lost, and a drag is dropped, not saved.
      onBlur={() => (drag.current ? drop() : commit())}
    >
      <span
        aria-hidden
        className={cn(
          "pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-sm outline-offset-1",
          // A light line beside a dark or coloured one, so it shows on any picture.
          selected
            ? "bg-primary/10 outline-2 outline-primary ring-1 ring-on-viewer group-focus-visible:outline-4"
            : "outline-on-viewer group-hover:outline-2 group-hover:ring-1 group-hover:ring-viewer/70 group-hover:outline-dashed group-focus-visible:outline-2 group-focus-visible:ring-1 group-focus-visible:ring-viewer/70",
        )}
        style={{ width: a.w * pic.w, height: a.h * pic.h }}
      >
        {mark.kind === "overlay" && (
          <span
            data-corner
            className={cn(
              "pointer-events-auto absolute right-0 bottom-0 flex size-6 max-h-2/3 max-w-2/3 items-end justify-end max-lg:size-10 pointer-coarse:size-10",
              props.disabled ? "cursor-not-allowed" : "cursor-nwse-resize",
              selected
                ? props.disabled && "opacity-50"
                : "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100",
            )}
          >
            <span className="size-3 translate-1/4 rounded-xs bg-primary ring-1 ring-on-viewer" />
          </span>
        )}
      </span>
    </button>
  );
}
