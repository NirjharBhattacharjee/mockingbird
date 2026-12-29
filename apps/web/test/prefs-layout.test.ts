import { beforeEach, expect, test } from "bun:test";
import { DOCK, INITIAL, layoutOf, savedLayout, saveLayout } from "../src/lib/layout.ts";
import { loadPrefs, resetPrefs, SAVE_AFTER } from "../src/lib/prefs.ts";

/** Two windows keep one layout between them: each saves the fields it changed, not its whole copy. */

beforeEach(resetPrefs);
const later = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("shutting the dock in a window with an old copy leaves another window's list width alone", async () => {
  let held: Record<string, unknown> = { "layout.side": 400 };
  await loadPrefs({
    prefs: async () => structuredClone(held),
    mergePrefs: async (p) => {
      held = { ...held, ...structuredClone(p) };
      return structuredClone(held);
    },
  });
  // This window still shows the list at 288 px; it shuts the dock.
  saveLayout(INITIAL, { ...INITIAL, dock: false });
  await later(SAVE_AFTER + 50);
  expect(held).toEqual({ "layout.side": 400, "layout.dock": false });
});

test("a layout saved as one object by an earlier version is still read, a field saved since wins", () => {
  const saved: Record<string, unknown> = { layout: { side: 300, rail: true }, "layout.side": 350 };
  expect(savedLayout((n) => saved[n])).toEqual({ ...INITIAL, side: 350, rail: true });
});

test("the dock opens on the timeline at 372 px until it's dragged", () => {
  const l = layoutOf({});
  expect([l.dock, l.docked, l.dockHeight, DOCK.initial]).toEqual([
    true,
    "timeline",
    undefined,
    372,
  ]);
  // One a person shut stays shut, and one dragged keeps its height on every tab.
  expect(layoutOf({ dock: false }).dock).toBe(false);
  expect(layoutOf({ docked: "colour", dockHeight: 372 }).dockHeight).toBe(372);
});

test("320 px in the old one-object layout is its default, not a drag; 320 saved since is (#558)", () => {
  const saved: Record<string, unknown> = { layout: { tab: "colour", dockHeight: 320 } };
  expect(savedLayout((n) => saved[n]).dockHeight).toBeUndefined();
  saved["layout.dockHeight"] = 320;
  expect(savedLayout((n) => saved[n]).dockHeight).toBe(320);
  const dragged = { layout: { dockHeight: 400 } } as Record<string, unknown>;
  expect(savedLayout((n) => dragged[n]).dockHeight).toBe(400);
});

test("a dock's tab saved by the version before the tabs (#663) is what the dock shows", () => {
  const saved: Record<string, unknown> = { "layout.tab": "timeline", "layout.dock": true };
  const l = savedLayout((n) => saved[n]);
  expect(l.docked).toBe("timeline");
  expect(l.picked).toBe("video");
});

test("tabs saved while they could be opened and closed are read, and never written again", async () => {
  let held: Record<string, unknown> = {
    "layout.tabs": [{ kind: "chat", id: "c1", project: "p1" }],
    "layout.picked": "c1",
  };
  const was = structuredClone(held["layout.tabs"]);
  await loadPrefs({
    prefs: async () => structuredClone(held),
    mergePrefs: async (p) => {
      held = { ...held, ...structuredClone(p) };
      return structuredClone(held);
    },
  });
  const l = savedLayout();
  expect([l.picked, l.chats]).toEqual(["chat", { p1: "c1" }]);
  saveLayout(l, { ...l, picked: "library" });
  await later(SAVE_AFTER + 50);
  // A window with the older page still has its own list, and an id it can look for in it.
  expect(held).toEqual({ "layout.tabs": was, "layout.picked": "library" });
});
