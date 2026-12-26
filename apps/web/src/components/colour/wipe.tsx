import { type KeyboardEvent, useRef, useState } from "react";

/**
 * Two pictures of one thing with a split between them: `before` on the left, `after` on the
 * right, and the split dragged (or moved with the arrows, Shift by ten) to see where they differ.
 * A picture that hasn't come leaves its side empty.
 */
export function Wipe(props: {
  before?: string;
  after?: string;
  beforeLabel: string;
  afterLabel: string;
}) {
  const [pos, setPos] = useState(50);
  const box = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const set = (v: number) => setPos(Math.round(Math.min(100, Math.max(0, v)) * 10) / 10);
  const fromPointer = (clientX: number) => {
    const b = box.current?.getBoundingClientRect();
    if (b?.width) set(((clientX - b.left) / b.width) * 100);
  };
  const key = (e: KeyboardEvent) => {
    const by = e.shiftKey ? 10 : 2;
    if (e.key === "ArrowLeft" || e.key === "ArrowDown") set(pos - by);
    else if (e.key === "ArrowRight" || e.key === "ArrowUp") set(pos + by);
    else if (e.key === "Home") set(0);
    else if (e.key === "End") set(100);
    else if (e.key === "Delete" || e.key === "Backspace") set(50);
    else return;
    e.preventDefault();
  };
  const image = (src: string | undefined, side: "before" | "after", label: string) =>
    src && (
      <img
        src={src}
        alt={label}
        data-wipe-side={side}
        draggable={false}
        className="absolute inset-0 size-full object-cover"
        style={side === "after" ? { clipPath: `inset(0 0 0 ${pos}%)` } : undefined}
      />
    );
  return (
    <figure className="grid w-[22rem] max-w-full gap-1">
      <div
        ref={box}
        data-wipe
        className="relative aspect-video cursor-ew-resize touch-none select-none overflow-hidden rounded-md bg-(--viewer) ring-1 ring-border"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          dragging.current = true;
          fromPointer(e.clientX);
        }}
        onPointerMove={(e) => dragging.current && fromPointer(e.clientX)}
        // Where it's let go is where it stays. A move's update can wait for the next frame,
        // and a release is drawn at once, so it doesn't leave the split one move behind.
        onPointerUp={(e) => {
          if (dragging.current) fromPointer(e.clientX);
          dragging.current = false;
        }}
        // A touch the system cancels has no pointerup (#956).
        onLostPointerCapture={() => {
          dragging.current = false;
        }}
      >
        {image(props.before, "before", props.beforeLabel)}
        {image(props.after, "after", props.afterLabel)}
        <span
          className="pointer-events-none absolute top-1 left-1 rounded-sm bg-black/55 px-1 text-(length:--text-label) text-white"
          aria-hidden
        >
          {props.beforeLabel}
        </span>
        <span
          className="pointer-events-none absolute top-1 right-1 rounded-sm bg-black/55 px-1 text-(length:--text-label) text-white"
          aria-hidden
        >
          {props.afterLabel}
        </span>
        <div
          role="slider"
          tabIndex={0}
          aria-label="Wipe position"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(pos)}
          aria-valuetext={`${Math.round(pos)} percent ${props.beforeLabel}, the rest ${props.afterLabel}`}
          data-wipe-handle
          title="Drag to wipe between the two, or use the arrows"
          className="group absolute inset-y-0 -ml-2 w-4 outline-none"
          style={{ left: `${pos}%` }}
          onKeyDown={key}
        >
          <span className="absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.5)]" />
          <span className="absolute top-1/2 left-1/2 size-4 -translate-1/2 rounded-full border-2 border-white bg-black/40 shadow group-focus-visible:ring-2 group-focus-visible:ring-ring" />
        </div>
      </div>
    </figure>
  );
}
