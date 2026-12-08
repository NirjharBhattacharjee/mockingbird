import type { Bar, Timeline } from "@mockingbird/wire";
import { ChevronDown } from "lucide-react";
import { type MouseEvent, useState } from "react";
import { cn } from "@/lib/utils";
import { blocks, clock } from "@/lib/video";
import { Button } from "../ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";

/** A video's timeline, read-only: the clips as pictures, and on request the rows laid over them. */
export function TimelineView(props: {
  timelines: Timeline[];
  time: number;
  /** Moves the player; missing when there's no player to move. */
  onSeek?: (seconds: number) => void;
}) {
  const [name, setName] = useState<string>();
  const [open, setOpen] = useState(false);
  const tl = props.timelines.find((x) => x.name === name) ?? props.timelines[0];
  const empty = !tl || !(tl.length > 0) || tl.clips.length === 0;

  return (
    <div className="grid gap-2">
      <div className="flex min-w-0 items-center gap-2">
        <h2 className="text-sm font-semibold">Timeline</h2>
        {props.timelines.length > 1 && tl && (
          <Select value={tl.name} onValueChange={setName}>
            <SelectTrigger aria-label="Which video" className="max-w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {props.timelines.map((x) => (
                <SelectItem key={x.name} value={x.name}>
                  {x.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {!empty && (
          <Button
            variant="ghost"
            size="sm"
            className="ml-auto text-muted-foreground"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            {open ? "Fewer rows" : "All rows"}
            <ChevronDown className={cn("transition-transform", open && "rotate-180")} />
          </Button>
        )}
      </div>
      {empty || !tl ? (
        <p className="rounded-lg border border-dashed px-3 py-4 text-center text-sm text-muted-foreground">
          Nothing is on the timeline yet.
        </p>
      ) : (
        <div className="grid gap-1.5">
          <Row name="Clips" tl={tl} bars={tl.clips} {...props} tall />
          {open && (
            <>
              <Row name="Text" tl={tl} bars={tl.texts} {...props} tone="bg-primary/20" />
              <Row name="Overlays" tl={tl} bars={tl.inserts} {...props} tone="bg-warning/30" />
              <Row name="Sound" tl={tl} bars={tl.sound} {...props} tone="bg-success/25" />
              <Row
                name="Captions"
                tl={tl}
                bars={
                  tl.captions
                    ? [{ id: "on", start: 0, length: tl.length, label: "Captions on" }]
                    : []
                }
                {...props}
                tone="bg-muted-foreground/20"
              />
            </>
          )}
          <Ruler length={tl.length} />
        </div>
      )}
    </div>
  );
}

const LABEL = "grid grid-cols-[4.25rem_minmax(0,1fr)] items-center gap-2";

function Row(props: {
  name: string;
  tl: Timeline;
  bars: Bar[];
  time: number;
  onSeek?: (seconds: number) => void;
  tall?: boolean;
  tone?: string;
}) {
  const { tl, onSeek } = props;
  const placed = blocks(props.bars, tl.length);
  const at = Math.min(100, Math.max(0, (props.time / tl.length) * 100));
  const seekTo = (e: MouseEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    onSeek?.(((e.clientX - box.left) / box.width) * tl.length);
  };

  return (
    <div className={LABEL}>
      <span className="truncate text-xs text-muted-foreground">{props.name}</span>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a pointer shortcut; each block is a button for the keyboard. */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: as above. */}
      <div
        className={cn(
          "relative overflow-hidden rounded-md bg-muted",
          props.tall ? "h-14" : "h-6",
          onSeek && "cursor-pointer",
        )}
        onClick={onSeek && seekTo}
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
            title={bar.label}
            className={cn(
              "group absolute inset-y-0 min-w-1 overflow-hidden border-r-2 border-background bg-cover bg-center text-left outline-none focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
              !bar.still && (props.tone ?? "bg-primary/25"),
              !props.tall && "rounded-sm",
            )}
            style={{
              left: `${left}%`,
              width: `${width}%`,
              ...(bar.still ? { backgroundImage: `url("${bar.still}")` } : {}),
            }}
            onClick={(e) => {
              // A keyboard press has no pointer position, so it goes to the block's start.
              if (e.detail !== 0) return;
              e.stopPropagation();
              onSeek?.(bar.start);
            }}
          >
            <span
              className={cn(
                "absolute inset-x-0 bottom-0 truncate px-1.5 text-[11px] leading-5",
                bar.still
                  ? "bg-black/60 text-white opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
                  : "text-foreground",
              )}
            >
              {bar.label}
            </span>
          </button>
        ))}
        {onSeek && (
          <span
            aria-hidden
            className="pointer-events-none absolute inset-y-0 z-20 w-0.5 -translate-x-1/2 bg-destructive"
            style={{ left: `${at}%` }}
          />
        )}
      </div>
    </div>
  );
}

function Ruler({ length }: { length: number }) {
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
