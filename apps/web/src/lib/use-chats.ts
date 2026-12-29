import type { Project, Thread } from "@mockingbird/wire";
import { useEffect, useRef, useState } from "react";
import { useWorkspace } from "./context";
import { dropDraft } from "./drafts";
import type { Surfaces } from "./surfaces";

/** `project`'s side chats, the latest first. */
export const chatsOf = (project: Project): Thread[] =>
  project.threads
    .filter((t) => t.side)
    .sort((a, b) => b.updatedAt - a.updatedAt || (a.id < b.id ? -1 : 1));

/** The side chat the Side chat tab shows in `project`: the one kept for it, or the latest. */
export function chatOf(s: Pick<Surfaces, "chats">, project: Project): Thread | undefined {
  const chats = chatsOf(project);
  return chats.find((t) => t.id === s.chats[project.id]) ?? chats[0];
}

/**
 * Makes `project` a new side chat (#664) and hands `then` its id once the
 * server lists it, so the tab never shows a chat the page doesn't know yet.
 */
export function useNewChat(project: Project, then: (chat: string) => void) {
  const w = useWorkspace();
  // Every chat made and not yet listed: of two made in quick succession, the second shows.
  const [made, setMade] = useState<string[]>([]);
  const listed = made.filter((id) => project.threads.some((t) => t.id === id));
  const key = listed.join(" ");
  useEffect(() => {
    if (!key) return;
    const ids = key.split(" ");
    setMade((m) => m.filter((id) => !ids.includes(id)));
    for (const id of ids) then(id);
  }, [key, then]);
  return async () => {
    const r = await w.run(() => w.t.newThread(project.id, { side: true }));
    if (r) setMade((m) => [...m, r.thread]);
  };
}

/** Drops what was being written in a side chat that's deleted, here or in another window. */
export function useForget(project: Project) {
  const key = chatsOf(project)
    .map((t) => t.id)
    .join(" ");
  // The chats this project had last time: one gone since is deleted, not in another project.
  const had = useRef({ project: project.id, chats: [] as string[] });
  useEffect(() => {
    const now = key ? key.split(" ") : [];
    if (had.current.project === project.id) {
      for (const id of had.current.chats) if (!now.includes(id)) dropDraft(id);
    }
    had.current = { project: project.id, chats: now };
  }, [project.id, key]);
}

/** A side chat in `project` waits on an answer and isn't on screen, so the Side chat tab says so. */
export const tabAsks = (l: Surfaces, project: Project) =>
  chatsOf(project).some(
    (t) => t.waiting && !(l.picked === "chat" && chatOf(l, project)?.id === t.id),
  );

/** The same with the side panel shut, and its tab with it, so the side panel's icon says so. */
export const chatAsks = (l: Surfaces, project?: Project) =>
  !l.panel && !!project?.threads.some((t) => t.side && t.waiting);

/**
 * The same below 1024 px, where there's no dock and the side panel shows one tab while `tabs` is on:
 * a side chat waits and isn't the one on screen, so the Tabs switch says so (#677).
 */
export const narrowAsks = (l: Surfaces, project: Project | undefined, tabs: boolean) =>
  !!project && (tabs ? tabAsks(l, project) : project.threads.some((t) => t.side && t.waiting));
