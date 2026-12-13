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
/** Names this window changed since its last save to the engine. Only these go up. */
const dirty = new Set<string>();
/** How many times each name has been set, so a save can tell a name changed while it was in flight. */
const rev = new Map<string, number>();
let sending = false;
/** The last write to storage was refused, so storage's copy is older than ours. */
let refused = false;

function stored(): Prefs | undefined {
  try {
    const raw = local()?.getItem(KEY);
    if (raw == null) return undefined;
    const saved = JSON.parse(raw);
    return saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
  } catch {
    return undefined;
  }
}

function read(): Prefs {
  held ??= stored() ?? {};
  return held;
}

function keep(all: Prefs) {
  held = all;
  try {
    local()?.setItem(KEY, JSON.stringify(all));
    refused = false;
  } catch {
    // Full or switched off: the copy lasts as long as the page does.
    refused = true;
  }
}

// Another window saved: read its copy again before the next change builds on ours.
globalThis.addEventListener?.("storage", (e) => {
  if (e.key === KEY || e.key === null) held = undefined;
});

/**
 * Saves only what this window changed, onto what the engine has now, so a
 * window with an old copy (or none) can't wipe another's settings. If the
 * engine can't be asked, nothing is sent and the names wait for the next save.
 */
async function send() {
  if (!remote || dirty.size === 0 || sending) return;
  sending = true;
  const names = [...dirty];
  const at = names.map((n) => rev.get(n));
  let sent = false;
  try {
    const merged: Prefs = { ...(await remote.prefs()) };
    for (const n of names) merged[n] = read()[n];
    await remote.savePrefs(merged);
    // A name set again while the save was in flight keeps its newer value and its mark.
    names.forEach((n, i) => {
      if (rev.get(n) === at[i]) dirty.delete(n);
      else merged[n] = read()[n];
    });
    // A name changed during the save (not among `names`) keeps its local value too.
    for (const n of dirty) merged[n] = read()[n];
    keep({ ...read(), ...merged });
    sent = true;
  } catch {
    // The engine is away: the names stay dirty.
  }
  sending = false;
  if (sent && dirty.size > 0) schedule();
}

function schedule() {
  clearTimeout(timer);
  timer = setTimeout(send, SAVE_AFTER);
}

/** The saved value, or undefined. What comes back is unchecked: the caller checks its shape. */
export function getPref(name: string): unknown {
  return read()[name];
}

export function setPref(name: string, value: unknown): void {
  keep({ ...((refused ? undefined : stored()) ?? read()), [name]: value });
  if (!remote) return;
  dirty.add(name);
  rev.set(name, (rev.get(name) ?? 0) + 1);
  schedule();
}

/**
 * Takes the engine's settings, waiting at most `wait` ms, and saves there
 * from now on. The engine's win; with none saved yet, this browser's go up.
 * Saves merge onto the engine's current settings, so an engine that answers
 * late, or not at all, is never overwritten by this browser's copy.
 */
export async function loadPrefs(from: Remote, wait = 1000): Promise<void> {
  remote = from;
  const late = new Promise<undefined>((done) => setTimeout(done, wait));
  const saved = await Promise.race([from.prefs().catch(() => undefined), late]);
  if (!saved || typeof saved !== "object") return;
  if (Object.keys(saved).length > 0) {
    // Changes made while waiting are newer than what the engine had.
    keep({ ...saved, ...Object.fromEntries([...dirty].map((n) => [n, read()[n]])) });
  } else for (const n of Object.keys(read())) dirty.add(n);
  send();
}

/** For tests: forgets what's held and where it's saved. */
export function resetPrefs(): void {
  held = undefined;
  remote = undefined;
  dirty.clear();
  rev.clear();
  sending = false;
  refused = false;
  clearTimeout(timer);
}
