import type { Bar } from "@mockingbird/wire";
import { Ellipsis, SplitSquareHorizontal } from "lucide-react";
import { useEffect, useState } from "react";
import { typing } from "@/lib/keys";
import { cn } from "@/lib/utils";
import { Button } from "../ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { AgentMark } from "./agent-mark";
import { ICON } from "./save";

/** A clip's frame; nothing at all when it has none, rather than a broken-image icon. */
function Frame(props: { src: string }) {
  const [bad, setBad] = useState<string>();
  if (bad === props.src) return null;
  return (
    <img
      src={props.src}
      alt=""
      className="size-full object-cover"
      onError={() => setBad(props.src)}
    />
  );
}

/**
 * The side panel's Colour tab's clips, as frames in a row: a full dot on each graded one, a hollow one on each with a grade
 * not saved yet, and a plus on each the agent changed. Picking one moves the playhead to it.
 */
export function Clips(props: {
  clips: Bar[];
  picked: string;
  unsaved: Set<string>;
  /** Those whose grade the agent changed. */
  agent: Set<string>;
  onPick: (c: Bar) => void;
}) {
  return (
    <ol aria-label="Clips" className="flex gap-1.5 overflow-x-auto p-0.5 pb-1">
      {props.clips.map((c, n) => {
        const on = c.id === props.picked;
        const unsaved = props.unsaved.has(c.id);
        const agent = props.agent.has(c.id);
        return (
          <li key={c.id} className="w-24 shrink-0">
            <button
              type="button"
              aria-current={on}
              aria-label={`Clip ${n + 1}, ${c.label}${unsaved ? ", unsaved" : c.grade ? ", graded" : ""}${agent ? ", changed by the agent" : ""}`}
              onClick={() => props.onPick(c)}
              className="group grid w-full gap-0.5 text-left outline-none"
            >
              <span
                className={cn(
                  "relative block aspect-video overflow-hidden rounded-md bg-(--viewer) ring-1 ring-border transition-shadow duration-(--dur-1) group-hover:ring-input group-focus-visible:ring-2 group-focus-visible:ring-ring",
                  on && "ring-2 ring-primary group-hover:ring-primary",
                )}
              >
                {c.still && <Frame src={c.still} />}
                {agent && <AgentMark className="absolute top-1 left-1" />}
                {(c.grade || unsaved) && (
                  <span
                    data-dot={unsaved ? "unsaved" : "saved"}
                    className={cn(
                      "absolute top-1 right-1 size-2 rounded-full ring-2",
                      unsaved ? "bg-(--viewer) ring-primary" : "bg-primary ring-(--viewer)",
                    )}
                    aria-hidden
                  />
                )}
              </span>
              <span
                className={cn(
                  "truncate text-(length:--text-label)",
                  on ? "text-foreground" : "text-muted-foreground",
                )}
              >
                {c.label}
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

/** What makes a button one that's held, by a pointer or by Space or Enter. */
export const holds = (set: (on: boolean) => void) => {
  const presses = (e: React.KeyboardEvent) => e.key === " " || e.key === "Enter";
  return {
    onPointerDown: (e: React.PointerEvent) => {
      if (e.button === 0) set(true);
    },
    onPointerUp: () => set(false),
    onPointerLeave: () => set(false),
    // A touch the system takes away, and a key let go of on the next button: no release comes here.
    onPointerCancel: () => set(false),
    onBlur: () => set(false),
    onKeyDown: (e: React.KeyboardEvent) => {
      if (!presses(e)) return;
      e.preventDefault();
      set(true);
    },
    onKeyUp: (e: React.KeyboardEvent) => {
      if (presses(e)) set(false);
    },
  };
};

/** Hold to see the frame as shot: the button, or the \ key anywhere outside a text field. */
export function Compare(props: {
  on: boolean;
  set: (on: boolean) => void;
  disabled?: boolean;
  /** The dock's row has room for its icon alone. */
  dock?: boolean;
}) {
  const { set } = props;
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === "\\" && !e.repeat && !typing(e.target)) set(true);
    };
    const up = (e: KeyboardEvent) => {
      if (e.key === "\\") set(false);
    };
    const away = () => set(false);
    addEventListener("keydown", down);
    addEventListener("keyup", up);
    addEventListener("blur", away);
    return () => {
      removeEventListener("keydown", down);
      removeEventListener("keyup", up);
      removeEventListener("blur", away);
    };
  }, [set]);
  return (
    <Button
      variant={props.on ? "secondary" : "ghost"}
      size={props.dock ? "icon-sm" : "sm"}
      className={cn("select-none", props.dock && ICON)}
      aria-pressed={props.on}
      aria-label="Hold to compare"
      disabled={props.disabled}
      title="Hold to see it as shot (or hold \)"
      {...holds(set)}
    >
      <SplitSquareHorizontal /> {!props.dock && "Compare"}
    </Button>
  );
}

/** What's done to a whole page or grade at once, behind one button in the dock's row. */
export function More(props: {
  /** Puts the page's settings back; missing on Match, which has none. */
  onPage?: () => void;
  /** Puts every setting back; missing when nothing is set. */
  onAll?: () => void;
  /** Gives every clip this grade; missing with one clip. */
  onEvery?: () => void;
  /** Opens the notes kept about colour, which aren't this grade's: always to be had. */
  onNotes: () => void;
  disabled: boolean;
}) {
  const items = [
    ["Reset this page", props.onPage],
    ["Reset the whole grade", props.onAll],
    ["Apply to every clip", props.onEvery],
  ] as const;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" className={ICON} aria-label="More" title="More">
          <Ellipsis />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {items.map(([name, act]) => (
          <DropdownMenuItem key={name} disabled={props.disabled || !act} onSelect={act}>
            {name}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={props.onNotes}>Colour notes</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
