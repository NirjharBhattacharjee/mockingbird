import { expect, test } from "bun:test";
import type { Project, Thread } from "@mockingbird/wire";
import {
  keepChat,
  openChat,
  openTab,
  type Surfaces,
  showVideo,
  surfacesOf,
  tabsAt,
  toggleDock,
  videoShows,
} from "../src/lib/surfaces.ts";
import { chatAsks, chatOf, chatsOf, narrowAsks, tabAsks } from "../src/lib/use-chats.ts";

/** The side panel's four tabs, its side chats, and the dock's timeline and grading pages (#663). */

const S: Surfaces = { picked: "video", chats: {}, panel: true, dock: false, docked: "timeline" };
const tab = (kind: string) => ({ kind, id: kind });
const chatTab = (id: string, project = "p1") => ({ kind: "chat", id, project });

const thread = (id: string, updatedAt: number, more: Partial<Thread> = {}): Thread => ({
  id,
  project: "p1",
  title: id,
  agent: "claude",
  running: false,
  waiting: false,
  archived: false,
  updatedAt,
  side: true,
  ...more,
});
const project = (...threads: Thread[]): Project => ({
  id: "p1",
  name: "P",
  dir: "/p",
  videos: [],
  archived: false,
  threads,
});

test("four tabs in their order, and Colour a fifth where there's no dock", () => {
  expect(tabsAt(true)).toEqual(["video", "library", "chat", "review"]);
  expect(tabsAt(false)).toEqual(["video", "library", "chat", "review", "colour"]);
});

test("a tab picked shows a hidden side panel, and so does the video", () => {
  const away = { ...S, picked: "review", panel: false } as const;
  expect(videoShows(away)).toBe(false);
  expect(openTab("library")).toEqual({ picked: "library", panel: true });
  expect(videoShows({ ...away, ...showVideo(away) })).toBe(true);
  expect(videoShows({ ...S, panel: false })).toBe(false);
});

test("the dock opens and shuts by itself", () => {
  for (const s of [S, { ...S, panel: false }, { ...S, dock: true, docked: "colour" as const }]) {
    expect({ ...s, ...toggleDock(s) }).toEqual({ ...s, dock: !s.dock });
  }
});

test("each project keeps its own side chat; with none kept, or a deleted one, the latest shows", () => {
  const p = project(
    thread("a", 1),
    thread("b", 3),
    thread("t", 9, { side: false }),
    thread("c", 2),
  );
  expect(chatsOf(p).map((t) => t.id)).toEqual(["b", "c", "a"]);
  expect(chatOf(S, p)?.id).toBe("b");
  let s = { ...S, ...openChat(S, "p1", "a") };
  s = { ...s, ...keepChat(s, "p2", "z") };
  expect(s).toEqual({ ...S, picked: "chat", chats: { p1: "a", p2: "z" } });
  expect(chatOf(s, p)?.id).toBe("a");
  expect(chatOf(s, project(thread("b", 3), thread("c", 2)))?.id).toBe("b");
  expect(chatOf(s, project())).toBeUndefined();
});

test("what's kept of side chats doesn't grow for ever: the engine takes 16 KB of settings", () => {
  let s: Pick<Surfaces, "chats"> = { chats: {} };
  for (let n = 0; n < 80; n++) s = keepChat(s, `p${n}`, `c${n}`);
  // Kept again, the first of those left isn't the next to go.
  s = keepChat(keepChat(s, "p30", "new"), "p80", "c80");
  expect(Object.keys(s.chats)).toHaveLength(50);
  expect([s.chats.p30, s.chats.p31, s.chats.p80]).toEqual(["new", undefined, "c80"]);
});

test("a waiting side chat is marked where it isn't on screen", () => {
  const p = project(thread("a", 1, { waiting: true }), thread("b", 2));
  const at = (l: Partial<Surfaces>) => {
    const s = { ...S, ...l };
    return [tabAsks(s, p), chatAsks(s, p), narrowAsks(s, p, true), narrowAsks(s, p, false)];
  };
  // The tab, the panel's icon, the Tabs switch with the tabs on screen, and with the conversation.
  expect(at({})).toEqual([true, false, true, true]);
  expect(at({ panel: false })).toEqual([true, true, true, true]);
  expect(at({ picked: "chat" })).toEqual([true, false, true, true]);
  expect(at({ picked: "chat", chats: { p1: "a" } })).toEqual([false, false, false, true]);
  const quiet = project(thread("a", 1), thread("t", 2, { side: false, waiting: true }));
  expect([tabAsks(S, quiet), chatAsks(S, undefined), narrowAsks(S, quiet, false)]).toEqual([
    false,
    false,
    false,
  ]);
});

test("nothing saved, and a layout from before the tabs, show Video", () => {
  const fresh = { picked: "video", chats: {}, docked: "timeline" } as const;
  expect(surfacesOf({})).toEqual(fresh);
  expect(surfacesOf({ dock: true, tab: "timeline" })).toEqual(fresh);
  expect(surfacesOf({ dock: true, tab: "review" })).toEqual(fresh);
  expect(surfacesOf({ dock: true, tab: "colour" })).toEqual({ ...fresh, docked: "colour" });
  // Only the old tabs' own names: an inherited one such as "constructor" is the default.
  expect(surfacesOf({ dock: true, tab: "constructor" })).toEqual(fresh);
});

test("what's saved now is read back, with anything that isn't it left out", () => {
  expect(surfacesOf({ picked: "chat", chats: { p1: "a", p2: 3 }, docked: "colour" })).toEqual({
    picked: "chat",
    chats: { p1: "a" },
    docked: "colour",
  });
  for (const picked of ["terminal", "constructor", 3, null]) {
    expect(surfacesOf({ picked, chats: "x" })).toMatchObject({ picked: "video" });
  }
  for (const chats of [null, 3, []]) expect(surfacesOf({ chats }).chats).toEqual({});
});

test("tabs saved while they could be opened and closed: the pick is read, a closed one is back", () => {
  const tabs = [tab("review"), chatTab("a"), chatTab("z", "p2")];
  expect(surfacesOf({ tabs, picked: "review" }).picked).toBe("review");
  // A side chat's own id: the Side chat tab, on that chat, over one kept before it.
  expect(surfacesOf({ tabs, picked: "a", chats: { p1: "b", p3: "c" } })).toMatchObject({
    picked: "chat",
    chats: { p1: "a", p3: "c" },
  });
  // Before #664 a chat's tab named its project and no chat.
  const old = surfacesOf({ tabs: [chatTab("chat:p1")], picked: "chat:p1" });
  expect([old.picked, old.chats]).toEqual(["chat", {}]);
  // Every tab closed, or an id that's in no tab, is Video; with no pick saved, the first tab.
  expect(surfacesOf({ tabs: [] }).picked).toBe("video");
  expect(surfacesOf({ tabs, picked: "gone" }).picked).toBe("video");
  expect(surfacesOf({ tabs }).picked).toBe("review");
  expect(surfacesOf({ tabs: [3, null, tab("terminal"), tab("library")] }).picked).toBe("library");
});

test("what an older dock showed", () => {
  const tabs = [tab("review")];
  // The player was in the dock, on screen: it's the tab that shows.
  expect(surfacesOf({ dock: true, docked: tab("video"), tabs, picked: "review" })).toMatchObject({
    picked: "video",
    docked: "timeline",
  });
  // Anything else gives way to what's picked, and shows where nothing was.
  for (const was of [tab("library"), chatTab("a")]) {
    const saved = { dock: true, docked: was, tabs: [tab("video")], picked: "video" };
    expect(surfacesOf(saved)).toMatchObject({ picked: "video", docked: "timeline" });
  }
  expect(surfacesOf({ dock: true, docked: chatTab("a"), tabs: [] })).toEqual({
    picked: "chat",
    chats: { p1: "a" },
    docked: "timeline",
  });
  // Shut, the dock had nothing on screen.
  expect(surfacesOf({ dock: false, docked: tab("video"), tabs, picked: "review" }).picked).toBe(
    "review",
  );
  // Colour is still the dock's, saved the old way or this one.
  for (const docked of [tab("colour"), "colour"]) {
    expect(surfacesOf({ dock: true, docked, tabs, picked: "review" })).toMatchObject({
      picked: "review",
      docked: "colour",
    });
  }
  for (const docked of ["timeline", "terminal", 3, null]) {
    expect(surfacesOf({ dock: true, docked }).docked).toBe("timeline");
  }
});
