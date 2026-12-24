import type { Bar, HandOp, Timeline } from "@mockingbird/wire";
import { ArrowLeft, ArrowRight, CircleAlert, Scissors, Trash2 } from "lucide-react";
import { type ReactNode, useEffect, useId, useState } from "react";
import {
  move,
  remove,
  SIZE,
  secondsOf,
  show,
  sizeTo,
  split,
  startSound,
  stepped,
  trimTo,
} from "@/lib/hand";
import { cn, composing } from "@/lib/utils";
import { Button } from "../ui/button";
import { Input, Label, Textarea } from "../ui/input";
import { FontList } from "./text-style";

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
  /** The fonts a text can be set in, and the project whose library they come from (#463). */
  fonts: string[];
  project: string;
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
  const alert = useId();
  const cut = kind === "clip" ? split(bar, props.time) : [];
  /**
   * Why the last thing typed in field `on` wasn't used (#423), until the bar
   * changes. Said while a save was out (`saving`), it outlasts that save's
   * reload of the bar, which isn't a new change.
   */
  const [why, setWhy] = useState<{ on: string; text: string; id: string; saving: boolean }>();
  // What the bar is, not which object it is: each read of the video makes new ones (#559).
  const is = JSON.stringify(bar);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `is` stands for the bar.
  useEffect(
    () => setWhy((w) => (w?.saving && w.id === bar.id ? { ...w, saving: false } : undefined)),
    [is],
  );
  // A save that left this bar as it was ends too: after the effect above, so one that did
  // change it has kept the sentence first. The next change to the bar then clears it.
  useEffect(() => {
    if (!disabled) setWhy((w) => (w?.saving ? { ...w, saving: false } : w));
  }, [disabled]);
  // A field's change is out, so the buttons stay on: the press that left the field, by pointer
  // or by Tab, waits behind it (#957). A button's own change turns them off again (#559).
  const [fieldOut, setFieldOut] = useState(false);
  // The words just sent, shown until their save is answered: the old ones back for that long
  // would change the field's height and move the button under the mouse.
  const [sent, setSent] = useState<{ id: string; text: string }>();
  useEffect(() => {
    if (disabled) return;
    setFieldOut(false);
    setSent(undefined);
  }, [disabled]);
  // What's typed during a save is checked against the bar as it was before that save lands, a
  // known limit: the server still refuses a change that turns out bad once it does. It's sent
  // even when it matches that bar (`again`), since the save may be what it changes back.
  const ask = (on: string, asked: HandOp[] | string) => {
    setWhy(
      typeof asked === "string" ? { on, text: asked, id: bar.id, saving: disabled } : undefined,
    );
    if (typeof asked === "string") return false;
    if (!disabled && asked.length > 0) setFieldOut(true);
    onOps(asked);
    return asked.length > 0;
  };
  /** What a field needs so a screen reader ties a refusal to it. */
  const flag = (on: string) => (why?.on === on ? { invalid: true, describedBy: alert } : {});
  // A text or an overlay ends by the end of the video, when there's a clip to make one.
  const length = tl.clips.length > 0 ? tl.length : undefined;

  // `waits`: off until every save is in, for a change worked out from the bar as it is (#559).
  const act = (
    name: string,
    icon: ReactNode,
    ops: HandOp[],
    more?: { describedBy?: string; waits?: boolean },
  ) => (
    <Button
      variant="outline"
      size="sm"
      className={TOUCH}
      data-hand={name}
      disabled={locked || (disabled && (!fieldOut || more?.waits)) || ops.length === 0}
      aria-describedby={more?.describedBy}
      onClick={() => {
        setFieldOut(false);
        onOps(ops);
      }}
    >
      {icon} {name}
    </Button>
  );

  /** A field of seconds; an empty one changes nothing. */
  const seconds = (
    label: string,
    value: number,
    ops: (n: number) => HandOp[] | string,
    name?: string,
  ) => (
    <Field
      number
      label={label}
      name={name}
      value={String(Number(value.toFixed(2)))}
      disabled={locked}
      {...flag(name ?? label)}
      onCommit={(typed) => {
        const n = secondsOf(typed);
        if (n !== undefined) ask(name ?? label, typeof n === "string" ? n : ops(n));
      }}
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
          lines
          value={sent?.id === bar.id ? sent.text : (bar.text ?? bar.label)}
          disabled={locked}
          {...flag("Words")}
          onCommit={(text) => {
            if (ask("Words", show(bar, { text }, undefined, disabled)))
              setSent({ id: bar.id, text });
          }}
        />
      )}
      <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
        {kind === "clip" && bar.from !== undefined && bar.to !== undefined && (
          <>
            {seconds("Starts at", bar.from, (n) => trimTo(bar, "start", n, disabled))}
            {seconds("Ends at", bar.to, (n) => trimTo(bar, "end", n, disabled))}
          </>
        )}
        {(kind === "text" || kind === "overlay") && (
          <>
            {seconds("Shows from", bar.start, (start) => show(bar, { start }, length, disabled))}
            {seconds(
              "to",
              bar.start + bar.length,
              (end) => show(bar, { end }, length, disabled),
              "Shows to",
            )}
          </>
        )}
        {kind === "sound" && seconds("Starts at", bar.start, (n) => startSound(bar, n, disabled))}
        <p className="basis-full text-xs text-muted-foreground">
          {kind === "clip" ? "In seconds of the footage." : "In seconds of the video."}
        </p>
      </div>
      {kind === "text" && (
        <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
          <Field
            number
            label="Size"
            range={SIZE}
            value={String(bar.size ?? 1)}
            disabled={locked}
            {...flag("Size")}
            onCommit={(typed) => ask("Size", sizeTo(bar, typed, disabled))}
          />
          <FontList
            font={bar.font}
            fonts={props.fonts}
            project={props.project}
            disabled={locked}
            className={TOUCH}
            onFont={(font) =>
              ask("Font", disabled || font !== bar.font ? [{ op: "set", id: bar.id, font }] : [])
            }
          />
          <p className="basis-full text-xs text-muted-foreground">
            A size of 1 is the captions' size, from 0.25 to 4.
          </p>
        </div>
      )}
      {why && (
        <p id={alert} role="alert" className="flex items-start gap-2 text-sm">
          <CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
          {why.text}
        </p>
      )}
      {kind === "text" && bar.y !== undefined && (
        <p className="text-xs text-muted-foreground">
          To move it, drag it anywhere in the picture while it shows.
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
            {act("Split here", <Scissors />, cut, {
              describedBy: cut.length ? undefined : hint,
              waits: true,
            })}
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

/**
 * A field that makes its change when it's left or Enter is pressed. In one of
 * several lines, Shift with Enter starts a new one.
 */
function Field(props: {
  label: string;
  /** What a screen reader calls it, when the label alone says too little. */
  name?: string;
  value: string;
  /** Text that can have line breaks. */
  lines?: boolean;
  /** A number, such as seconds, a tenth at a time by its arrows. */
  number?: boolean;
  /** The least and most the arrows go to; from 0 up without it. */
  range?: readonly [number, number];
  disabled: boolean;
  /** A refusal is about this field; `describedBy` is the sentence's id. */
  invalid?: boolean;
  describedBy?: string;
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
  const common = {
    id,
    "aria-label": props.name,
    "aria-invalid": props.invalid,
    "aria-describedby": props.describedBy,
    "data-hand": props.name ?? props.label,
    className: cn(
      props.number && "w-24 tabular-nums",
      props.lines ? "max-lg:min-h-10 pointer-coarse:min-h-10" : TOUCH,
    ),
    disabled: props.disabled,
    value: typed ?? props.value,
    onChange: (e: { target: { value: string } }) => setTyped(e.target.value),
    onBlur: commit,
  };
  return (
    <div className={cn("grid gap-1", !props.number && "min-w-0")}>
      <Label htmlFor={id} className="text-xs font-normal text-muted-foreground">
        {props.label}
      </Label>
      {props.lines ? (
        <Textarea
          {...common}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.shiftKey || composing(e.nativeEvent)) return;
            e.preventDefault();
            commit();
          }}
        />
      ) : (
        <Input
          {...common}
          // Text, not a number field: that drops a decimal comma as it's typed (#423).
          inputMode={props.number ? "decimal" : undefined}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !composing(e.nativeEvent)) commit();
            // The arrows step a tenth, as a number field's do.
            const by = props.number && { ArrowUp: 0.1, ArrowDown: -0.1 }[e.key];
            if (!by) return;
            const next = stepped(typed ?? props.value, by, props.range ?? [0, Infinity]);
            if (next === undefined) return;
            e.preventDefault();
            setTyped(next);
          }}
        />
      )}
    </div>
  );
}
