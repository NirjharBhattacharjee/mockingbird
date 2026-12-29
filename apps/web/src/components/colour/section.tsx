import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * One column of a grading page: a line with its name and what can be picked there, then its
 * controls. Wide, every column of every page has the same two heights, six 32 px rows under a
 * 26 px line, so they all start and end level, and with the scope beside them. Narrow, it's as
 * tall as what's in it.
 */
export function Section(props: {
  name: string;
  /** Right of the name, such as a curve's channels. */
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      aria-label={props.name}
      className={cn(
        "grid min-w-0 content-start gap-1.5 @4xl/colour:grid-rows-[26px_192px] @4xl/colour:gap-0",
        props.className,
      )}
    >
      <div className="flex min-w-0 items-start justify-between gap-3">
        <h4 className="truncate text-(length:--text-label) font-semibold">{props.name}</h4>
        {props.actions}
      </div>
      <div className="min-w-0">{props.children}</div>
    </section>
  );
}
