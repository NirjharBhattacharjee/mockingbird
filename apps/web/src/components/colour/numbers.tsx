import { GRADE_ABOUT, GRADE_RANGES, type Grade, type GradeNumber } from "@mockingbird/wire";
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
function Table(
  props: Props & {
    name: string;
    columns: string;
    rows: readonly TableRow[];
    className?: string;
  },
) {
  const columns = [...props.columns];
  return (
    <Section name={props.name} className={props.className}>
      <div
        // What a field refuses is said over the table, which has the room: a column doesn't.
        className="relative grid items-center gap-x-1 [--name:4rem] in-[.dock]:gap-x-0.5 in-[.dock]:[--name:min-content] @min-[800px]:in-[.dock]:gap-x-1.5 [&_span:has(>input)]:static"
        style={{
          gridTemplateColumns: `minmax(var(--name), 1fr) repeat(${columns.length}, minmax(0, 3.75rem))`,
        }}
      >
        <span aria-hidden />
        {columns.map((c) => (
          <span
            key={c}
            className={cn(
              "text-right text-(length:--text-label) leading-6 in-[.dock]:pr-0.75 @min-[800px]:in-[.dock]:pr-2",
              DIM,
            )}
            aria-hidden
          >
            {c}
          </span>
        ))}
        {props.rows.map((row) => (
          <div key={row.name} className="contents">
            <span
              className="truncate text-(length:--text-secondary) leading-8 text-muted-foreground in-[.dock]:pr-0.75"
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
                  className={cn(
                    "w-[calc(100%+5px)] min-w-0 text-(length:--text-label)",
                    // In the dock each has a box of its own, as wide as its column.
                    "in-[.dock]:mr-0 in-[.dock]:w-full in-[.dock]:rounded-(--corner) in-[.dock]:bg-(--well) in-[.dock]:pr-0.75 in-[.dock]:pl-px in-[.dock]:focus:bg-(--well) @min-[800px]:in-[.dock]:pr-2",
                    // One that's set is lighter than elsewhere: bold in a wide font, -0.4995 lost its minus.
                    props.g[k] === r.default ? DIM : [SET, "in-[.dock]:font-medium"],
                  )}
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
    // Side by side once the longest number, such as -0.4995, shows whole in every column: cut
    // short, it would lose its minus. In the dock that takes more: each table has its own padding,
    // and a set number is a little bolder.
    <div
      className={cn(
        "parts grid min-w-0 flex-1 grid-cols-1 gap-x-4 gap-y-4 @min-[460px]:grid-cols-2 @min-[660px]:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1.3fr)] @min-[800px]:gap-x-10",
        "in-[.dock]:gap-px @min-[800px]:in-[.dock]:gap-px @min-[460px]:in-[.dock]:grid-cols-1 @min-[490px]:in-[.dock]:grid-cols-2 @min-[660px]:in-[.dock]:grid-cols-2 @min-[698px]:in-[.dock]:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1.28fr)]",
      )}
    >
      <Table {...props} name="Primaries" columns="RGB" rows={PRIMARIES} />
      <Table {...props} name="Zones" columns="ab" rows={ZONES} />
      <Table
        {...props}
        name="CDL"
        columns="RGB"
        rows={CDL_ROWS}
        // Room for the way back to the hexagons (`WheelsPage`), where its rows leave none.
        className="in-[.dock]:pb-10 @min-[490px]:in-[.dock]:col-span-2 @min-[698px]:in-[.dock]:col-span-1 @4xl/colour:in-[.dock]:pb-2"
      />
    </div>
  );
}
