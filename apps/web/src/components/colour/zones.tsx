import { GRADE_ABOUT, GRADE_RANGES, type Grade } from "@mockingbird/wire";
import { ChevronDown, ChevronLeft } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { round, WHEELS, ZONE_WHEELS } from "@/lib/grade";
import { Button } from "../ui/button";
import { Numbers } from "./numbers";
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
    if (pressed.current) swap.current?.focus();
    pressed.current = false;
  }, [typing]);
  const turn = () => {
    pressed.current = true;
    numbers = !typing;
    setTyping(numbers);
  };

  if (typing)
    return (
      <div className="flex min-w-0 flex-1 flex-col gap-3 @4xl/colour:h-[218px] @4xl/colour:gap-0">
        {/* Opened here until Numbers has no fold of its own, with its three tables side by side. */}
        <div
          ref={(el) => el?.querySelector("details")?.setAttribute("open", "")}
          className="min-h-0 flex-1 @4xl/colour:[&_details>div]:grid-cols-[minmax(0,1.32fr)_minmax(0,1fr)_auto] @4xl/colour:[&_details>div]:gap-x-4 [&_summary]:hidden"
        >
          <Numbers {...props} />
        </div>
        <Button
          ref={swap}
          variant="ghost"
          size="sm"
          className="self-end text-muted-foreground"
          onClick={turn}
        >
          <ChevronLeft /> Back to hexagons
        </Button>
      </div>
    );
  return (
    <div className="grid min-w-0 flex-1 content-start gap-3 @4xl/colour:grid-cols-[352px_minmax(0,1fr)] @4xl/colour:gap-6">
      <Honeycomb {...props} />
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
            className="-mr-3 text-muted-foreground"
            onClick={turn}
          >
            Show<span className="sr-only"> numbers</span> <ChevronDown />
          </Button>
        </div>
      </Section>
    </div>
  );
}
