import { GRADE_ABOUT, GRADE_RANGES, type Grade } from "@mockingbird/wire";
import { ChevronDown, ChevronLeft } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { round, WHEELS, ZONE_WHEELS } from "@/lib/grade";
import { Button } from "../ui/button";
import { NumberTables } from "./numbers";
import { Section } from "./section";
import { Slider } from "./slider";
import { Honeycomb, NAMES } from "./wheel";

/** The zones' keys and the balance, which the Hex page's reset puts back. */
export const ZONES = [...ZONE_WHEELS.flatMap((w) => [w.a, w.b]), "zoneBalance"] as const;

/** Whether the numbers were left showing, so they still are on the next clip or page. */
let numbers = false;

/**
 * The Hex page: the honeycomb, whose first four hexagons colour the picture and whose other
 * three add a colour to the shadows, midtones and highlights (Oklab a and b, so it's the same
 * colour at any brightness); beside it how bright each of the four is and where the zones cross;
 * and in the same space, every number of the page and the CDL.
 */
export function WheelsPage(props: {
  g: Grade;
  onLive: (p: Partial<Grade>) => void;
  onCommit: () => void;
  disabled?: boolean;
}) {
  const { g } = props;
  const [typing, setTyping] = useState(numbers);
  const swap = useRef<HTMLButtonElement>(null);
  // The button that swaps them is another one afterwards: the keyboard goes on to it.
  const pressed = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the button is new when what shows is.
  useEffect(() => {
    // Not scrolled to: it's under the tables, which in one column are longer than the panel.
    if (pressed.current) swap.current?.focus({ preventScroll: true });
    pressed.current = false;
  }, [typing]);
  const turn = () => {
    pressed.current = true;
    numbers = !typing;
    setTyping(numbers);
  };

  if (typing)
    return (
      // As tall as the hexagons where the tables are one row (`NumberTables`), with the button in the
      // room under them. In two rows they need all of theirs, and it goes after the last.
      // In the dock it's in the CDL's panel, which ends last and leaves it the room.
      <div className="flex min-w-0 flex-1 flex-col gap-3 in-[.dock]:relative in-[.dock]:gap-0 @4xl/colour:@min-[660px]:h-[218px] @4xl/colour:@min-[660px]:gap-0 @4xl/colour:@min-[660px]:in-[.dock]:h-auto">
        <div className="min-h-0 flex-1 in-[.dock]:flex">
          <NumberTables {...props} />
        </div>
        <Button
          ref={swap}
          variant="ghost"
          size="sm"
          className="self-end text-muted-foreground in-[.dock]:absolute in-[.dock]:right-0 in-[.dock]:bottom-1.5 in-[.dock]:rounded-(--corner) in-[.dock]:ring-inset in-[.dock]:ring-offset-0 @6xl/colour:in-[.dock]:right-1"
          onClick={turn}
        >
          <ChevronLeft /> Back to hexagons
        </Button>
      </div>
    );
  return (
    // In the dock the hexagons' panel is wider than they are by the well's room for their glow and
    // its own padding, the same as a `Section`'s.
    <div className="parts grid min-w-0 flex-1 content-start gap-3 in-[.dock]:content-stretch in-[.dock]:gap-px @4xl/colour:grid-cols-[352px_minmax(0,1fr)] @4xl/colour:gap-6 @4xl/colour:in-[.dock]:gap-px @4xl/colour:in-[.dock]:grid-cols-[404px_minmax(0,1fr)] @6xl/colour:in-[.dock]:grid-cols-[412px_minmax(0,1fr)]">
      <div className="raised min-w-0 in-[.dock]:px-3 in-[.dock]:pt-2.5 in-[.dock]:pb-2 @6xl/colour:in-[.dock]:px-4">
        <Honeycomb {...props} />
      </div>
      <Section name="Brightness">
        {WHEELS.map((w) => (
          <Slider
            key={w}
            label={NAMES[w]}
            name={`${NAMES[w]} master`}
            about={GRADE_ABOUT[`${w}M`]}
            range={GRADE_RANGES[`${w}M`]}
            value={g[`${w}M`]}
            disabled={props.disabled}
            onLive={(v) => props.onLive({ [`${w}M`]: round(`${w}M`, v) } as Partial<Grade>)}
            onCommit={props.onCommit}
          />
        ))}
        <Slider
          label="Balance"
          name="Zone balance"
          about={GRADE_ABOUT.zoneBalance}
          range={GRADE_RANGES.zoneBalance}
          value={g.zoneBalance}
          disabled={props.disabled}
          onLive={(v) => props.onLive({ zoneBalance: round("zoneBalance", v) })}
          onCommit={props.onCommit}
        />
        <div className="flex h-8 items-center justify-between">
          <span className="font-medium text-(length:--text-label) text-muted-foreground">
            Numbers
          </span>
          <Button
            ref={swap}
            variant="ghost"
            size="sm"
            className="-mr-3 text-muted-foreground in-[.dock]:rounded-(--corner) in-[.dock]:ring-offset-(--raised)"
            onClick={turn}
          >
            Show<span className="sr-only"> numbers</span> <ChevronDown />
          </Button>
        </div>
      </Section>
    </div>
  );
}
