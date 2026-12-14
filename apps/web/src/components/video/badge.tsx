import type { ReactNode } from "react";

/**
 * A version's chip: "Latest", "In the video". The accent is mixed toward the
 * text colour so the words keep 4.5:1 on the accent's tint in every theme.
 */
export const Badge = (props: { children: ReactNode }) => (
  <span className="shrink-0 rounded-full bg-primary/15 px-2 py-0.5 text-xs font-medium text-[color-mix(in_oklab,var(--primary)_30%,var(--foreground))]">
    {props.children}
  </span>
);
