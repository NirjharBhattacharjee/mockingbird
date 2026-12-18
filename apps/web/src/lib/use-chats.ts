import type { Project } from "@mockingbird/wire";
import { useEffect, useRef, useState } from "react";
import { useWorkspace } from "./context";
import { dropDraft } from "./drafts";
import type { SetLayout } from "./layout";
import { forget, type Surface, type Surfaces, shown, surface, visible } from "./surfaces";

/**
 * Makes `project` a new side chat (#664) and hands `then` its tab once the
 * server lists it, so a tab never shows a chat the page doesn't know yet.
 */
export function useNewChat(project: Project, then: (s: Surface) => void) {
  const w = useWorkspace();
  // Every chat made and not yet listed: two made in quick succession each get their tab.
  const [made, setMade] = useState<string[]>([]);
  const listed = made.filter((id) => project.threads.some((t) => t.id === id));
  const key = listed.join(" ");
  useEffect(() => {
    if (!key) return;
    const ids = key.split(" ");
    setMade((m) => m.filter((id) => !ids.includes(id)));
    for (const id of ids) then(surface("chat", project.id, id));
  }, [key, then, project.id]);
  return async () => {
    const r = await w.run(() => w.t.newThread(project.id, { side: true }));
    if (r) setMade((m) => [...m, r.thread]);
  };
}

/**
 * Closes the tab of a side chat that's deleted, here or in another window, or
 * saved before #664, and drops what was being written in it.
 */
export function useForget(project: Project, set: SetLayout) {
  const chats = project.threads.filter((t) => t.side).map((t) => t.id);
  const key = chats.join(" ");
  // The chats this project had last time: one gone since is deleted, not in another project.
  const had = useRef({ project: project.id, chats: [] as string[] });
  useEffect(() => {
    const now = key ? key.split(" ") : [];
    if (had.current.project === project.id) {
      for (const id of had.current.chats) if (!now.includes(id)) dropDraft(id);
    }
    had.current = { project: project.id, chats: now };
    set((l) => forget(l, project.id, now));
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

/**
 * The same below 1024 px, where there's no dock and the side panel shows one tab while `tabs` is on:
 * a side chat waits and isn't the tab on screen, so the Tabs switch says so (#677).
 */
export const narrowAsks = (l: Surfaces, project: Project | undefined, tabs: boolean) =>
  !!project?.threads.some(
    (t) => t.side && t.waiting && !(tabs && shown(l, project.id)?.id === t.id),
  );
