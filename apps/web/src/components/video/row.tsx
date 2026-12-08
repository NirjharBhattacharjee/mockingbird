import type { Bar, Timeline } from "@mockingbird/wire";
import type { MouseEvent, ReactNode } from "react";
import { cn } from "@/lib/utils";
import { blocks, clock } from "@/lib/video";

const LABEL = "grid grid-cols-[4.25rem_minmax(0,1fr)] items-center gap-2";

/** One row of a timeline: its bars as buttons, and the marker of where the player is. */
export function Row(props: {
  name: string;
  tl: Timeline;
  bars: Bar[];
  time: number;
  onSeek: (seconds: number) => void;
  tall?: boolean;
  tone?: string;
  /** The selected bar, when it's in this row. */
  picked?: string;
  /** Selects a bar; missing where nothing can be selected. */
  onPick?: (id: string) => void;
  /** Drawn over the bars: the selected clip's ends. */
  children?: ReactNode;
}) {
  const { tl, onSeek, onPick } = props;
  const placed = blocks(props.bars, tl.length);
  const at = Math.min(100, Math.max(0, (props.time / tl.length) * 100));
  const seekTo = (e: MouseEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    onSeek(((e.clientX - box.left) / box.width) * tl.length);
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
        {placed.length === 0 && (
          <span className="absolute inset-0 flex items-center px-2 text-xs text-muted-foreground">
            None
          </span>
        )}
        {placed.map(({ bar, left, width }) => (
          <button
            key={bar.id}
            type="button"
            aria-label={`${bar.label}, ${clock(bar.start)} to ${clock(bar.start + bar.length)}`}
            aria-pressed={onPick ? bar.id === props.picked : undefined}
            title={bar.label}
            className={cn(
              "group absolute inset-y-0 min-w-1 overflow-hidden border-r-2 border-background bg-cover bg-center text-left outline-none focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
              !bar.still && (props.tone ?? "bg-primary/25"),
              !props.tall && "rounded-sm",
              bar.id === props.picked && "z-10 ring-2 ring-primary ring-inset",
            )}
            style={{
              left: `${left}%`,
              width: `${width}%`,
              ...(bar.still ? { backgroundImage: `url("${bar.still}")` } : {}),
            }}
            onClick={(e) => {
              onPick?.(bar.id);
              // A keyboard press has no pointer position, so it goes to the block's start.
              if (e.detail !== 0) return;
              e.stopPropagation();
              onSeek(bar.start);
            }}
          >
            <span
              className={cn(
                "absolute inset-x-0 truncate px-1.5 text-[11px] leading-5",
                props.tall ? "bottom-0" : "top-1/2 -translate-y-1/2",
                bar.still
                  ? "bg-black/60 text-white opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
                  : "text-foreground",
              )}
            >
              {bar.label}
            </span>
          </button>
        ))}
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
  return (
    <div className={LABEL}>
      <span />
      <div className="flex justify-between text-[11px] text-muted-foreground tabular-nums">
        <span>0:00</span>
        <span>{clock(length / 2)}</span>
        <span>{clock(length)}</span>
      </div>
    </div>
  );
}
