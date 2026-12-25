import type { Bar, HandOp, Timeline } from "@mockingbird/wire";
import { CircleAlert } from "lucide-react";
import { type MouseEvent, type PointerEvent, type ReactNode, useRef, useState } from "react";
import { moveTo, slot } from "@/lib/hand";
import { onBar } from "@/lib/on-bar";
import { cn } from "@/lib/utils";
import { blocks, clock } from "@/lib/video";

const LABEL = "grid grid-cols-[4.25rem_minmax(0,1fr)] items-center gap-2";
/** How far, in px, a pointer goes along a clip before it's a drag and not a click. */
const SLOP = 5;

/** One row of a timeline: its bars as buttons, and the marker of where the player is. */
export function Row(props: {
  name: string;
  tl: Timeline;
  bars: Bar[];
  time: number;
  onSeek: (seconds: number) => void;
  tall?: boolean;
  tone?: string;
  /** What an empty row says; nothing when it says nothing. */
  empty?: string;
  /** The selected bar, when it's in this row. */
  picked?: string;
  /** Selects a bar; missing where nothing can be selected. */
  onPick?: (id: string) => void;
  /** Moves a dragged bar to a new place in the cut (#407); missing where bars can't be moved. */
  onMove?: (ops: HandOp[]) => void;
  /** Drawn over the bars: the selected bar's ends. */
  children?: ReactNode;
}) {
  const { tl, onSeek, onPick, onMove } = props;
  // A bar being dragged: where the pointer went down, and where it is now, in seconds of the video.
  const [drag, setDrag] = useState<{ id: string; x: number; time?: number }>();
  /** The click that ends a drag, which isn't a click on the bar or the row. */
  const dropped = useRef(false);
  const timeOf = (e: PointerEvent<HTMLElement>) => {
    const box = e.currentTarget.parentElement?.getBoundingClientRect();
    return box?.width ? ((e.clientX - box.left) / box.width) * tl.length : undefined;
  };
  const gap = drag?.time === undefined ? undefined : slot(props.bars, drag.id, drag.time);
  const moves = drag?.time !== undefined && moveTo(props.bars, drag.id, drag.time).length > 0;
  const placed = blocks(props.bars, tl.length);
  const at = Math.min(100, Math.max(0, (props.time / tl.length) * 100));
  const seekTo = (e: MouseEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const id = (e.target as Element).closest<HTMLElement>("[data-bar]")?.dataset.bar;
    const on = props.bars.find((b) => b.id === id);
    onSeek(onBar(on, ((e.clientX - box.left) / box.width) * tl.length));
  };

  return (
    <div className={LABEL}>
      <span className="truncate text-xs text-muted-foreground">{props.name}</span>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a pointer shortcut; each block is a button for the keyboard. */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: as above. */}
      <div
        className={cn(
          "relative cursor-pointer overflow-hidden rounded-md bg-muted",
          // Tall enough for a finger where the panel fills a narrow window, or on a touch screen.
          props.tall ? "h-14" : "h-6 max-lg:h-10 pointer-coarse:h-10",
        )}
        onClick={seekTo}
        data-row={props.name}
      >
        {placed.length === 0 && props.empty && (
          <span className="absolute inset-0 flex items-center px-2 text-xs text-muted-foreground">
            {props.empty}
          </span>
        )}
        {placed.map(({ bar, left, width }) => (
          <button
            key={bar.id}
            type="button"
            aria-label={`${bar.label}, ${clock(bar.start)} to ${clock(bar.start + bar.length)}${bar.missing ? ", its file can't be found" : ""}`}
            aria-pressed={onPick ? bar.id === props.picked : undefined}
            title={bar.missing ? `${bar.missing} can't be found` : bar.label}
            data-missing={bar.missing}
            data-bar={bar.id}
            className={cn(
              "group absolute inset-y-0 min-w-1 overflow-hidden border-r-2 border-background bg-cover bg-center text-left outline-none focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
              !bar.still && (bar.missing ? "bg-destructive/15" : (props.tone ?? "bg-primary/25")),
              !props.tall && "rounded-sm",
              bar.id === props.picked && "z-10 ring-2 ring-primary ring-inset",
              // Up and down still scroll the page on a touch screen; along the row is a drag.
              onMove && "cursor-grab touch-pan-y",
              drag?.id === bar.id && drag.time !== undefined && "cursor-grabbing opacity-50",
            )}
            style={{
              left: `${left}%`,
              width: `${width}%`,
              ...(bar.still ? { backgroundImage: `url("${bar.still}")` } : {}),
            }}
            onPointerDown={(e) => {
              dropped.current = false;
              if (!onMove || e.button !== 0) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              setDrag({ id: bar.id, x: e.clientX });
            }}
            onPointerMove={(e) => {
              if (drag?.id !== bar.id) return;
              if (drag.time === undefined && Math.abs(e.clientX - drag.x) < SLOP) return;
              setDrag({ ...drag, time: timeOf(e) });
            }}
            onPointerUp={(e) => {
              if (drag?.id !== bar.id) return;
              setDrag(undefined);
              const time = drag.time === undefined ? undefined : timeOf(e);
              if (time === undefined) return;
              dropped.current = true;
              onMove?.(moveTo(props.bars, bar.id, time));
            }}
            // A drag that loses the pointer (a window switch, a cancelled touch) ends with no change.
            onPointerCancel={() => setDrag(undefined)}
            onLostPointerCapture={() => setDrag(undefined)}
            onClick={(e) => {
              if (dropped.current) {
                dropped.current = false;
                e.stopPropagation();
                return;
              }
              onPick?.(bar.id);
              // A keyboard press has no pointer position, so it goes to the block's start.
              if (e.detail !== 0) return;
              e.stopPropagation();
              onSeek(onBar(bar, bar.start));
            }}
          >
            {bar.missing && (
              <CircleAlert
                aria-hidden
                className={cn(
                  "absolute right-1 size-3.5 text-destructive",
                  props.tall ? "top-1" : "top-1/2 -translate-y-1/2",
                )}
              />
            )}
            <span
              className={cn(
                "absolute inset-x-0 truncate px-1.5 text-[11px] leading-5",
                props.tall ? "bottom-0" : "top-1/2 -translate-y-1/2",
                bar.still
                  ? "bg-viewer/60 text-on-viewer opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
                  : "text-foreground",
              )}
            >
              {bar.label}
            </span>
          </button>
        ))}
        {gap && moves && (
          <span
            aria-hidden
            data-slot
            className="pointer-events-none absolute inset-y-0 z-30 w-1 -translate-x-1/2 rounded-full bg-primary"
            style={{ left: `${Math.min(100, Math.max(0, (gap.at / tl.length) * 100))}%` }}
          />
        )}
        {props.children}
        <span
          aria-hidden
          className="pointer-events-none absolute inset-y-0 z-20 w-0.5 -translate-x-1/2 bg-destructive"
          style={{ left: `${at}%` }}
        />
      </div>
    </div>
  );
}

export function Ruler({ length }: { length: number }) {
  // On the whole second it names, not halfway (#951). A video too short to have one between its ends has none.
  const mid = Math.round(length / 2);
  return (
    <div className={LABEL}>
      <span />
      <div className="relative flex justify-between text-[11px] text-muted-foreground tabular-nums">
        <span>0:00</span>
        {mid > 0 && mid < Math.round(length) && (
          <span className="absolute -translate-x-1/2" style={{ left: `${(mid / length) * 100}%` }}>
            {clock(mid)}
          </span>
        )}
        <span>{clock(length)}</span>
      </div>
    </div>
  );
}
