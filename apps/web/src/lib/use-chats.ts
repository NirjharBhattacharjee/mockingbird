import type { Project } from "@mockingbird/wire";
import { useEffect, useState } from "react";
import { useWorkspace } from "./context";
import type { SetLayout } from "./layout";
import { forget, type Surface, type Surfaces, surface, visible } from "./surfaces";

/**
 * Makes `project` a new side chat (#664) and hands `then` its tab once the
 * server lists it, so a tab never shows a chat the page doesn't know yet.
 */
export function useNewChat(project: Project, then: (s: Surface) => void) {
  const w = useWorkspace();
  const [made, setMade] = useState<string>();
  const listed = !!made && project.threads.some((t) => t.id === made);
  useEffect(() => {
    if (!made || !listed) return;
    setMade(undefined);
    then(surface("chat", project.id, made));
  }, [made, listed, then, project.id]);
  return async () => {
    const r = await w.run(() => w.t.newThread(project.id, { side: true }));
    if (r) setMade(r.thread);
  };
}

/** Closes the tab of a side chat that's deleted, here or in another window, or saved before #664. */
export function useForget(project: Project, set: SetLayout) {
  const chats = project.threads.filter((t) => t.side).map((t) => t.id);
  const key = chats.join(" ");
  useEffect(() => {
    set((l) => forget(l, project.id, key ? key.split(" ") : []));
  }, [set, project.id, key]);
}

/** A side chat in `project` waits on an answer and its tab isn't open, so the side panel's icon says so. */
export const chatAsks = (l: Surfaces, project?: Project) =>
  !!project?.threads.some(
    (t) =>
      t.side &&
      t.waiting &&
      !(l.panel && visible(l, project.id).some((x) => x.id === t.id)) &&
      !(l.dock && l.docked.id === t.id),
  );
