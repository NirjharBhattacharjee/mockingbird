import type { Grade } from "@mockingbird/wire";
import { ArrowRight, X } from "lucide-react";
import { useRef, useState } from "react";
import {
  type Amounts,
  drag,
  type Moves as Listed,
  movesOf,
  said,
  swatches,
  trackOf,
  withList,
} from "@/lib/moves";
import { cn } from "@/lib/utils";
import { along, PLAIN } from "./choice";
import { DIM } from "./number";
import { Section } from "./section";
import { Slider } from "./slider";

/** What the page calls all of this. */
const WORDS = {
  section: "Shifted colours",
  remove: "Remove",
  removes: "Remove this shift: the colour goes back to what it was",
};
/** Each slider: its label, its name read aloud, what it does, and how far it goes either way. */
const SLIDERS: readonly {
  k: keyof Amounts;
  label: string;
  name: string;
  about: string;
  to: number;
}[] = [
  {
    k: "hue",
    label: "Hue",
    name: "Shifted colour's hue",
    about: "how far round the colour circle it turns, in degrees",
    to: 90,
  },
  {
    k: "saturation",
    label: "Saturation",
    name: "Shifted colour's saturation",
    about: "how much more or less saturated it is, in per cent",
    to: 100,
  },
  {
    k: "brightness",
    label: "Brightness",
    name: "Shifted colour's brightness",
    about: "how much brighter or darker it gets, in per cent",
    to: 60,
  },
];

/**
 * A slider's range, further only to show a value past it, or to get back to the one it began at.
 * Neither of the others goes under -100.
 */
function travel(k: keyof Amounts, to: number, v: number, first: number) {
  const most = Math.max(to, Math.abs(v), Math.abs(first));
  return { min: k === "hue" ? -most : -Math.min(100, most), max: most, default: 0 };
}

/**
 * The grade's `warp`: each colour it moves, as it was and as it's made, and under them how far the
 * picked one goes. It's a band under the page's columns, its sliders in line with them, or in the
 * dock after the colours while they fit on one line. What's near a colour goes with it and greys stay. One put back to no change is out of the grade, and
 * stays here, for this clip, to be moved again.
 */
export function Moves(props: {
  g: Grade;
  onLive: (p: Partial<Grade>) => void;
  onCommit: () => void;
  disabled?: boolean;
}) {
  const held = useRef<Listed>(undefined);
  held.current = movesOf(props.g.warp, held.current);
  const moves = held.current.list;
  const [picked, pick] = useState(0);
  const [, draw] = useState(0);
  const at = Math.min(picked, moves.length - 1);
  const move = moves[at];
  if (!move) return null;

  // Read from the ref: a drag can move twice before it's drawn.
  const put = (next: (list: Listed["list"]) => Listed["list"]) => {
    // A drag the agent's turn cuts short is let go of by the grade, so by this too.
    if (props.disabled || !held.current) return;
    held.current = withList(held.current, next(held.current.list));
    props.onLive({ warp: held.current.text });
    // Taking away one with no change leaves the grade as it was, which alone draws nothing.
    draw((n) => n + 1);
  };
  const live = (k: keyof Amounts, v: number) =>
    put((list) => list.map((m, i) => (i === at ? drag(m, k, v) : m)));
  const remove = () => {
    put((list) => list.filter((_, i) => i !== at));
    props.onCommit();
  };

  return (
    <Section
      name={WORDS.section}
      className="@4xl/colour:col-span-3 @4xl/colour:grid-rows-[26px_auto]"
    >
      <div className="in-[.dock]:flex in-[.dock]:flex-wrap in-[.dock]:items-center in-[.dock]:gap-x-5">
        <div className="flex flex-wrap items-center gap-x-3">
          <div
            role="toolbar"
            aria-label={WORDS.section}
            onKeyDown={along}
            className="flex min-h-8 flex-wrap items-center gap-x-1.5"
          >
            {moves.map((m, i) => {
              const [from, to] = swatches(m.text);
              const on = i === at;
              return (
                <button
                  // biome-ignore lint/suspicious/noArrayIndexKey: a move is its place in the list; its colours change as it's dragged.
                  key={i}
                  type="button"
                  aria-pressed={on}
                  aria-label={said(m)}
                  title={said(m)}
                  tabIndex={on ? 0 : -1}
                  onClick={() => pick(i)}
                  className={cn(
                    "my-0.5 flex h-7 items-center gap-0.5 rounded-md px-1 outline-none ring-inset hover:ring-1 hover:ring-input focus-visible:ring-2 focus-visible:ring-ring in-[.dock]:rounded-(--corner) pointer-coarse:h-9",
                    on && "ring-2 ring-primary hover:ring-2 hover:ring-primary",
                    props.disabled && "opacity-50",
                  )}
                >
                  <Swatch colour={from} />
                  <ArrowRight className={cn("size-3", DIM)} aria-hidden />
                  <Swatch colour={to} />
                </button>
              );
            })}
          </div>
          <button
            type="button"
            disabled={props.disabled}
            title={WORDS.removes}
            onClick={remove}
            className={cn(
              "flex h-7 items-center gap-1 rounded-sm px-1.5 text-(length:--text-secondary) outline-none transition-colors duration-(--dur-1) hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 max-lg:h-9 pointer-coarse:h-9",
              DIM,
              PLAIN,
              "in-[.dock]:px-3",
            )}
          >
            <X className="size-3.5" aria-hidden />
            {WORDS.remove}
          </button>
        </div>
        {/* On the swatches' line in the dock while each track keeps its length there: a name takes no more than its own room. */}
        {/* New for each move: a drag still held when another is picked ends with the one it began on. */}
        <div
          key={`${moves.length}|${at}`}
          className="grid min-w-0 grid-cols-1 gap-x-6 in-[.dock]:flex-[1_1_34rem] in-[.dock]:gap-x-5 @4xl/colour:grid-cols-3 @4xl/colour:in-[.dock]:grid-cols-[auto_auto_auto] @4xl/colour:in-[.dock]:[&>div]:grid-cols-[auto_minmax(0,1fr)_auto]"
        >
          {SLIDERS.map(({ k, label, name, about, to }) => {
            const range = travel(k, to, move.got[k], move.first[k]);
            return (
              <Slider
                key={k}
                label={label}
                name={name}
                about={about}
                range={range}
                value={move.got[k]}
                track={trackOf(move, k, range.min, range.max)}
                disabled={props.disabled}
                onLive={(v) => live(k, v)}
                onCommit={props.onCommit}
              />
            );
          })}
        </div>
      </div>
    </Section>
  );
}

function Swatch(props: { colour: string }) {
  return (
    <span
      data-swatch
      className="size-5 rounded-[4px] ring-1 ring-foreground/15 ring-inset"
      style={{ background: props.colour }}
    />
  );
}
