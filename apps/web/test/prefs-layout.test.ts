import { beforeEach, expect, test } from "bun:test";
import {
  colourTall,
  DOCK,
  dockHeightOf,
  INITIAL,
  layoutOf,
  savedLayout,
  saveLayout,
} from "../src/lib/layout.ts";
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

test("a dock dragged to exactly 320 px stays there on the Colour tab (#558)", () => {
  const colour = { ...INITIAL, docked: { kind: "colour" as const, id: "colour" } };
  expect(colourTall(colour)).toBe(true);
  expect(dockHeightOf(colour)).toBe(`min(${DOCK.colour}px, 52vh)`);
  const dragged = layoutOf({ docked: { kind: "colour", id: "colour" }, dockHeight: DOCK.initial });
  expect(dragged.dockHeight).toBe(DOCK.initial);
  expect(colourTall(dragged)).toBe(false);
  expect(dockHeightOf(dragged)).toBe(`${DOCK.initial}px`);
  expect(layoutOf({}).dockHeight).toBeUndefined();
});

test("320 px in the old one-object layout is its default, not a drag; 320 saved since is (#558)", () => {
  const saved: Record<string, unknown> = { layout: { tab: "colour", dockHeight: DOCK.initial } };
  expect(savedLayout((n) => saved[n]).dockHeight).toBeUndefined();
  expect(colourTall(savedLayout((n) => saved[n]))).toBe(true);
  saved["layout.dockHeight"] = DOCK.initial;
  expect(savedLayout((n) => saved[n]).dockHeight).toBe(DOCK.initial);
  const dragged = { layout: { dockHeight: 400 } } as Record<string, unknown>;
  expect(savedLayout((n) => dragged[n]).dockHeight).toBe(400);
});

test("a dock's tab saved by the version before the tabs (#663) is what the dock shows", () => {
  const saved: Record<string, unknown> = { "layout.tab": "timeline", "layout.dock": true };
  const l = savedLayout((n) => saved[n]);
  expect(l.docked).toEqual({ kind: "video", id: "video" });
  expect(l.tabs).toEqual([{ kind: "review", id: "review" }]);
  // Tabs saved since win over it.
  saved["layout.tabs"] = [{ kind: "library", id: "library" }];
  expect(savedLayout((n) => saved[n]).tabs).toEqual([{ kind: "library", id: "library" }]);
});
