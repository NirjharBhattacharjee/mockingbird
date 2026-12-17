/**
 * Settings the page keeps between visits, as one object of named values.
 * The engine saves them (`/api/prefs`), because the desktop app starts it on
 * a new port each time and a browser keeps local storage per port. Local
 * storage holds a copy, so the theme is right on the first paint. Storage
 * can be missing or refuse, and the engine can be away, so every call
 * shrugs that off.
 */

type Prefs = Record<string, unknown>;
/** `mergePrefs` sets the names it's given on the engine's settings (null takes one off) and answers them all. */
type Remote = { prefs(): Promise<Prefs>; mergePrefs(p: Prefs): Promise<Prefs> };
const KEY = "mockingbird:prefs";
/** How long a change waits for the next before it's sent, so a drag sends one save. */
export const SAVE_AFTER = 400;
/** The longest a failed save waits before it's sent again; the wait doubles up to this. */
export const RETRY_MAX = 30_000;

/**
 * Whether the engine took the last save, for the Settings dialog to say so: `failed` when it
 * didn't answer (it's sent again), `refused` when it said no, as to settings over 16 KB.
 */
export type SaveState = "saved" | "failed" | "refused";
const told = new Set<(s: SaveState) => void>();
export function onSave(fn: (s: SaveState) => void): () => void {
  told.add(fn);
  return () => told.delete(fn);
}
let failures = 0;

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
 * Saves only what this window changed, and the engine sets those names on
 * what it has now, so a window with an old copy (or none) can't wipe
 * another's settings (#558). A save that gets no answer is sent again,
 * waiting twice as long each time. One the engine refuses isn't: the same
 * save would be refused again, so its names wait for the next change.
 */
async function send() {
  if (!remote || dirty.size === 0 || sending) return;
  sending = true;
  const names = [...dirty];
  const at = names.map((n) => rev.get(n));
  try {
    const patch = Object.fromEntries(names.map((n) => [n, read()[n] ?? null]));
    const merged: Prefs = { ...(await remote.mergePrefs(patch)) };
    // A name set again while the save was in flight keeps its newer value and its mark.
    names.forEach((n, i) => {
      if (rev.get(n) === at[i]) dirty.delete(n);
      else merged[n] = read()[n];
    });
    // A name changed during the save (not among `names`) keeps its local value too.
    for (const n of dirty) merged[n] = read()[n];
    keep({ ...read(), ...merged });
    failures = 0;
    sending = false;
    if (dirty.size > 0) schedule();
    else for (const fn of told) fn("saved");
  } catch (err) {
    // The names stay dirty: a refused save goes with the next change, an unanswered one later.
    sending = false;
    const status = (err as { status?: number }).status ?? 0;
    if (status >= 400 && status < 500) {
      for (const fn of told) fn("refused");
      return;
    }
    failures++;
    for (const fn of told) fn("failed");
    schedule(Math.min(SAVE_AFTER * 2 ** failures, RETRY_MAX));
  }
}

function schedule(after = SAVE_AFTER) {
  clearTimeout(timer);
  timer = setTimeout(send, after);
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
  told.clear();
  failures = 0;
  sending = false;
  refused = false;
  clearTimeout(timer);
}
