import { expect, test } from "bun:test";
import {
  closeTab,
  forget,
  openTab,
  pickNth,
  type Surfaces,
  shown,
  surface,
  surfacesOf,
  toDock,
  toggleDock,
  videoShows,
  visible,
} from "../src/lib/surfaces.ts";

/** The side panel's tabs and the dock's one thing (#663). */

const S: Surfaces = {
  tabs: [surface("video"), surface("review")],
  picked: "video",
  panel: true,
  dock: false,
  docked: surface("colour"),
};
const ids = (s: Partial<Surfaces>) => s.tabs?.map((t) => t.id);
const after = (s: Surfaces, change: (s: Surfaces) => Partial<Surfaces>) => ({ ...s, ...change(s) });

test("opening a tab adds it and picks it; opening it again only picks it", () => {
  const s = after(S, (s) => openTab(s, surface("library")));
  expect(ids(s)).toEqual(["video", "review", "library"]);
  expect(s.picked).toBe("library");
  const again = after(s, (s) => openTab(s, surface("video")));
  expect(ids(again)).toEqual(["video", "review", "library"]);
  expect(again.picked).toBe("video");
});

test("opening a tab shows a hidden side panel", () => {
  expect(openTab({ ...S, panel: false }, surface("review")).panel).toBe(true);
});

test("one place: Colour opened in the side panel leaves the open dock, which shuts", () => {
  const docked = { ...S, dock: true };
  const s = after(docked, (s) => openTab(s, surface("colour")));
  expect(ids(s)).toContain("colour");
  expect(s.dock).toBe(false);
  // A shut dock keeps what it showed, and opening it again takes that out of the side panel.
  const back = after(s, toggleDock);
  expect(back.dock).toBe(true);
  expect(back.docked.id).toBe("colour");
  expect(ids(back)).not.toContain("colour");
});

test("one place: a tab shown in the dock leaves the side panel, and the pick moves to its neighbour", () => {
  const s = after(S, (s) => toDock(s, surface("video")));
  expect(s.dock).toBe(true);
  expect(s.docked.id).toBe("video");
  expect(ids(s)).toEqual(["review"]);
  expect(s.picked).toBe("review");
  // Shut, the dock gives Video back to the side panel, picked, and takes it again when it opens.
  const shut = after({ ...s, panel: false }, toggleDock);
  expect(ids(shut)).toEqual(["review", "video"]);
  expect(shut.picked).toBe("video");
  expect(shut.panel).toBe(true);
  expect(ids(after(shut, toggleDock))).toEqual(["review"]);
  // The last tab into the dock leaves the side panel nothing, so it shows the picker.
  const none = after({ ...S, tabs: [surface("video")] }, (s) => toDock(s, surface("video")));
  expect(none.tabs).toEqual([]);
  expect(none.picked).toBeUndefined();
});

test("a thing swapped out of the open dock goes to the side panel as a tab, not picked", () => {
  const s = after(S, (s) => toDock(s, surface("video")));
  const t = after(s, (s) => toDock(s, surface("review")));
  expect(t.docked.id).toBe("review");
  expect(ids(t)).toEqual(["video"]);
  // Review was picked, and left with it; the side panel shows what it has left.
  expect(t.picked).toBeUndefined();
  expect(shown(t)?.id).toBe("video");
  // Library in its place: Review comes back beside Video, and Video stays picked.
  const u = after({ ...t, picked: "video" }, (s) => toDock(s, surface("library")));
  expect(ids(u)).toEqual(["video", "review"]);
  expect(u.picked).toBe("video");
  // A shut dock's thing is already a tab (or was closed): showing another doesn't add it.
  expect(ids(after(S, (s) => toDock(s, surface("review"))))).toEqual(["video"]);
});

test("closing the picked tab picks the one after it, or before it at the end; the last leaves none", () => {
  const three = { ...S, tabs: [...S.tabs, surface("library")], picked: "review" };
  expect(closeTab(three, "review").picked).toBe("library");
  expect(closeTab({ ...three, picked: "library" }, "library").picked).toBe("review");
  expect(closeTab(three, "video").picked).toBe("review");
  const last = after({ ...S, tabs: [surface("video")] }, (s) => closeTab(s, "video"));
  expect(last.tabs).toEqual([]);
  expect(shown(last, "p1")).toBeUndefined();
  expect(closeTab(S, "colour")).toEqual({});
});

test("side chats can be any number, each shown only in its own project", () => {
  let s = after(S, (s) => openTab(s, surface("chat", "p1", "a")));
  s = after(s, (s) => openTab(s, surface("chat", "p1", "b")));
  s = after(s, (s) => openTab(s, surface("chat", "p2", "c")));
  expect(ids(s)).toEqual(["video", "review", "a", "b", "c"]);
  expect(visible(s, "p1").map((t) => t.id)).toEqual(["video", "review", "a", "b"]);
  expect(visible(s, "p2").map((t) => t.id)).toEqual(["video", "review", "c"]);
  // Picked in p2, its chat isn't there in p1, which shows its first tab.
  expect(shown(s, "p2")?.id).toBe("c");
  expect(shown(s, "p1")?.id).toBe("video");
  // Alt+3 is the third tab the project shows.
  expect(pickNth(s, 2, "p2")).toEqual({ picked: "c", panel: true });
  expect(pickNth(s, 3, "p2")).toEqual({});
});

test("a layout from before the tabs carries over: the panel's parts become Video and Review", () => {
  expect(surfacesOf({})).toEqual({ tabs: S.tabs, picked: "video", docked: surface("colour") });
  // The old dock's Timeline is the Video tab now, so an open one takes Video out of the side panel.
  expect(surfacesOf({ dock: true, tab: "timeline" })).toEqual({
    tabs: [surface("review")],
    picked: "review",
    docked: surface("video"),
  });
  expect(surfacesOf({ dock: false, tab: "review" }).docked).toEqual(surface("review"));
  // Only the old tabs' own names: an inherited one such as "constructor" is the default.
  expect(surfacesOf({ dock: true, tab: "constructor" }).docked).toEqual(surface("colour"));
  expect(surfacesOf({ tab: "toString" }).docked).toEqual(surface("colour"));
});

test("saved tabs that aren't tabs, or come twice, are dropped; an open dock's thing isn't a tab too", () => {
  const saved = {
    tabs: [
      surface("video"),
      { kind: "terminal", id: "terminal" },
      surface("video"),
      3,
      null,
      surface("colour"),
      { kind: "chat", id: "x" },
    ],
    picked: "colour",
    dock: true,
    docked: surface("colour"),
  };
  expect(surfacesOf(saved)).toEqual({
    tabs: [surface("video")],
    picked: "video",
    docked: surface("colour"),
  });
});

test("a deleted side chat loses its tab, and the dock showing it shuts (#664)", () => {
  let s = after(S, (s) => openTab(s, surface("chat", "p1", "a")));
  s = after(s, (s) => openTab(s, surface("chat", "p1", "b")));
  s = after(s, (s) => openTab(s, surface("chat", "p2", "c")));
  s = after(s, (s) => toDock(s, surface("chat", "p1", "b")));
  // A tab saved before #664 names the project, not a chat.
  s = after(s, (s) => openTab(s, surface("chat", "p1")));
  const left = after(s, (s) => forget(s, "p1", ["a"]));
  expect(ids(left)).toEqual(["video", "review", "a", "c"]);
  expect(left.dock).toBe(false);
  expect(left.docked).toEqual(surface("colour"));
  // Nothing gone, nothing changes.
  expect(forget(left, "p1", ["a"])).toEqual({});
});

test("a Video in the dock is on screen only where the dock is drawn (1024 px and wider)", () => {
  // Colour picked in the side panel, Video docked and the dock open.
  const s: Surfaces = { ...S, picked: "review", dock: true, docked: surface("video") };
  expect(videoShows(s, undefined, true)).toBe(true);
  expect(videoShows(s, undefined, false)).toBe(false);
  // The side panel's own Video tab shows at any width.
  expect(videoShows(S, undefined, false)).toBe(true);
  expect(videoShows({ ...S, dock: true, docked: surface("colour") }, undefined, true)).toBe(true);
});
