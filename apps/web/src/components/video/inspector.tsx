import type { Bar, HandOp, Timeline } from "@mockingbird/wire";
import { ArrowLeft, ArrowRight, Scissors, Trash2 } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { move, remove, show, split, startSound, trimTo } from "@/lib/hand";
import { cn } from "@/lib/utils";
import { Button } from "../ui/button";
import { Input, Label } from "../ui/input";

/** The rows something can be selected on. */
export type Kind = "clip" | "text" | "overlay" | "sound";

const NAMES: Record<Kind, string> = {
  clip: "Clip",
  text: "Text",
  overlay: "Overlay",
  sound: "Sound",
};

/** Tall enough for a finger where the panel fills a narrow window, or on a touch screen. */
const TOUCH = "max-lg:h-10 pointer-coarse:h-10";

/**
 * What can be done to the bar selected on the timeline. Each control makes
 * one change through `onOps`. A field makes its change when it's left or
 * Enter is pressed, never while it's being typed in.
 */
export function Inspector(props: {
  kind: Kind;
  bar: Bar;
  tl: Timeline;
  /** Where the player is, in seconds. */
  time: number;
  /** The buttons are off: the agent is working, or a change is being made. */
  disabled: boolean;
  /**
   * The fields are off: the agent is working. While a change is made they
   * stay on (#424), so the one a person moved to keeps the keyboard and
   * what's typed in it, and its change waits for the one before.
   */
  locked: boolean;
  onOps: (ops: HandOp[]) => void;
}) {
  const { kind, bar, tl, disabled, locked, onOps } = props;
  const hint = useId();
  const cut = kind === "clip" ? split(bar, props.time) : [];

  const act = (name: string, icon: ReactNode, ops: HandOp[], more?: { describedBy?: string }) => (
    <Button
      variant="outline"
      size="sm"
      className={TOUCH}
      data-hand={name}
      disabled={disabled || ops.length === 0}
      aria-describedby={more?.describedBy}
      onClick={() => onOps(ops)}
    >
      {icon} {name}
    </Button>
  );

  /** A field of seconds; an empty one is no number, so it changes nothing. */
  const seconds = (label: string, value: number, ops: (n: number) => HandOp[], name?: string) => (
    <Field
      seconds
      label={label}
      name={name}
      value={String(Number(value.toFixed(2)))}
      disabled={locked}
      onCommit={(typed) => onOps(ops(typed.trim() === "" ? Number.NaN : Number(typed)))}
    />
  );

  return (
    <section
      aria-label={`${NAMES[kind]}: ${bar.label}`}
      className="grid gap-3 rounded-lg border bg-card p-3 text-card-foreground"
    >
      <h3 className="flex min-w-0 items-baseline gap-2 text-sm font-medium">
        <span className="shrink-0 rounded-full bg-secondary px-2 py-0.5 text-xs text-secondary-foreground">
          {NAMES[kind]}
        </span>
        <span className="min-w-0 truncate">{bar.label}</span>
      </h3>
      {kind === "text" && (
        <Field
          label="Words"
          value={bar.text ?? bar.label}
          disabled={locked}
          onCommit={(text) => onOps(show(bar, { text }))}
        />
      )}
      <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
        {kind === "clip" && bar.from !== undefined && bar.to !== undefined && (
          <>
            {seconds("Starts at", bar.from, (n) => trimTo(bar, "start", n))}
            {seconds("Ends at", bar.to, (n) => trimTo(bar, "end", n))}
          </>
        )}
        {(kind === "text" || kind === "overlay") && (
          <>
            {seconds("Shows from", bar.start, (start) => show(bar, { start }))}
            {seconds("to", bar.start + bar.length, (end) => show(bar, { end }), "Shows to")}
          </>
        )}
        {kind === "sound" && seconds("Starts at", bar.start, (n) => startSound(bar, n))}
        <p className="basis-full text-xs text-muted-foreground">
          {kind === "clip" ? "In seconds of the footage." : "In seconds of the video."}
        </p>
      </div>
      {kind === "text" && bar.y !== undefined && (
        <p className="text-xs text-muted-foreground">
          To move it, drag it up or down in the picture while it shows.
        </p>
      )}
      {kind === "overlay" && bar.box && (
        <p className="text-xs text-muted-foreground">
          {bar.follows
            ? "It follows something in the picture, so it can't be moved by hand."
            : "To move it, drag it in the picture while it shows. Drag its corner to resize it."}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {kind === "clip" && (
          <>
            {act("Split here", <Scissors />, cut, { describedBy: cut.length ? undefined : hint })}
            {act("Move earlier", <ArrowLeft />, move(tl.clips, bar.id, -1))}
            {act("Move later", <ArrowRight />, move(tl.clips, bar.id, 1))}
          </>
        )}
        {act("Delete", <Trash2 />, remove(bar.id))}
      </div>
      {kind === "clip" && cut.length === 0 && (
        <p id={hint} className="text-xs text-muted-foreground">
          To split this clip, move the player to a moment inside it.
        </p>
      )}
    </section>
  );
}

/** A field that makes its change when it's left or Enter is pressed. */
function Field(props: {
  label: string;
  /** What a screen reader calls it, when the label alone says too little. */
  name?: string;
  value: string;
  /** A number of seconds, a tenth at a time by its arrows. */
  seconds?: boolean;
  disabled: boolean;
  onCommit: (typed: string) => void;
}) {
  const id = useId();
  // What's being typed; nothing once it's sent, so the field shows the timeline's own value.
  const [typed, setTyped] = useState<string>();
  const commit = () => {
    if (typed === undefined) return;
    setTyped(undefined);
    props.onCommit(typed);
  };
  return (
    <div className={cn("grid gap-1", !props.seconds && "min-w-0")}>
      <Label htmlFor={id} className="text-xs font-normal text-muted-foreground">
        {props.label}
      </Label>
      <Input
        id={id}
        {...(props.seconds ? { type: "number", inputMode: "decimal", step: 0.1, min: 0 } : {})}
        aria-label={props.name}
        data-hand={props.name ?? props.label}
        className={cn(props.seconds && "w-24 tabular-nums", TOUCH)}
        disabled={props.disabled}
        value={typed ?? props.value}
        onChange={(e) => setTyped(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && commit()}
      />
    </div>
  );
}
