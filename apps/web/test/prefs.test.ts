import { beforeEach, expect, test } from "bun:test";
import { getPref, loadPrefs, resetPrefs, SAVE_AFTER, setPref } from "../src/lib/prefs.ts";

/** Settings saved through the engine (#537), whole, once a burst of changes is over. */

beforeEach(resetPrefs);
const later = (ms: number) => new Promise((r) => setTimeout(r, ms));

function engine(saved: Record<string, unknown>) {
  const puts: Record<string, unknown>[] = [];
  return {
    puts,
    prefs: async () => saved,
    savePrefs: async (p: Record<string, unknown>) => void puts.push(p),
  };
}

test("the engine's settings win, and a burst of changes is one save of the whole object", async () => {
  setPref("theme", "latte");
  const e = engine({ theme: "mocha", layout: { side: 300 } });
  await loadPrefs(e);
  expect(getPref("theme")).toBe("mocha");
  setPref("font", "serif");
  setPref("font", "mono");
  expect(e.puts).toHaveLength(0);
  await later(SAVE_AFTER + 50);
  expect(e.puts).toEqual([{ theme: "mocha", layout: { side: 300 }, font: "mono" }]);
});

test("with nothing saved in the engine, this browser's settings go up", async () => {
  setPref("theme", "frappe");
  const e = engine({});
  await loadPrefs(e);
  expect(e.puts).toEqual([{ theme: "frappe" }]);
});

test("an engine that's away or slow leaves the page on its own copy", async () => {
  setPref("theme", "macchiato");
  await loadPrefs({ prefs: () => Promise.reject(new Error("down")), savePrefs: async () => {} });
  expect(getPref("theme")).toBe("macchiato");
  await loadPrefs(
    { prefs: () => later(500).then(() => ({ theme: "latte" })), savePrefs: async () => {} },
    20,
  );
  expect(getPref("theme")).toBe("macchiato");
});

/** Two windows, one engine: each save carries only what its window changed (#547). */
test("a save of one setting leaves another window's other settings alone", async () => {
  let held: Record<string, unknown> = { theme: "mocha" };
  const e = {
    prefs: async () => structuredClone(held),
    savePrefs: async (p: Record<string, unknown>) => {
      held = structuredClone(p);
    },
  };
  const store = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  };
  try {
    // Window B loaded before A moved the sidebar, so B's copy has no layout.
    await loadPrefs(e);
    // Window A saves layout straight to the engine.
    held = { ...held, layout: { side: 420 } };
    setPref("theme", "latte");
    await later(SAVE_AFTER + 50);
    expect(held).toEqual({ theme: "latte", layout: { side: 420 } });
  } finally {
    delete (globalThis as { localStorage?: unknown }).localStorage;
  }
});

test("an engine that answers after the wait is merged onto, not overwritten", async () => {
  let held: Record<string, unknown> = { theme: "mocha", layout: { side: 300 } };
  const e = {
    prefs: () => later(60).then(() => structuredClone(held)),
    savePrefs: async (p: Record<string, unknown>) => {
      held = structuredClone(p);
    },
  };
  await loadPrefs(e, 10);
  setPref("font", "mono");
  await later(SAVE_AFTER + 150);
  expect(held).toEqual({ theme: "mocha", layout: { side: 300 }, font: "mono" });
});

test("a change made while a save is in flight is kept, and saved next (#553)", async () => {
  const puts: Record<string, unknown>[] = [];
  let release = () => {};
  const e = {
    prefs: async () => ({}),
    savePrefs: async (p: Record<string, unknown>) => {
      puts.push({ ...p });
      if (puts.length === 1) await new Promise<void>((r) => (release = r));
    },
  };
  await loadPrefs(e);
  setPref("layout", "old");
  await later(SAVE_AFTER + 50);
  expect(puts).toEqual([{ layout: "old" }]);
  setPref("layout", "new");
  release();
  await later(50);
  expect(getPref("layout")).toBe("new");
  await later(SAVE_AFTER + 50);
  expect(puts.at(-1)).toEqual({ layout: "new" });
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
  const puts: Record<string, unknown>[] = [];
  let held: Record<string, unknown> = { a: "old", b: "old" };
  let release = () => {};
  const e = {
    prefs: async () => ({ ...held }),
    savePrefs: async (p: Record<string, unknown>) => {
      puts.push({ ...p });
      held = { ...p };
      if (puts.length === 1) await new Promise<void>((r) => (release = r));
    },
  };
  await loadPrefs(e);
  setPref("a", "new");
  await later(SAVE_AFTER + 50); // the save starts and waits in savePrefs
  setPref("b", "new");
  release();
  await later(50);
  expect(getPref("b")).toBe("new");
  await later(SAVE_AFTER + 50);
  expect(puts.at(-1)).toEqual({ a: "new", b: "new" });
});
