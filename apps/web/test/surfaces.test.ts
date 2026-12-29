import { expect, test } from "bun:test";
import {
  closeTab,
  forget,
  openTab,
  pickNth,
  type Surfaces,
  shown,
  showVideo,
  surface,
  surfacesOf,
  toggleDock,
  videoShows,
  visible,
} from "../src/lib/surfaces.ts";

/** The side panel's tabs, and the dock's timeline and grading pages (#663). */

const S: Surfaces = {
  tabs: [surface("video"), surface("review")],
  picked: "video",
  panel: true,
  dock: false,
  docked: "timeline",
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

test("the dock opens and shuts by itself: the side panel keeps its tabs, its pick and whether it's shown", () => {
  for (const s of [S, { ...S, panel: false }, { ...S, dock: true, docked: "colour" as const }]) {
    expect(after(s, toggleDock)).toEqual({ ...s, dock: !s.dock });
  }
});

test("showing the video opens the side panel, opens its tab if it was closed, and picks it", () => {
  expect(after(S, showVideo)).toEqual(S);
  const away = { ...S, tabs: [surface("review")], picked: "review", panel: false };
  const s = after(away, showVideo);
  expect(ids(s)).toEqual(["review", "video"]);
  expect([s.picked, s.panel, s.dock]).toEqual(["video", true, false]);
  expect(videoShows(away)).toBe(false);
  expect(videoShows(s)).toBe(true);
  // One tab of it, however often it's asked for.
  expect(
    ids(
      after(
        after(S, (s) => ({ ...s, picked: "review" })),
        showVideo,
      ),
    ),
  ).toEqual(ids(S));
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
  const fresh = { tabs: S.tabs, picked: "video", docked: "timeline" } as const;
  expect(surfacesOf({})).toEqual(fresh);
  expect(surfacesOf({ dock: true, tab: "timeline" })).toEqual(fresh);
  expect(surfacesOf({ dock: true, tab: "review" })).toEqual(fresh);
  expect(surfacesOf({ dock: true, tab: "colour" })).toEqual({ ...fresh, docked: "colour" });
  // Only the old tabs' own names: an inherited one such as "constructor" is the default.
  expect(surfacesOf({ dock: true, tab: "constructor" })).toEqual(fresh);
});

test("what an older dock showed goes back to the side panel, and the dock shows the timeline", () => {
  const tabs = [surface("review")];
  // The player was in the dock, on screen: it's the tab that shows.
  expect(surfacesOf({ dock: true, docked: surface("video"), tabs, picked: "review" })).toEqual({
    tabs: [surface("video"), surface("review")],
    picked: "video",
    docked: "timeline",
  });
  // Review, the library and a chat come back as tabs, and what was picked stays picked.
  for (const was of [surface("library"), surface("chat", "p1", "a")]) {
    expect(surfacesOf({ dock: true, docked: was, tabs: S.tabs, picked: "video" })).toEqual({
      tabs: [...S.tabs, was],
      picked: "video",
      docked: "timeline",
    });
  }
  const review = { dock: true, docked: surface("review"), tabs: [], picked: undefined };
  expect(surfacesOf(review)).toEqual({ tabs, picked: "review", docked: "timeline" });
  // Shut, the dock had handed its thing back already: one closed since stays closed.
  const shut = { dock: false, docked: surface("library"), tabs: S.tabs, picked: "video" };
  expect(ids(surfacesOf(shut))).toEqual(["video", "review"]);
  // Colour is still the dock's, saved the old way or this one.
  for (const docked of [surface("colour"), "colour"]) {
    expect(surfacesOf({ dock: true, docked, tabs, picked: "review" })).toEqual({
      tabs,
      picked: "review",
      docked: "colour",
    });
  }
  // Anything else saved there is the timeline.
  for (const docked of ["timeline", "terminal", 3, null]) {
    expect(surfacesOf({ dock: true, docked }).docked).toBe("timeline");
  }
});

test("saved tabs that aren't tabs, or come twice, are dropped", () => {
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
    picked: "video",
  };
  expect(surfacesOf(saved).tabs).toEqual([surface("video"), surface("colour")]);
});

test("a deleted side chat loses its tab (#664)", () => {
  let s = after(S, (s) => openTab(s, surface("chat", "p1", "a")));
  s = after(s, (s) => openTab(s, surface("chat", "p1", "b")));
  s = after(s, (s) => openTab(s, surface("chat", "p2", "c")));
  // A tab saved before #664 names the project, not a chat.
  s = after(s, (s) => openTab(s, surface("chat", "p1")));
  const left = after(s, (s) => forget(s, "p1", ["a"]));
  expect(ids(left)).toEqual(["video", "review", "a", "c"]);
  // Nothing gone, nothing changes.
  expect(forget(left, "p1", ["a"])).toEqual({});
});
