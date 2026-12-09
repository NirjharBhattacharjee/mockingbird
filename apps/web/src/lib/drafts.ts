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
