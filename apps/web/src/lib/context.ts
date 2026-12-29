import type { Desktop, State } from "@mockingbird/wire";
import { createContext, useContext } from "react";
import type { Link, Transport } from "./transport";

declare global {
  interface Window {
    mockingbirdDesktop?: Desktop;
  }
}

/** The desktop app's extras, or undefined in a plain browser. */
export const desktop = () =>
  typeof window === "undefined" ? undefined : window.mockingbirdDesktop;

export type Workspace = {
  t: Transport;
  state: State;
  /** Runs a call to the server and shows its error, if it fails, instead of throwing. */
  run: <T>(call: () => Promise<T>) => Promise<T | undefined>;
  /** Shows a line that isn't an error, such as a folder being open already. */
  say: (note: string) => void;
  /** Opens a thread, or none. */
  open: (thread: string | undefined) => void;
  /** Closes a thread, if it's the one that's open. */
  close: (thread: string) => void;
  /** Starts a thread in a project with the agent, model and effort the last one used, and opens it. False when it didn't: it couldn't be made, or the person has opened another since. */
  newThread: (project: string) => Promise<boolean>;
  /** Shows a project's files: the open project's in the Files tab, any other's over whatever is open. */
  library: (project: string) => void;
  /** Opens a project on one of its side chats, beside the thread used there last. */
  sideChat: (project: string, chat: string) => void;
  /** The thread that's open, if any. */
  current?: string;
  /** Whether mockingbird can be reached. Anything that asks it for a change waits while it can't (#414). */
  link: Link;
};

export const WorkspaceContext = createContext<Workspace | undefined>(undefined);

export function useWorkspace(): Workspace {
  const w = useContext(WorkspaceContext);
  if (!w) throw new Error("useWorkspace outside the app");
  return w;
}
