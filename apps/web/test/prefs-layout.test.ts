import { beforeEach, expect, test } from "bun:test";
import {
  DOCK,
  INITIAL,
  type Layout,
  layoutOf,
  savedLayout,
  saveLayout,
} from "../src/lib/layout.ts";
import { getPref, loadPrefs, resetPrefs, SAVE_AFTER, setPref } from "../src/lib/prefs.ts";
import { keepChat } from "../src/lib/surfaces.ts";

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
  // A window with the older page still has its own list. The chat it had is this page's now.
  expect(held).toEqual({
    "layout.tabs": was,
    "layout.picked": "library",
    "layout.chats": { p1: "c1" },
    "layout.docked": "timeline",
  });
});

/** Shows `chat` in `project`, as picking it from the Side chat tab's menu does. */
const show = (l: Layout, project: string, chat: string) => {
  const next = { ...l, ...keepChat(l, project, chat) };
  saveLayout(l, next);
  return next;
};

test("the side chat an older page had open doesn't come back over one picked since", () => {
  const tabs = [
    { kind: "chat", id: "c1", project: "p1" },
    { kind: "review", id: "review" },
  ];
  // Picked by its id, or with nothing picked the first of the list.
  for (const picked of ["c1", undefined]) {
    resetPrefs();
    setPref("layout.tabs", tabs);
    if (picked) setPref("layout.picked", picked);
    const first = savedLayout();
    expect([first.picked, first.chats]).toEqual(["chat", { p1: "c1" }]);
    // Nothing is saved until something changes: the engine may have newer settings on their way.
    saveLayout(first, first);
    expect(getPref("layout.chats")).toBeUndefined();
    show(first, "p1", "c2");
    const again = savedLayout();
    expect([again.picked, again.chats]).toEqual(["chat", { p1: "c2" }]);
    // The older page still has its list.
    expect(getPref("layout.tabs")).toEqual(tabs);
  }
});

test("a window saves the one side chat it picked, over what another has saved since", () => {
  // An id of digits alone comes first in an object, whenever it was put there.
  const [hex, digits] = ["a1b2c3d4", "12345678"];
  const start = show(show(savedLayout(), "p3", "old"), hex, "a");
  show(start, "p2", "b");
  // The second window read the settings before the first changed them.
  const two = show(start, hex, "c");
  expect(savedLayout().chats).toEqual({ p3: "old", p2: "b", [hex]: "c" });
  show(start, digits, "d");
  expect(savedLayout().chats).toEqual({ p3: "old", p2: "b", [hex]: "c", [digits]: "d" });
  saveLayout(two, { ...two, picked: "library" });
  expect(savedLayout()).toMatchObject({ picked: "library", chats: { [hex]: "c", [digits]: "d" } });
});
