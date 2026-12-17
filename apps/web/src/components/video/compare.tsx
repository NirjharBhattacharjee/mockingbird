import type { Changed } from "@mockingbird/wire";
import { ChevronsLeftRight } from "lucide-react";
import { type CSSProperties, type KeyboardEvent, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { shapeOf } from "@/lib/video";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../ui/dialog";

const clamp = (n: number) => Math.min(Math.max(n, 0), 100);

/**
 * Before and after in one frame, which `className` gives its size (the pictures fit inside it). The handle wipes from one to the other: it
 * follows the pointer 1:1 (a press anywhere in the frame takes it there),
 * and the arrow keys move it 2%, Shift 10%, Home and End to either end.
 */
export function Wipe(props: {
  before: string;
  after: string;
  text: string;
  className?: string;
  /** A picture that couldn't be loaded, by its address. */
  onError?: (src: string) => void;
}) {
  const [at, setAt] = useState(50);
  // The frame takes the picture's shape, so the handle travels across the picture, not bars beside it.
  const [shape, setShape] = useState(shapeOf(0, 0));
  const frame = useRef<HTMLDivElement>(null);
  const handle = useRef<HTMLDivElement>(null);
  const to = (x: number) => {
    const box = frame.current?.getBoundingClientRect();
    if (box?.width) setAt(clamp(((x - box.left) / box.width) * 100));
  };
  const key = (e: KeyboardEvent) => {
    const by = e.shiftKey ? 10 : 2;
    const next =
      e.key === "ArrowLeft" || e.key === "ArrowDown"
        ? at - by
        : e.key === "ArrowRight" || e.key === "ArrowUp"
          ? at + by
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? 100
              : undefined;
    if (next === undefined) return;
    e.preventDefault();
    setAt(clamp(next));
  };
  const share = Math.round(at);

  return (
    <div
      ref={frame}
      className={cn(
        "relative cursor-ew-resize touch-none overflow-hidden rounded-md bg-(--viewer) select-none",
        props.className,
      )}
      data-wipe={share}
      style={{ aspectRatio: shape, "--shape": shape } as CSSProperties}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        // The press's own focus change would take the focus from the handle, which the keys need.
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        to(e.clientX);
        handle.current?.focus({ preventScroll: true });
      }}
      onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && to(e.clientX)}
    >
      <img
        src={props.after}
        alt={`After: ${props.text}`}
        draggable={false}
        className="absolute inset-0 size-full object-contain"
        onLoad={(e) =>
          setShape(shapeOf(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight))
        }
        onError={() => props.onError?.(props.after)}
      />
      <img
        src={props.before}
        alt={`Before: ${props.text}`}
        draggable={false}
        className="absolute inset-0 size-full object-contain"
        style={{ clipPath: `inset(0 ${100 - at}% 0 0)` }}
        onError={() => props.onError?.(props.before)}
      />
      <Tag className="left-2">Before</Tag>
      <Tag className="right-2">After</Tag>
      <div
        ref={handle}
        role="slider"
        tabIndex={0}
        aria-label="How much of the before picture to show"
        aria-orientation="horizontal"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={share}
        aria-valuetext={`${share}% before`}
        className="group absolute inset-y-0 z-10 w-6 -translate-x-1/2 outline-none"
        style={{ left: `${at}%` }}
        onKeyDown={key}
      >
        <span
          aria-hidden
          className="absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 bg-primary"
        />
        <span
          aria-hidden
          className="absolute top-1/2 left-1/2 grid size-7 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-primary text-primary-foreground group-focus-visible:ring-2 group-focus-visible:ring-ring group-focus-visible:ring-offset-2 group-focus-visible:ring-offset-(--viewer)"
        >
          <ChevronsLeftRight className="size-4" />
        </span>
      </div>
    </div>
  );
}

const Tag = (props: { className: string; children: string }) => (
  <span
    aria-hidden
    className={cn(
      "pointer-events-none absolute top-2 rounded bg-background/80 px-1.5 py-0.5 text-(length:--text-label) text-foreground",
      props.className,
    )}
  >
    {props.children}
  </span>
);

/** A change's before and after, larger, in a dialog. */
export function Compare(props: { change?: Changed; onClose: () => void }) {
  const c = props.change;
  return (
    <Dialog open={!!c} onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="max-w-3xl gap-3">
        <div className="grid gap-1 pr-6">
          <DialogTitle>Before and after</DialogTitle>
          <DialogDescription>{c?.text}</DialogDescription>
        </div>
        {c?.before && c.after && (
          <Wipe
            before={c.before}
            after={c.after}
            text={c.text}
            className="mx-auto w-[min(100%,calc(60vh*var(--shape)))]"
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
