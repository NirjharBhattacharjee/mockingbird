import { GRADE_RANGES, type Grade, type GradeNumber } from "@mockingbird/wire";
import { ChevronRight } from "lucide-react";
import { WHEELS, ZONE_WHEELS } from "@/lib/grade";
import { Cdl } from "./cdl";
import { WIDE_SECTIONS } from "./easy";
import { NumberField } from "./number";
import { NAMES } from "./wheel";

/** Whether Numbers was left open, so it stays so on the next clip or page. */
let wasOpen = false;

const HEAD = "text-(length:--text-label) font-medium text-muted-foreground";
const CHANNEL = { R: "red", G: "green", B: "blue" } as const;
const ZONE = { a: "green to red", b: "blue to yellow" } as const;

/** A table of numbers: a row each, a column each, each field named by its row and column. */
function Table(props: {
  label: string;
  columns: readonly string[];
  rows: { name: string; keys: GradeNumber[]; said: string[] }[];
  g: Grade;
  onLive: (p: Partial<Grade>) => void;
  onCommit: () => void;
  disabled?: boolean;
}) {
  return (
    <section
      aria-label={props.label}
      className="grid content-start items-center gap-x-2 gap-y-1"
      style={{ gridTemplateColumns: `5rem repeat(${props.columns.length}, minmax(0, 4rem))` }}
    >
      <h4 className={HEAD}>{props.label}</h4>
      {props.columns.map((c) => (
        <span key={c} className={`${HEAD} text-center`} aria-hidden>
          {c}
        </span>
      ))}
      {props.rows.map((row) => (
        <div key={row.name} className="contents">
          <span className={HEAD}>{row.name}</span>
          {row.keys.map((k, n) => {
            const r = GRADE_RANGES[k];
            return (
              <NumberField
                key={k}
                label={`${row.name} ${row.said[n]}`}
                value={props.g[k]}
                min={r.min}
                max={r.max}
                step={(r.max - r.min) / 200}
                disabled={props.disabled}
                className="w-full"
                onCommit={(v) => {
                  props.onLive({ [k]: v });
                  props.onCommit();
                }}
              />
            );
          })}
        </div>
      ))}
    </section>
  );
}

/**
 * Numbers, folded under the Wheels page: each wheel's red, green and blue, each zone's a and b,
 * and the CDL, to type in place of dragging.
 */
export function Numbers(props: {
  g: Grade;
  onLive: (p: Partial<Grade>) => void;
  onCommit: () => void;
  disabled?: boolean;
}) {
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
      <div className={`${WIDE_SECTIONS} pt-2`}>
        <Table
          {...props}
          label="Wheels"
          columns={["R", "G", "B"]}
          rows={WHEELS.map((w) => ({
            name: NAMES[w],
            keys: (["R", "G", "B"] as const).map((c) => `${w}${c}` as const),
            said: Object.values(CHANNEL),
          }))}
        />
        <Table
          {...props}
          label="Zones"
          columns={["a", "b"]}
          rows={ZONE_WHEELS.map((w) => ({
            name: w.name,
            keys: [w.a, w.b],
            said: Object.values(ZONE),
          }))}
        />
        <Cdl {...props} />
      </div>
    </details>
  );
}
