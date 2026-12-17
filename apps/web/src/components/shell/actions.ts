import { createContext } from "react";

/**
 * Where a tab puts its own actions, such as Colour's Save grade: the dock's
 * header row, which has room. In the side panel there's none, and a tab draws
 * them in its own row.
 */
export const Actions = createContext<HTMLElement | null>(null);
