import type { Output, Rendering } from "@mockingbird/wire";
import { Check, ChevronDown } from "lucide-react";
import type { KeyboardEvent, MouseEvent, ReactNode, RefObject } from "react";
import { cn } from "@/lib/utils";
import { kindSaid, madeWhen } from "@/lib/video";
import { Button } from "../ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";

/**
 * What a button here does, once a press. The second press of a double click, or Enter held on, comes
 * a moment later, and can land on what took the place of the button it was meant for: after Stop,
 * the buttons that make a render, or the Stop of the video next in line. No other key held on
 * presses a button again, and Tab has to go on.
 */
export const once = (act: () => void) => ({
  onClick: (e: MouseEvent) => {
    if (e.detail < 2) act();
  },
  onKeyDown: (e: KeyboardEvent) => {
    if (e.repeat && e.key === "Enter") e.preventDefault();
  },
});

/** A line of the row: as tall as its buttons, whatever is in it, short of three lines of words. */
const LINE = "flex min-h-8 min-w-0 items-center max-lg:min-h-10 pointer-coarse:min-h-10";

/**
 * Under the player: which render shows, a menu when there are others, and the buttons that make
 * one. What's being made takes the buttons' place, never a line of its own: a line that came and
 * went would move the timeline under the pointer after each change. Two lines in a narrow panel.
 */
export function RenderRow(props: {
  outputs: Output[];
  shown: Output;
  now: number;
  onPick: (name: string) => void;
  making?: Rendering;
  stop?: () => void;
  save?: ReactNode;
  buttons: ReactNode;
  /** What holds the buttons, or what's being made in their place. */
  right: RefObject<HTMLDivElement | null>;
}) {
  const { outputs, shown, now, making } = props;
  const name = (
    <span className="truncate" title={`${kindSaid(shown)}, ${madeWhen(shown, now)}`}>
      <span className="font-medium text-foreground">{kindSaid(shown)}</span>{" "}
      <span aria-hidden>·</span> {madeWhen(shown, now)}
    </span>
  );
  return (
    <div
      data-render-row
      className="flex shrink-0 items-center gap-x-2 gap-y-1 text-xs @max-lg:gap-x-1 text-muted-foreground @max-[440px]:flex-col @max-[440px]:items-stretch"
    >
      <div className={cn(LINE, "flex-1 @max-[440px]:flex-none")}>
        {outputs.length > 1 ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className="-ml-2 min-w-0 shrink gap-1 pr-1 pl-2 text-muted-foreground max-lg:h-10 pointer-coarse:h-10"
                title="Other renders"
              >
                {name} <ChevronDown />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {outputs.map((o) => (
                <DropdownMenuItem key={o.name} onSelect={() => props.onPick(o.name)}>
                  <Check className={cn(o !== shown && "invisible")} aria-hidden />
                  {kindSaid(o)}, {madeWhen(o, now)}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          name
        )}
      </div>
      <div
        ref={props.right}
        tabIndex={-1}
        className={cn(
          LINE,
          "gap-2 outline-none @max-lg:gap-1",
          making && "max-w-md flex-2 @max-[440px]:max-w-none @max-[440px]:flex-none",
        )}
      >
        {props.save}
        {making ? (
          <span className="relative flex min-w-0 flex-1 items-center self-stretch">
            <Making {...making} stop={props.stop} bar="absolute inset-x-0 -bottom-1 bg-muted" />
          </span>
        ) : (
          props.buttons
        )}
      </div>
    </div>
  );
}

/**
 * A draft or the full video on its way: what it's doing, and a slim bar with the percent once the
 * server knows it. The bar stays empty while another video on the computer has its turn first
 * (#1360). `stop` stops it; a change made by hand meanwhile shows once it's done (#567).
 */
export function Making({
  fraction,
  full,
  queued,
  waiting,
  bar,
  stop,
}: Rendering & { bar: string; stop?: () => void }) {
  const pct =
    waiting || fraction === undefined
      ? undefined
      : Math.round(Math.min(1, Math.max(0, fraction)) * 100);
  const what = waiting
    ? "Waiting for another video to finish"
    : full
      ? "Making the full video"
      : "Making a preview";
  // With a change waiting there's more to say, in the same two lines.
  const words = !queued ? what : full ? "Full video" : "Preview";
  return (
    <>
      <span className="flex min-w-0 items-center gap-2">
        {/* A sentence about waiting is read whole, so it wraps: short enough for two lines in a
            wide font too, as a third would push the timeline down. */}
        <span className={queued || waiting ? "text-pretty leading-4" : "truncate"}>
          {words}
          {queued && waiting && ", waiting"}
          {pct !== undefined && `, ${pct}%`}
          {queued && ". Your change shows next."}
        </span>
        {stop && (
          <Button
            size="sm"
            variant="secondary"
            className="h-6 shrink-0 px-2 text-xs max-lg:h-10 pointer-coarse:h-10"
            aria-label={full ? "Stop making the full video" : "Stop making the preview"}
            {...once(stop)}
          >
            Stop
          </Button>
        )}
      </span>
      <span
        role="progressbar"
        aria-label={what}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        className={cn("block h-1 overflow-hidden rounded-full", bar)}
      >
        <span
          className={cn(
            "block h-full rounded-full bg-primary transition-[width]",
            waiting ? "w-0" : pct === undefined && "w-1/4 animate-pulse",
          )}
          style={pct === undefined ? undefined : { width: `${pct}%` }}
        />
      </span>
    </>
  );
}
