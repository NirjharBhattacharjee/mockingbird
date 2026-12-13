/**
 * Settings the page keeps between visits, as one object of named values.
 * For now it's this browser's local storage; the engine's saved settings
 * take over later behind the same two calls. Storage can be missing or
 * refuse, so every call shrugs that off.
 */

type Store = Pick<Storage, "getItem" | "setItem">;
const KEY = "mockingbird:prefs";

const local = (): Store | undefined => {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
};

function all(store?: Store): Record<string, unknown> {
  try {
    const saved = JSON.parse(store?.getItem(KEY) ?? "{}");
    return saved && typeof saved === "object" ? saved : {};
  } catch {
    return {};
  }
}

/** The saved value, or undefined. What comes back is unchecked: the caller checks its shape. */
export function getPref(name: string, store = local()): unknown {
  return all(store)[name];
}

export function setPref(name: string, value: unknown, store = local()): void {
  try {
    store?.setItem(KEY, JSON.stringify({ ...all(store), [name]: value }));
  } catch {
    // Full or switched off: the setting lasts as long as the page does.
  }
}
