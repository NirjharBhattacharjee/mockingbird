import { beforeEach, expect, test } from "bun:test";
import { INITIAL, savedLayout, saveLayout } from "../src/lib/layout.ts";
import { loadPrefs, resetPrefs, SAVE_AFTER } from "../src/lib/prefs.ts";

/** Two windows keep one layout between them: each saves the fields it changed, not its whole copy. */

beforeEach(resetPrefs);
const later = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("opening the dock in a window with an old copy leaves another window's list width alone", async () => {
  let held: Record<string, unknown> = { "layout.side": 400 };
  await loadPrefs({
    prefs: async () => structuredClone(held),
    mergePrefs: async (p) => {
      held = { ...held, ...structuredClone(p) };
      return structuredClone(held);
    },
  });
  // This window still shows the list at 288 px; it opens the dock.
  saveLayout(INITIAL, { ...INITIAL, dock: true });
  await later(SAVE_AFTER + 50);
  expect(held).toEqual({ "layout.side": 400, "layout.dock": true });
});

test("a layout saved as one object by an earlier version is still read, a field saved since wins", () => {
  const saved: Record<string, unknown> = { layout: { side: 300, rail: true }, "layout.side": 350 };
  expect(savedLayout((n) => saved[n])).toEqual({ ...INITIAL, side: 350, rail: true });
});
