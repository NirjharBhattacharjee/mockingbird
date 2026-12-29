import { GRADE_ABOUT, GRADE_RANGES, type Grade, type GradeNumber } from "@mockingbird/wire";
import { ChevronRight } from "lucide-react";
import { WHEELS, ZONE_WHEELS } from "@/lib/grade";
import { cn } from "@/lib/utils";
import { CDL_ROWS } from "./cdl";
import { DIM, NumberField, SET } from "./number";
import { Section } from "./section";
import { NAMES } from "./wheel";

type Props = {
  g: Grade;
  onLive: (p: Partial<Grade>) => void;
  onCommit: () => void;
  disabled?: boolean;
};
/** A row of a table: a setting and what its field is called for each column, or a gap. */
export type TableRow = {
  name: string;
  about?: string;
  cells: readonly (readonly [key: GradeNumber, label: string] | undefined)[];
};

const PRIMARIES: readonly TableRow[] = WHEELS.map((w) => ({
  name: NAMES[w],
  cells: [
    [`${w}R`, `${NAMES[w]} red`],
    [`${w}G`, `${NAMES[w]} green`],
    [`${w}B`, `${NAMES[w]} blue`],
  ],
}));
const ZONES: readonly TableRow[] = [
  ...ZONE_WHEELS.map((w) => ({
    name: w.name,
    about: GRADE_ABOUT[w.a],
    cells: [
      [w.a, `${w.name} green to red`],
      [w.b, `${w.name} blue to yellow`],
    ] as const,
  })),
  {
    name: "Balance",
    about: GRADE_ABOUT.zoneBalance,
    cells: [undefined, ["zoneBalance", "Balance of the zones"]],
  },
];

/** A table of numbers under its columns' letters: a row each, its digits ending where the column does. */
function Table(props: Props & { name: string; columns: string; rows: readonly TableRow[] }) {
  const columns = [...props.columns];
  return (
    <Section name={props.name}>
      <div
        // What a field refuses is said over the table, which has the room: a column doesn't.
        className="relative grid items-center gap-x-1.5 [&_span:has(>input)]:static"
        style={{
          gridTemplateColumns: `minmax(4rem, 1fr) repeat(${columns.length}, minmax(0, 3.75rem))`,
        }}
      >
        <span aria-hidden />
        {columns.map((c) => (
          <span
            key={c}
            className={cn("text-right text-(length:--text-label) leading-6", DIM)}
            aria-hidden
          >
            {c}
          </span>
        ))}
        {props.rows.map((row) => (
          <div key={row.name} className="contents">
            <span
              className="truncate text-(length:--text-secondary) leading-8 text-muted-foreground"
              title={row.about}
            >
              {row.name}
            </span>
            {row.cells.map((cell, n) => {
              // biome-ignore lint/suspicious/noArrayIndexKey: a gap is its column.
              if (!cell) return <span key={n} aria-hidden />;
              const [k, label] = cell;
              const r = GRADE_RANGES[k];
              return (
                <NumberField
                  key={k}
                  label={label}
                  value={props.g[k]}
                  min={r.min}
                  max={r.max}
                  step={(r.max - r.min) / 200}
                  disabled={props.disabled}
                  className={cn("w-[calc(100%+5px)] min-w-0", props.g[k] === r.default ? DIM : SET)}
                  onCommit={(v) => {
                    props.onLive({ [k]: v });
                    props.onCommit();
                  }}
                />
              );
            })}
          </div>
        ))}
      </div>
    </Section>
  );
}

/**
 * Every number of the wheels and the CDL, to type in place of dragging: each wheel's red, green
 * and blue, each zone's a and b and how the zones cross, and the CDL.
 */
export function NumberTables(props: Props) {
  return (
    <div className="grid min-w-0 flex-1 grid-cols-1 gap-x-6 gap-y-4 @4xl/colour:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1.3fr)]">
      <Table {...props} name="Primaries" columns="RGB" rows={PRIMARIES} />
      <Table {...props} name="Zones" columns="ab" rows={ZONES} />
      <Table {...props} name="CDL" columns="RGB" rows={CDL_ROWS} />
    </div>
  );
}

/** Whether Numbers was left open, so it stays so on the next clip or page. */
let wasOpen = false;

/** The tables folded under the wheels, until that page shows them in the wheels' place. */
export function Numbers(props: Props) {
  return (
    <details
      open={wasOpen}
      onToggle={(e) => {
        wasOpen = e.currentTarget.open;
      }}
      className="group"
    >
      <summary className="flex h-8 w-fit cursor-pointer list-none items-center gap-1 rounded-md px-2 text-(length:--text-secondary) font-medium text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <ChevronRight
          className="size-4 transition-transform duration-(--dur-1) group-open:rotate-90"
          aria-hidden
        />
        Numbers
      </summary>
      <div className="pt-2">
        <NumberTables {...props} />
      </div>
    </details>
  );
}
