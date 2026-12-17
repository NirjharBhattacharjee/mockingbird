import type { UsageReport, Used } from "@mockingbird/wire";
import { useState } from "react";
import { count, dayName, dayNumber, hasCost, money, parts, sum, tokens, total } from "@/lib/usage";
import { cn } from "@/lib/utils";
import { LineChart } from "./line-chart";

/** What the agents used (#394): three figures, a shaded line for the last two weeks, and the numbers in tables. */

type Row = { key: string; name: string; used: Used; strong?: boolean; inside?: boolean };

/** One line per row: its name with what its tokens were, how many in all, and the cost when there is one. */
function UsedTable({ label, first, rows }: { label: string; first: string; rows: Row[] }) {
  // No column of "Not reported" for agents that never report a cost (#417).
  const cost = hasCost(rows.map((r) => r.used));
  return (
    <table className="w-full text-sm">
      <caption className="sr-only">{label}</caption>
      <thead>
        <tr className="text-xs text-muted-foreground">
          <th scope="col" className="pb-1 text-left font-medium">
            {first}
          </th>
          <th scope="col" className="pb-1 pl-3 text-right font-medium">
            Tokens
          </th>
          {cost && (
            <th scope="col" className="pb-1 pl-3 text-right font-medium">
              Cost
            </th>
          )}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key} className="border-t align-top">
            <th scope="row" className={cn("py-2 text-left font-normal", r.inside && "pl-4")}>
              <span className={cn("block [overflow-wrap:anywhere]", r.strong && "font-medium")}>
                {r.name}
              </span>
              <span className="block text-xs text-muted-foreground">{parts(r.used)}</span>
            </th>
            <td className="py-2 pl-3 text-right whitespace-nowrap tabular-nums">
              {count(total(r.used))}
            </td>
            {cost && (
              <td className="py-2 pl-3 text-right whitespace-nowrap tabular-nums">
                {r.used.costUsd === undefined ? (
                  <span className="sr-only">Not reported</span>
                ) : (
                  money(r.used.costUsd)
                )}
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const withCost = (u: Used) =>
  `${tokens(total(u))}${u.costUsd === undefined ? "" : `, ${money(u.costUsd)}`}`;

/** One number with what it is. */
function Figure({ name, value, note }: { name: string; value: string; note?: string }) {
  return (
    <div className="min-w-0 rounded-lg border bg-card px-3 py-2.5" data-figure={name}>
      <dt className="text-xs text-muted-foreground">{name}</dt>
      <dd className="mt-0.5 text-lg font-semibold tabular-nums [overflow-wrap:anywhere]">
        {value}
      </dd>
      {note && <dd className="text-xs text-muted-foreground">{note}</dd>}
    </div>
  );
}

/**
 * Three figures, then the last 14 days as a shaded line. The pointer and the arrow keys read a
 * day off it, and the table of every day is under "Show the numbers".
 */
function Days({ days }: { days: UsageReport["days"] }) {
  const [on, setOn] = useState<number>();
  const week = sum(days.slice(-7));
  const busiest = days.reduce(
    (a, d) => (total(d) > total(a) ? d : a),
    days[0] as Used & { day: string },
  );
  const points = days.map((d) => ({
    key: d.day,
    label: dayNumber(d.day),
    value: total(d),
    said: `${dayName(d.day)}: ${total(d) > 0 || (d.costUsd ?? 0) > 0 ? withCost(d) : "Nothing used"}`,
  }));
  const used = days.filter((d) => total(d) > 0 || (d.costUsd ?? 0) > 0).reverse();
  return (
    <>
      <dl className="grid grid-cols-3 gap-2 max-sm:grid-cols-1">
        <Figure name="Last 14 days" value={count(total(sum(days)))} note="tokens" />
        <Figure name="This week" value={count(total(week))} note="tokens, the last 7 days" />
        {total(busiest) > 0 && (
          <Figure name="Busiest day" value={count(total(busiest))} note={dayName(busiest.day)} />
        )}
      </dl>
      <div className="mt-5">
        <p className="mb-1 min-h-5 text-sm" data-readout>
          {on === undefined ? (
            <span className="text-muted-foreground">
              Point at a day, or use the left and right arrow keys.
            </span>
          ) : (
            points[on]?.said
          )}
        </p>
        <LineChart points={points} label="Tokens used each day" onMark={setOn} />
      </div>
      <details className="mt-4" data-part="Last 14 days">
        <summary className="cursor-pointer text-sm font-medium">Show the numbers</summary>
        <div className="mt-2">
          <UsedTable
            label="Tokens used each day, the latest first"
            first="Day"
            rows={used.map((d) => ({ key: d.day, name: dayName(d.day), used: d }))}
          />
        </div>
      </details>
    </>
  );
}

export const NOTHING_USED =
  "Nothing has been used yet. Once an agent works on one of your videos, what it used shows up here.";

/** The Usage section. */
export function UsageSection({ usage }: { usage: UsageReport }) {
  const any = usage.days.some((d) => total(d) > 0 || (d.costUsd ?? 0) > 0);
  return (
    <>
      <p className="text-sm text-muted-foreground">
        Agents count their work in tokens. A token is a small piece of text, about three quarters of
        a word. An agent reads tokens, writes them, and reads earlier ones again as a conversation
        goes on, which usually costs much less.
      </p>
      <p className="mt-2 mb-4 text-sm text-muted-foreground">
        These are your own agents' numbers, as they reported them on this computer. mockingbird only
        shows them. It limits nothing by them and sends them nowhere.
      </p>
      {usage.models.length === 0 ? (
        <Nothing />
      ) : any ? (
        <Days days={usage.days} />
      ) : (
        <p className="text-sm text-muted-foreground">Nothing was used in the last 14 days.</p>
      )}
    </>
  );
}

export const Nothing = () => (
  <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
    {NOTHING_USED}
  </p>
);

/** The By model section. */
export function ModelSection({ usage }: { usage: UsageReport }) {
  if (usage.models.length === 0) return <Nothing />;
  return (
    <div data-part="By model">
      <p className="mb-2 text-xs text-muted-foreground">Everything recorded so far.</p>
      <UsedTable
        label="Tokens used by each model"
        first="Model"
        rows={usage.models.map((m) => ({
          key: `${m.agent} ${m.model}`,
          name: `${m.model} (${m.agent})`,
          used: m,
        }))}
      />
    </div>
  );
}

/** The By project section. */
export function ProjectSection({ usage }: { usage: UsageReport }) {
  if (usage.models.length === 0) return <Nothing />;
  return (
    <div data-part="By project and thread">
      <p className="mb-2 text-xs text-muted-foreground">Everything recorded so far.</p>
      <UsedTable
        label="Tokens used by each project and its threads"
        first="Project"
        rows={usage.projects.flatMap((p) => [
          { key: p.id, name: p.name, used: p, strong: true },
          ...p.threads.map((t) => ({
            key: `${p.id} ${t.id}`,
            name: t.title,
            used: t,
            inside: true,
          })),
        ])}
      />
    </div>
  );
}
