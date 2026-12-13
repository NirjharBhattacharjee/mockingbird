import type { ReactNode } from "react";

/** A version's chip: "Latest", "In the video". */
export const Badge = (props: { children: ReactNode }) => (
  <span className="shrink-0 rounded-full bg-primary/15 px-2 py-0.5 text-xs font-medium text-primary">
    {props.children}
  </span>
);
