import type { HandOp, Timeline } from "@mockingbird/wire";
import { Pause, Play, Scissors, ZoomIn, ZoomOut } from "lucide-react";
import { type ReactNode, useId } from "react";
import { NO_SPLIT, splitAt } from "@/lib/keys";
import { mostZoom, shareOf, zoomAt } from "@/lib/tracks";
import { useViewer } from "@/lib/use-grade";
import { cn } from "@/lib/utils";
import { timecode } from "@/lib/video";
import { PLAIN } from "../colour/choice";
import { Button } from "../ui/button";

/** The bar over the dock's tracks: where the player is, play and Split, then how far in the tracks are zoomed. */
export function Tools(props: {
  tl: Timeline;
  time: number;
  /** Plays or pauses; missing with nothing to play. */
  onPlay?: () => void;
  zoom: number;
  onZoom: (zoom: number) => void;
  split: ReactNode;
}) {
  const { tl, zoom, onZoom } = props;
  const { playing } = useViewer();
  const most = mostZoom(tl.length);
  const says = playing ? "Pause" : "Play";
  const step = (name: string, icon: ReactNode, by: number, off: boolean) => (
    <Button
      variant="ghost"
      size="icon-sm"
      className="size-6 text-muted-foreground pointer-coarse:size-9"
      aria-label={name}
      title={name}
      disabled={off}
      onClick={() => onZoom(zoom * by)}
    >
      {icon}
    </Button>
  );
  return (
    <div
      data-tools
      className="raised relative z-1 flex h-8 shrink-0 items-center gap-1 pr-3 pl-4 shadow-[var(--lit),var(--cast)] forced-colors:border-b text-(length:--text-label) whitespace-nowrap text-muted-foreground tabular-nums pointer-coarse:h-11"
    >
      <span data-timecode className="mr-2">
        <span className="text-(length:--text-secondary) font-semibold text-foreground">
          {timecode(props.time, tl.fps)}
        </span>{" "}
        / {timecode(tl.length, tl.fps)}
      </span>
      <Button
        variant="ghost"
        size="icon-sm"
        className="size-6 pointer-coarse:size-9 [&_svg]:size-3.5 [&_svg]:fill-current"
        aria-label={says}
        title={`${says} (Space)`}
        disabled={!props.onPlay}
        onClick={props.onPlay}
      >
        {playing ? <Pause /> : <Play />}
      </Button>
      {props.split}
      <span className="ml-auto flex items-center gap-1">
        {step("Zoom out", <ZoomOut />, 0.5, zoom <= 1)}
        <input
          type="range"
          aria-label="Zoom"
          aria-valuetext={`${Number(zoom.toFixed(1))} times`}
          className="zoom h-6 w-28 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring @max-xl/dock:w-16"
          min={0}
          max={1}
          step={0.01}
          value={shareOf(zoom, most)}
          onChange={(e) => onZoom(zoomAt(Number(e.currentTarget.value), most))}
          // Dragged and let go, the keyboard is the timeline's again: Space plays.
          onPointerUp={(e) => e.currentTarget.blur()}
        />
        {step("Zoom in", <ZoomIn />, 2, zoom >= most)}
        <Button
          variant="ghost"
          size="sm"
          className="h-6 px-2 text-(length:--text-label) enabled:text-foreground pointer-coarse:h-9"
          title="Show the whole video"
          disabled={zoom <= 1}
          onClick={() => onZoom(1)}
        >
          Fit
        </Button>
      </span>
    </div>
  );
}

/** Cuts the clip under the player in two, as S does. Where S would refuse, it's shut and says why. */
export function Split(props: {
  tl: Timeline;
  time: number;
  /** Why nothing can be changed now, while it can't. */
  locked?: string;
  /** A change is being saved, and what's here is from before it. */
  saving: boolean;
  onOps: (ops: HandOp[]) => void;
}) {
  const hint = useId();
  const ops = splitAt(props.tl, props.time);
  const why = props.locked ?? (ops.length ? undefined : NO_SPLIT);
  return (
    <>
      {/* A shut button has no tooltip of its own. */}
      <span title={why ?? "Split the clip at the player (S)"} className="inline-flex">
        <Button
          variant="ghost"
          size="sm"
          className={cn(PLAIN, "h-6 px-2.5 text-(length:--text-label) pointer-coarse:h-9")}
          data-hand="Split here"
          aria-describedby={why && hint}
          disabled={!!why || props.saving}
          onClick={() => props.onOps(ops)}
        >
          <Scissors /> Split
        </Button>
      </span>
      {why && (
        <span id={hint} className="sr-only">
          {why}
        </span>
      )}
    </>
  );
}
