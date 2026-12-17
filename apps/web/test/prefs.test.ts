import { beforeEach, expect, test } from "bun:test";
import {
  getPref,
  loadPrefs,
  onSave,
  resetPrefs,
  SAVE_AFTER,
  type SaveState,
  setPref,
} from "../src/lib/prefs.ts";

/** Settings saved through the engine (#537), the names changed, once a burst of changes is over. */

beforeEach(resetPrefs);
const later = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Prefs = Record<string, unknown>;

/** An engine as the server is: each save sets its names on what it holds, null taking one off. */
function engine(saved: Prefs) {
  const sent: Prefs[] = [];
  const e = {
    sent,
    held: { ...saved },
    prefs: async () => structuredClone(e.held),
    mergePrefs: async (p: Prefs) => {
      sent.push({ ...p });
      for (const [k, v] of Object.entries(p)) {
        if (v === null) delete e.held[k];
        else e.held[k] = v;
      }
      return structuredClone(e.held);
    },
  };
  return e;
}

test("the engine's settings win, and a burst of changes is one save of what changed", async () => {
  setPref("theme", "latte");
  const e = engine({ theme: "mocha", layout: { side: 300 } });
  await loadPrefs(e);
  expect(getPref("theme")).toBe("mocha");
  setPref("font", "serif");
  setPref("font", "mono");
  expect(e.sent).toHaveLength(0);
  await later(SAVE_AFTER + 50);
  expect(e.sent).toEqual([{ font: "mono" }]);
  expect(e.held).toEqual({ theme: "mocha", layout: { side: 300 }, font: "mono" });
});

test("with nothing saved in the engine, this browser's settings go up", async () => {
  setPref("theme", "frappe");
  const e = engine({});
  await loadPrefs(e);
  expect(e.sent).toEqual([{ theme: "frappe" }]);
});

test("an engine that's away or slow leaves the page on its own copy", async () => {
  setPref("theme", "macchiato");
  await loadPrefs({ prefs: () => Promise.reject(new Error("down")), mergePrefs: async () => ({}) });
  expect(getPref("theme")).toBe("macchiato");
  await loadPrefs(
    { prefs: () => later(500).then(() => ({ theme: "latte" })), mergePrefs: async () => ({}) },
    20,
  );
  expect(getPref("theme")).toBe("macchiato");
});

/** Two windows, one engine: each save carries only what its window changed (#547, #558). */
test("a save of one setting leaves another window's other settings alone", async () => {
  const e = engine({ theme: "mocha" });
  const store = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  };
  try {
    // Window B loaded before A moved the sidebar, so B's copy has no layout.
    await loadPrefs(e);
    // Window A saves layout straight to the engine.
    e.held.layout = { side: 420 };
    setPref("theme", "latte");
    await later(SAVE_AFTER + 50);
    expect(e.held).toEqual({ theme: "latte", layout: { side: 420 } });
    // And B now holds what the engine has.
    expect(getPref("layout")).toEqual({ side: 420 });
  } finally {
    delete (globalThis as { localStorage?: unknown }).localStorage;
  }
});

test("an engine that answers after the wait is merged onto, not overwritten", async () => {
  const e = engine({ theme: "mocha", layout: { side: 300 } });
  await loadPrefs({ ...e, prefs: () => later(60).then(() => structuredClone(e.held)) }, 10);
  setPref("font", "mono");
  await later(SAVE_AFTER + 150);
  expect(e.held).toEqual({ theme: "mocha", layout: { side: 300 }, font: "mono" });
});

test("a setting cleared is taken off the engine's", async () => {
  const e = engine({ theme: "mocha", "layout.colour": 500 });
  await loadPrefs(e);
  setPref("layout.colour", undefined);
  await later(SAVE_AFTER + 50);
  expect(e.held).toEqual({ theme: "mocha" });
});

test("a change made while a save is in flight is kept, and saved next (#553)", async () => {
  const e = engine({});
  let release = () => {};
  const merge = e.mergePrefs;
  e.mergePrefs = async (p) => {
    const r = await merge(p);
    if (e.sent.length === 1) await new Promise<void>((ok) => (release = ok));
    return r;
  };
  await loadPrefs(e);
  setPref("layout", "old");
  await later(SAVE_AFTER + 50);
  expect(e.sent).toEqual([{ layout: "old" }]);
  setPref("layout", "new");
  release();
  await later(50);
  expect(getPref("layout")).toBe("new");
  await later(SAVE_AFTER + 50);
  expect(e.sent.at(-1)).toEqual({ layout: "new" });
  expect(getPref("layout")).toBe("new");
});

test("storage that reads but refuses writes doesn't drop a pending value (#553)", () => {
  const store = new Map<string, string>([["mockingbird:prefs", '{"theme":"mocha"}']]);
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: () => {
      throw new Error("quota");
    },
  };
  try {
    setPref("a", 1);
    setPref("b", 2);
    expect(getPref("a")).toBe(1);
    expect(getPref("b")).toBe(2);
    expect(getPref("theme")).toBe("mocha");
  } finally {
    delete (globalThis as { localStorage?: unknown }).localStorage;
  }
});

test("a second setting changed during a save keeps its new value and is sent next", async () => {
  const e = engine({ a: "old", b: "old" });
  let release = () => {};
  const merge = e.mergePrefs;
  e.mergePrefs = async (p) => {
    const r = await merge(p);
    if (e.sent.length === 1) await new Promise<void>((ok) => (release = ok));
    return r;
  };
  await loadPrefs(e);
  setPref("a", "new");
  await later(SAVE_AFTER + 50); // the save starts and waits in mergePrefs
  setPref("b", "new");
  release();
  await later(50);
  expect(getPref("b")).toBe("new");
  await later(SAVE_AFTER + 50);
  expect(e.sent).toEqual([{ a: "new" }, { b: "new" }]);
  expect(e.held).toEqual({ a: "new", b: "new" });
});

test("a failed save says so and goes again on its own, then says saved (#558)", async () => {
  const e = engine({});
  const merge = e.mergePrefs;
  let down = true;
  e.mergePrefs = (p) => (down ? Promise.reject(new Error("away")) : merge(p));
  const said: SaveState[] = [];
  onSave((s) => said.push(s));
  await loadPrefs(e);
  setPref("theme", "latte");
  await later(SAVE_AFTER + 50);
  expect(said).toEqual(["failed"]);
  down = false;
  // The first retry waits twice the usual wait; no new change is needed.
  await later(2 * SAVE_AFTER + 50);
  expect(said).toEqual(["failed", "saved"]);
  expect(e.held).toEqual({ theme: "latte" });
});

test("a save the engine refuses says so and isn't sent again until the next change (#558)", async () => {
  const e = engine({});
  const merge = e.mergePrefs;
  let tries = 0;
  e.mergePrefs = (p) => {
    tries++;
    return p.big != null
      ? Promise.reject(Object.assign(new Error("too big"), { status: 413 }))
      : merge(p);
  };
  const said: SaveState[] = [];
  onSave((s) => said.push(s));
  await loadPrefs(e);
  setPref("big", "x");
  await later(SAVE_AFTER + 50);
  expect(said).toEqual(["refused"]);
  // No retry on its own: the same save would be refused again.
  await later(3 * SAVE_AFTER);
  expect(tries).toBe(1);
  setPref("big", null);
  await later(SAVE_AFTER + 50);
  expect(said).toEqual(["refused", "saved"]);
  expect(tries).toBe(2);
});
