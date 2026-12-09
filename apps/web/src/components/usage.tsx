import type { UsageReport, Used } from "@mockingbird/wire";
import { useState } from "react";
import { count, dayName, dayNumber, hasCost, money, parts, tokens, total } from "@/lib/usage";
import { cn } from "@/lib/utils";

/** What the agents used (#394): a bar a day for the last two weeks, and the numbers in tables. */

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

/**
 * A bar for each of the last 14 days, as tall as the tokens used that day.
 * The line above it says what the pointer is on, or the two weeks in all.
 *
 * ponytail: that line follows the pointer or a tap only. The table under the
 * chart has every day's numbers, for the keyboard and for a screen reader.
 */
function DaysChart({ days }: { days: UsageReport["days"] }) {
  const [at, setAt] = useState<number>();
  const most = Math.max(...days.map(total));
  const on = at === undefined ? undefined : days[at];
  const whole: Used = {
    inputTokens: days.reduce((n, d) => n + d.inputTokens, 0),
    outputTokens: days.reduce((n, d) => n + d.outputTokens, 0),
    cachedTokens: days.reduce((n, d) => n + d.cachedTokens, 0),
    ...(days.some((d) => d.costUsd !== undefined) && {
      costUsd: days.reduce((n, d) => n + (d.costUsd ?? 0), 0),
    }),
  };
  return (
    <div aria-hidden data-chart>
      <p className="text-sm">
        {on ? (
          <>
            <span className="font-medium">{dayName(on.day)}</span>{" "}
            <span className="text-muted-foreground">
              {total(on) > 0 || (on.costUsd ?? 0) > 0 ? withCost(on) : "Nothing used"}
            </span>
          </>
        ) : (
          <>
            <span className="font-medium">{withCost(whole)}</span>{" "}
            <span className="text-muted-foreground">in the last 14 days</span>
          </>
        )}
      </p>
      <p className="mt-3 border-b border-dashed pb-0.5 text-right text-[11px] text-muted-foreground">
        {count(most)} on the fullest day
      </p>
      {/* The pointer only changes the line above, and the table below has every number. */}
      <div className="flex h-32 items-end border-b" onPointerLeave={() => setAt(undefined)}>
        {days.map((d, i) => (
          // The whole column takes the pointer, so a day with a sliver of a bar can be picked too.
          <div
            key={d.day}
            data-day={d.day}
            className={cn(
              "flex h-full min-w-0 flex-1 items-end justify-center px-px",
              at === i && "bg-muted",
            )}
            onPointerEnter={() => setAt(i)}
            onPointerDown={() => setAt(i)}
          >
            {total(d) > 0 && (
              <div
                className="w-full max-w-6 rounded-t-[4px] bg-chart-1"
                // A day with anything at all shows, however small beside the fullest.
                style={{ height: `max(2px, ${(total(d) / most) * 100}%)` }}
              />
            )}
          </div>
        ))}
      </div>
      <div className="flex pt-1 text-[11px] text-muted-foreground tabular-nums">
        {days.map((d) => (
          <span key={d.day} className="min-w-0 flex-1 text-center">
            {dayNumber(d.day)}
          </span>
        ))}
      </div>
    </div>
  );
}

function Part({
  title,
  note,
  children,
}: {
  title: string;
  note?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="mt-6" data-part={title}>
      <h4 className="text-sm font-semibold">{title}</h4>
      {note && <p className="mb-2 text-xs text-muted-foreground">{note}</p>}
      <div className="mt-2">{children}</div>
    </section>
  );
}

export function Usage({ usage }: { usage: UsageReport }) {
  if (usage.models.length === 0) {
    return (
      <p className="mt-3 rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
        Nothing has been used yet. Once an agent works on one of your videos, what it used shows up
        here.
      </p>
    );
  }
  // A day can have a cost and no tokens: an agent can put its cost up after the tokens were counted.
  const used = usage.days.filter((d) => total(d) > 0 || (d.costUsd ?? 0) > 0).reverse();
  const first = usage.days[0];
  const last = usage.days.at(-1);
  return (
    <>
      <Part
        title="Last 14 days"
        note={first && last ? `${dayName(first.day)} to ${dayName(last.day)}` : undefined}
      >
        {used.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing was used in the last 14 days.</p>
        ) : (
          <>
            <DaysChart days={usage.days} />
            <div className="mt-4">
              <UsedTable
                label="Tokens used each day, the latest first"
                first="Day"
                rows={used.map((d) => ({ key: d.day, name: dayName(d.day), used: d }))}
              />
            </div>
          </>
        )}
      </Part>
      <Part title="By model" note="Everything recorded so far.">
        <UsedTable
          label="Tokens used by each model"
          first="Model"
          rows={usage.models.map((m) => ({
            key: `${m.agent} ${m.model}`,
            name: `${m.model} (${m.agent})`,
            used: m,
          }))}
        />
      </Part>
      <Part title="By project and thread" note="Everything recorded so far.">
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
      </Part>
    </>
  );
}
