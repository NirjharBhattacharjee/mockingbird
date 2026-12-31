import type { Bar, HandOp, Timeline } from "@mockingbird/wire";
import { ArrowLeft, ArrowRight, CircleAlert, Scissors, Trash2 } from "lucide-react";
import {
  type Dispatch,
  type ReactNode,
  type SetStateAction,
  useEffect,
  useId,
  useState,
} from "react";
import { move, remove, SIZE, secondsOf, show, sizeTo, split, startSound, trimTo } from "@/lib/hand";
import { whenAnswered } from "@/lib/use-change";
import { cn } from "@/lib/utils";
import { Button } from "../ui/button";
import { Field, TOUCH } from "./field";
import { FontList } from "./text-style";

const NO_CUT = "To split this clip, move the player to a moment inside it.";

/** Words a save refused, by video and text id. */
type Lost = Record<string, string | undefined>;

/** The rows something can be selected on. */
export type Kind = "clip" | "text" | "overlay" | "sound";

const NAMES: Record<Kind, string> = {
  clip: "Clip",
  text: "Text",
  overlay: "Overlay",
  sound: "Sound",
};

/** What a bar's seconds are counted in. */
const SECONDS: Record<Kind, string> = {
  clip: "In seconds of the footage.",
  text: "In seconds of the video.",
  overlay: "In seconds of the video.",
  sound: "In seconds of the video.",
};
const SIZES = "A size of 1 is the captions' size, from 0.25 to 4.";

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
  /** With a Split button for a clip: the dock's is in the bar over its tracks. */
  splits: boolean;
  /** Kept above, so a no that comes while something else is picked is still said. */
  lost: [Lost, Dispatch<SetStateAction<Lost>>];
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
  // Words the server refused, such as because the agent had just started: the field goes back to
  // what's saved, and they're said here until the next words are sent, to be copied (#1104).
  const [lost, setLost] = props.lost;
  const key = `${tl.name}/${bar.id}`;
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
    // `why`: what a press needs first, for the tooltip, which a shut button hasn't got.
    more?: { describedBy?: string; waits?: boolean; why?: string },
  ) => (
    <span className="contents in-[.dock]:inline-flex" title={more?.why}>
      <Button
        variant="outline"
        size="sm"
        className={cn(
          TOUCH,
          "in-[.dock]:h-7 in-[.dock]:border-0 in-[.dock]:bg-transparent in-[.dock]:px-2 in-[.dock]:text-(length:--text-secondary) in-[.dock]:hover:bg-foreground/8",
        )}
        title={name}
        data-hand={name}
        disabled={locked || (disabled && (!fieldOut || more?.waits)) || ops.length === 0}
        aria-describedby={more?.describedBy}
        onClick={() => {
          setFieldOut(false);
          onOps(ops);
        }}
      >
        {icon} <span className="@max-4xl/dock:sr-only">{name}</span>
      </Button>
    </span>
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
      hint={SECONDS[kind]}
      unit="s"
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
      // In the dock, one line along the bottom: what's grouped in the side panel all wraps as one there.
      className="grid gap-3 rounded-lg border bg-card p-3 text-card-foreground in-[.dock]:flex in-[.dock]:min-h-7 in-[.dock]:flex-wrap in-[.dock]:items-center in-[.dock]:gap-x-5 in-[.dock]:gap-y-2 in-[.dock]:rounded-none in-[.dock]:border-0 in-[.dock]:bg-transparent in-[.dock]:p-0"
    >
      <h3
        className={cn(
          "flex min-w-0 items-baseline gap-2 text-sm font-medium in-[.dock]:max-w-48 in-[.dock]:font-semibold",
          // Its words are in the field beside it there.
          kind === "text" && "in-[.dock]:sr-only",
        )}
      >
        <span className="shrink-0 rounded-full bg-secondary px-2 py-0.5 text-xs text-secondary-foreground in-[.dock]:hidden">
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
            const words = { id: bar.id, text };
            const unsaid = (to?: string) => setLost((all) => ({ ...all, [key]: to }));
            whenAnswered(
              (ok) => {
                // Saved, so what an earlier send of this text lost is past.
                if (ok) return unsaid();
                // A later send may be waiting: the field keeps showing that one.
                setSent((now) => (now === words ? undefined : now));
                unsaid(text);
              },
              () => {
                if (!ask("Words", show(bar, { text }, undefined, disabled))) return;
                setSent(words);
                unsaid();
              },
            );
          }}
        />
      )}
      {kind === "text" && lost[key] !== undefined && (
        <p role="alert" className="flex items-start gap-2 text-sm">
          <CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
          <span className="min-w-0 wrap-anywhere whitespace-pre-wrap">
            Not saved: “{lost[key]}”
          </span>
        </p>
      )}
      <div className="flex flex-wrap items-end gap-x-3 gap-y-2 in-[.dock]:contents">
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
        <p className="basis-full text-xs text-muted-foreground in-[.dock]:sr-only">
          {SECONDS[kind]}
        </p>
      </div>
      {kind === "text" && (
        <div className="flex flex-wrap items-end gap-x-3 gap-y-2 in-[.dock]:contents">
          <Field
            number
            label="Size"
            hint={SIZES}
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
          <p className="basis-full text-xs text-muted-foreground in-[.dock]:sr-only">{SIZES}</p>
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
      <div className="flex flex-wrap items-center gap-2 in-[.dock]:ml-auto in-[.dock]:gap-1">
        {kind === "clip" && (
          <>
            {props.splits &&
              act("Split here", <Scissors />, cut, {
                describedBy: cut.length ? undefined : hint,
                waits: true,
                why: cut.length ? undefined : NO_CUT,
              })}
            {act("Move earlier", <ArrowLeft />, move(tl.clips, bar.id, -1))}
            {act("Move later", <ArrowRight />, move(tl.clips, bar.id, 1))}
          </>
        )}
        {act("Delete", <Trash2 />, remove(bar.id))}
      </div>
      {props.splits && kind === "clip" && cut.length === 0 && (
        <p id={hint} className="text-xs text-muted-foreground">
          {NO_CUT}
        </p>
      )}
    </section>
  );
}
