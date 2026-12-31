import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * One column of a grading page: a line with its name and what can be picked there, then its
 * controls. Wide, every column of every page has the same two heights, six 32 px rows under a
 * 26 px line, so they all start and end level, and with the scope beside them. Narrow, it's as
 * tall as what's in it. In the dock it's a raised part, or a cut-in one with `well` (`dock.css`).
 */
export function Section(props: {
  name: string;
  /** Right of the name, such as a curve's channels. */
  actions?: ReactNode;
  children: ReactNode;
  /** Cut in, for the scope: what it shows is a picture, not a tool. */
  well?: boolean;
  className?: string;
}) {
  return (
    <section
      aria-label={props.name}
      className={cn(
        props.well ? "well" : "raised",
        "grid min-w-0 content-start gap-1.5 @4xl/colour:grid-rows-[26px_192px] @4xl/colour:gap-0",
        "in-[.dock]:px-3 in-[.dock]:pt-2.5 in-[.dock]:pb-2 @6xl/colour:in-[.dock]:px-4",
        props.className,
      )}
    >
      <div className="flex min-w-0 items-start justify-between gap-3 in-[.dock]:gap-2">
        <h4 className="truncate text-(length:--text-label) font-semibold">{props.name}</h4>
        {props.actions}
      </div>
      <div className="min-w-0">{props.children}</div>
    </section>
  );
}
