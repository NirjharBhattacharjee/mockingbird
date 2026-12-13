/**
 * Settings the page keeps between visits, as one object of named values.
 * The engine saves them (`/api/prefs`), because the desktop app starts it on
 * a new port each time and a browser keeps local storage per port. Local
 * storage holds a copy, so the theme is right on the first paint. Storage
 * can be missing or refuse, and the engine can be away, so every call
 * shrugs that off.
 */

type Prefs = Record<string, unknown>;
type Remote = { prefs(): Promise<Prefs>; savePrefs(p: Prefs): Promise<void> };
const KEY = "mockingbird:prefs";
/** How long a change waits for the next before it's sent, so a drag sends one save. */
export const SAVE_AFTER = 400;

const local = (): Storage | undefined => {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
};

let held: Prefs | undefined;
let remote: Remote | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;

function read(): Prefs {
  if (held) return held;
  try {
    const saved = JSON.parse(local()?.getItem(KEY) ?? "{}");
    held = saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
  } catch {
    held = {};
  }
  return held as Prefs;
}

function keep(all: Prefs) {
  held = all;
  try {
    local()?.setItem(KEY, JSON.stringify(all));
  } catch {
    // Full or switched off: the copy lasts as long as the page does.
  }
}

const send = () => remote?.savePrefs(read()).catch(() => {});

/** The saved value, or undefined. What comes back is unchecked: the caller checks its shape. */
export function getPref(name: string): unknown {
  return read()[name];
}

export function setPref(name: string, value: unknown): void {
  keep({ ...read(), [name]: value });
  if (!remote) return;
  clearTimeout(timer);
  timer = setTimeout(send, SAVE_AFTER);
}

/**
 * Takes the engine's settings, waiting at most `wait` ms, and saves there
 * from now on. The engine's win; with none saved yet, this browser's go up.
 */
export async function loadPrefs(from: Remote, wait = 1000): Promise<void> {
  remote = from;
  const late = new Promise<undefined>((done) => setTimeout(done, wait));
  const saved = await Promise.race([from.prefs().catch(() => undefined), late]);
  if (saved && typeof saved === "object" && Object.keys(saved).length > 0) keep(saved);
  else if (saved && Object.keys(read()).length > 0) send();
}

/** For tests: forgets what's held and where it's saved. */
export function resetPrefs(): void {
  held = undefined;
  remote = undefined;
  clearTimeout(timer);
}
