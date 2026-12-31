import type { Bar, HandOp, Timeline } from "@mockingbird/wire";
import { CircleAlert } from "lucide-react";
import { type MouseEvent, type PointerEvent, type ReactNode, useRef, useState } from "react";
import { moveTo, slot } from "@/lib/hand";
import { onBar } from "@/lib/on-bar";
import { cn } from "@/lib/utils";
import { blocks, clock } from "@/lib/video";
import { AgentMark } from "../colour/agent-mark";

/** A row's name, then its bars. The strip's playhead starts where the bars do (`left-18`). */
export const ROW = "grid grid-cols-[4.5rem_minmax(0,1fr)] items-stretch";
/** The name stays in sight when the rows are zoomed and scrolled along under it. */
export const LABEL =
  "sticky left-0 z-(--names) flex min-w-0 items-center bg-background text-(length:--text-secondary) text-muted-foreground in-[.dock]:bg-sidebar";
/** How far, in px, a pointer goes along a clip before it's a drag and not a click. */
const SLOP = 5;

/** One row of a timeline: its bars as buttons. */
export function Row(props: {
  name: string;
  tl: Timeline;
  bars: Bar[];
  onSeek: (seconds: number) => void;
  tall?: boolean;
  tone?: string;
  /** What a bar says, when it isn't its label. */
  shows?: string;
  /** What an empty row says; nothing when it says nothing. */
  empty?: string;
  /** The selected bar, when it's in this row. */
  picked?: string;
  /** Selects a bar; missing where nothing can be selected. */
  onPick?: (id: string) => void;
  /** On a grading page: the clip under the playhead, and which have a grade, saved or not, or one the agent changed. */
  grading?: {
    clip: string;
    mark: (bar: Bar) => "unsaved" | "saved" | undefined;
    agent: Set<string>;
  };
  /** Moves a dragged bar to a new place in the cut (#407); missing where bars can't be moved. */
  onMove?: (ops: HandOp[]) => void;
  /** Drawn over the bars: the selected bar's ends. */
  children?: ReactNode;
}) {
  const { tl, onSeek, onPick, onMove, grading } = props;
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
  const seekTo = (e: MouseEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const id = (e.target as Element).closest<HTMLElement>("[data-bar]")?.dataset.bar;
    const on = props.bars.find((b) => b.id === id);
    onSeek(onBar(on, ((e.clientX - box.left) / box.width) * tl.length));
  };

  return (
    <div className={ROW}>
      <span className={LABEL}>
        <span className="truncate">{props.name}</span>
      </span>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a pointer shortcut; each block is a button for the keyboard. */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: as above. */}
      <div
        className={cn(
          "relative cursor-pointer overflow-hidden rounded-md",
          // Tall enough for a finger where the panel fills a narrow window, or on a touch screen.
          props.tall
            ? "h-11"
            : "h-7.5 bg-[color:color-mix(in_oklab,light-dark(var(--border),var(--muted))_40%,transparent)] max-lg:h-10 pointer-coarse:h-10",
        )}
        {...(grading && { role: "group", "aria-label": "Clips" })}
        onClick={seekTo}
        data-row={props.name}
      >
        {placed.length === 0 && props.empty && (
          <span className="absolute inset-0 flex items-center px-2 text-(length:--text-secondary) text-muted-foreground">
            {props.empty}
          </span>
        )}
        {placed.map(({ bar, left, width }) => {
          const mark = grading?.mark(bar);
          const agent = grading?.agent.has(bar.id);
          const name = grading
            ? `Clip ${props.bars.indexOf(bar) + 1}, ${bar.label}${mark ? (mark === "saved" ? ", graded" : ", unsaved") : ""}${agent ? ", changed by the agent" : ""}`
            : `${bar.label}, ${clock(bar.start)} to ${clock(bar.start + bar.length)}`;
          const on = bar.id === (grading ? grading.clip : props.picked);
          return (
            <button
              key={bar.id}
              type="button"
              aria-label={`${name}${bar.missing ? ", its file can't be found" : ""}`}
              aria-current={grading ? on : undefined}
              aria-pressed={onPick && !grading ? on : undefined}
              title={bar.missing ? `${bar.missing} can't be found` : bar.label}
              data-missing={bar.missing}
              data-bar={bar.id}
              className={cn(
                "group absolute inset-y-0 min-w-1 overflow-hidden border-r-2 border-transparent! bg-[length:auto_100%] bg-clip-padding bg-repeat-x text-left outline-none focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                !bar.still && (bar.missing ? "bg-destructive/15" : (props.tone ?? "bg-primary/25")),
                !props.tall && "rounded-sm",
                agent && "@container",
                on && "z-10 rounded-sm ring-2 ring-primary ring-inset",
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
                  "absolute inset-x-0 truncate px-2 text-(length:--text-secondary) leading-5",
                  props.tall ? "bottom-0" : "top-1/2 -translate-y-1/2",
                  bar.still
                    ? "bg-viewer/60 text-on-viewer opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
                    : "text-foreground",
                )}
              >
                {props.shows ?? bar.label}
              </span>
              {/* Under the dot on a clip too short for the two side by side. */}
              {agent && <AgentMark className="absolute top-1 left-1 @max-[2rem]:top-4.5" />}
              {mark && (
                <span
                  data-dot={mark}
                  className={cn(
                    "absolute top-1 size-2.5 rounded-full border-2",
                    // Beside the mark for a file that's gone, not on it.
                    bar.missing ? "right-5.5" : "right-1",
                    mark === "unsaved"
                      ? "border-primary! bg-(--viewer)"
                      : "border-(--viewer)! bg-primary",
                  )}
                  aria-hidden
                />
              )}
            </button>
          );
        })}
        {gap && moves && (
          <span
            aria-hidden
            data-slot
            className="pointer-events-none absolute inset-y-0 z-30 w-1 -translate-x-1/2 rounded-full bg-primary"
            style={{ left: `${Math.min(100, Math.max(0, (gap.at / tl.length) * 100))}%` }}
          />
        )}
        {props.children}
      </div>
    </div>
  );
}
