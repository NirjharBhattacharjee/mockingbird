import type { Bar, HandOp, Timeline } from "@mockingbird/wire";
import { CircleAlert } from "lucide-react";
import { type MouseEvent, type PointerEvent, type ReactNode, useRef, useState } from "react";
import { moveTo, slot } from "@/lib/hand";
import { onBar } from "@/lib/on-bar";
import { cn } from "@/lib/utils";
import { blocks, clock } from "@/lib/video";
import { AgentMark } from "../colour/agent-mark";
import { Face, fast, type Track } from "./face";

/** A row's name, as wide on every tab (`--track-w`, index.css), then its bars. */
export const ROW = "grid grid-cols-[var(--track-w)_minmax(0,1fr)] items-stretch";
/** The name stays in sight when the rows are zoomed and scrolled along under it. */
export const LABEL =
  "sticky left-0 z-(--names) flex min-w-0 items-center bg-background text-(length:--text-secondary) text-muted-foreground in-[.dock]:bg-(--raised) in-[.dock]:pl-4 in-[.dock_.well]:bg-(--well)!";
/** Where a track's bars go: edge to edge in the dock, a hairline under each, and rounded in the narrow window. */
export const LANE =
  "relative isolate cursor-pointer overflow-clip bg-dock box-content lg:border-b max-lg:rounded-sm in-[.dock]:border-(--seam)! in-[.dock]:bg-(--well)";
/** How tall a track is. In the narrow window, or on a touch screen, tall enough for a finger. */
const TALL: Record<Track, string> = {
  text: "h-6 max-lg:h-10 pointer-coarse:h-10",
  overlay: "h-9 max-lg:h-10 pointer-coarse:h-10",
  clip: "h-13 max-lg:h-11",
  voice: "h-14 max-lg:h-11",
  sound: "h-9.5 max-lg:h-10 pointer-coarse:h-10",
  captions: "h-6 max-lg:h-10 pointer-coarse:h-10",
};
/** How far, in px, a pointer goes along a clip before it's a drag and not a click. */
const SLOP = 5;

/** A track's name, and in the dock its badge before it. */
export function Head(props: { badge?: string; children: string }) {
  return (
    <span className={cn(LABEL, props.badge && "gap-2 border-(--seam)! border-r border-b")}>
      {props.badge && (
        <span className="w-4.5 text-(length:--text-label) font-semibold text-foreground">
          {props.badge}
        </span>
      )}
      <span className={cn("truncate", props.badge && "text-(length:--text-label)")}>
        {props.children}
      </span>
    </span>
  );
}

/** One row of a timeline: its bars as buttons. */
export function Row(props: {
  name: string;
  /** What's on it. A grading page has none: its clips are pictures alone. */
  kind?: Track;
  /** In the dock, the track's badge and what it's called beside it. */
  track?: [badge: string, name: string];
  tl: Timeline;
  bars: Bar[];
  onSeek: (seconds: number) => void;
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
  const { tl, kind, onSeek, onPick, onMove, grading } = props;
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
      <Head badge={props.track?.[0]}>{props.track?.[1] ?? props.name}</Head>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a pointer shortcut; each block is a button for the keyboard. */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: as above. */}
      <div
        className={
          kind
            ? cn(LANE, TALL[kind])
            : cn(
                "relative h-11 cursor-pointer overflow-hidden rounded-md",
                grading && "rounded-(--corner)",
              )
        }
        {...(grading && { role: "group", "aria-label": "Clips" })}
        onClick={seekTo}
        data-row={props.name}
        data-kind={kind}
      >
        {placed.length === 0 && props.empty && (
          <span className="absolute inset-0 flex items-center px-2 text-(length:--text-label) text-muted-foreground">
            {props.empty}
          </span>
        )}
        {placed.map(({ bar, left, width }) => {
          const mark = grading?.mark(bar);
          const agent = grading?.agent.has(bar.id);
          const name = grading
            ? `Clip ${props.bars.indexOf(bar) + 1}, ${bar.label}${mark ? (mark === "saved" ? ", graded" : ", unsaved") : ""}${agent ? ", changed by the agent" : ""}`
            : `${bar.label}${bar.speed && bar.speed !== 1 ? ` ${fast(bar.speed)}` : ""}, ${clock(bar.start)} to ${clock(bar.start + bar.length)}`;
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
                "group absolute inset-y-0 min-w-1 text-left outline-none",
                !kind &&
                  "overflow-hidden border-r-2 border-transparent! focus-visible:z-10 bg-[length:auto_100%] bg-clip-padding bg-repeat-x focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                !kind && !bar.still && (bar.missing ? "bg-destructive/15" : "bg-primary/25"),
                // A clip that comes in over a selected one stays over it: the two are seen where they cross.
                on &&
                  !kind &&
                  "z-10 rounded-sm ring-2 ring-primary ring-inset forced-colors:outline-2 forced-colors:-outline-offset-2 forced-colors:outline-solid",
                agent && "@container",
                // The space after it is taken off its width, so its corners are all alike.
                grading && "rounded-(--corner) border-r-0",
                // Up and down still scroll the page on a touch screen; along the row is a drag.
                onMove && "cursor-grab touch-pan-y",
                drag?.id === bar.id && drag.time !== undefined && "cursor-grabbing opacity-50",
              )}
              style={{
                left: `${left}%`,
                width: grading ? `calc(${width}% - 2px)` : `${width}%`,
                ...(bar.still && !kind ? { backgroundImage: `url("${bar.still}")` } : {}),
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
              {kind ? (
                <Face bar={bar} tl={tl} kind={kind} on={on} name={props.shows ?? bar.label} />
              ) : (
                <>
                  {bar.missing && (
                    <CircleAlert
                      aria-hidden
                      className="absolute top-1 right-1 size-3.5 text-destructive"
                    />
                  )}
                  <span
                    className={cn(
                      "absolute inset-x-0 bottom-0 truncate px-2 text-(length:--text-secondary) leading-5",
                      bar.still
                        ? "bg-viewer/60 text-on-viewer opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
                        : "text-foreground",
                    )}
                  >
                    {bar.label}
                  </span>
                </>
              )}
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
