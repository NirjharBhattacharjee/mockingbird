import { useCallback, useSyncExternalStore } from "react";

/**
 * A message being written survives a reload (#422): its text is kept in the
 * tab's session storage, by conversation. Only text, never attached files.
 * Storage can be missing or refuse, so every call shrugs that off.
 */

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const KEY = "mockingbird:draft:";

const session = (): Store | undefined => {
  try {
    return globalThis.sessionStorage;
  } catch {
    return undefined;
  }
};

export function storedDraft(thread: string, store = session()): string {
  try {
    return store?.getItem(KEY + thread) ?? "";
  } catch {
    return "";
  }
}

export function storeDraft(thread: string, text: string, store = session()): void {
  try {
    if (text) store?.setItem(KEY + thread, text);
    else store?.removeItem(KEY + thread);
  } catch {
    // Full or switched off: the draft lives as long as the page does.
  }
}

/**
 * What's in a thread's message box. It's kept by whoever shows the box, so it's
 * still there after a look at another thread, and an upload that ends while the
 * user is away lands in the thread it was for.
 */
export type Draft = { text: string; files: string[]; uploading: number; sending: boolean };
export const EMPTY: Draft = { text: "", files: [], uploading: 0, sending: false };

/** `d` with a clicked example in its box, under what's already typed there (#954). */
export const withExample = (d: Draft, example: string): Draft =>
  // Already the last line: a double click's second click adds it no more.
  d.sending || d.text.split("\n").at(-1) === example
    ? d
    : { ...d, text: d.text.trim() ? `${d.text}\n${example}` : example };

/**
 * Side chats' boxes, by thread, outside any view (#675): a chat moved between
 * the dock and the side panel while a send fails gets its message back in the
 * view it's in now, since the send puts it back here and not in the old view.
 */
const live = new Map<string, Draft>();
const heard = new Set<() => void>();

const draftOf = (thread: string) => {
  const had = live.get(thread);
  if (had) return had;
  const d = { ...EMPTY, text: storedDraft(thread) };
  live.set(thread, d);
  return d;
};

const listen = (on: () => void) => {
  heard.add(on);
  return () => heard.delete(on);
};

/** A deleted chat's box: gone from the page and from the tab's storage. */
export function dropDraft(thread: string, store = session()) {
  live.delete(thread);
  storeDraft(thread, "", store);
}

export function useDraft(thread: string): [Draft, (to: (d: Draft) => Draft) => void] {
  const draft = useSyncExternalStore(listen, () => draftOf(thread));
  const update = useCallback(
    (to: (d: Draft) => Draft) => {
      const next = to(draftOf(thread));
      live.set(thread, next);
      storeDraft(thread, next.text);
      for (const on of heard) on();
    },
    [thread],
  );
  return [draft, update];
}
