import { expect, test } from "bun:test";
import type { ServerMessage, Timeline } from "@mockingbird/wire";
import { kindOf } from "@mockingbird/wire";
import { fake } from "../src/dev/fake.ts";
import {
  addingTo,
  dropped,
  follow,
  GROUPS,
  groupsOf,
  importOf,
  length,
  outcome,
  setImport,
  size,
  viewing,
} from "../src/lib/library.ts";

test("a size reads as a person would say it", () => {
  expect(size(0)).toBe("1 KB");
  expect(size(8)).toBe("1 KB");
  expect(size(84_000)).toBe("84 KB");
  expect(size(999_600)).toBe("1.0 MB");
  expect(size(1_250_000)).toBe("1.3 MB");
  expect(size(15_400_000)).toBe("15 MB");
  expect(size(4.2e9)).toBe("4.2 GB");
  expect(size(3e15)).toBe("3000 TB");
});

test("only a file that didn't simply come in gets a sentence", () => {
  expect(
    outcome([
      { file: "/a/take.mov", kind: "footage", name: "take.mov" },
      { file: "/a/notes.txt", error: "mockingbird can't use notes.txt." },
      { file: "/a/logo.png", kind: "pictures", name: "logo.png", already: true },
    ]),
  ).toEqual({
    refused: ["mockingbird can't use notes.txt."],
    already: ["logo.png was already in the library."],
  });
  expect(outcome([])).toEqual({ refused: [], already: [] });
});

test("a file that came in under another name says so (#409)", () => {
  expect(
    outcome([
      { file: "/a/talk.mp4", kind: "footage", name: "talk-2.mp4", asked: "talk.mp4" },
      { file: "/u/hidden.mp4", kind: "footage", name: "hidden.mp4", asked: ".hidden.mp4" },
      { file: "/a/logo.png", kind: "pictures", name: "logo.png", asked: "logo.png" },
    ]),
  ).toEqual({
    refused: [],
    already: ["talk.mp4 was added as talk-2.mp4.", ".hidden.mp4 was added as hidden.mp4."],
  });
});

test("a length reads as a clock (#409)", () => {
  expect(length(0.4)).toBe("0:00");
  expect(length(7)).toBe("0:07");
  expect(length(59.6)).toBe("1:00");
  expect(length(750)).toBe("12:30");
  expect(length(3723)).toBe("1:02:03");
});

test("a file's kind comes from its ending, as the server reads it", () => {
  expect(kindOf("/a/Take.MOV")).toBe("footage");
  expect(kindOf("C:\\clips\\song.mp3")).toBe("music");
  expect(kindOf("logo.png")).toBe("pictures");
  expect(kindOf("Inter.woff2")).toBe("fonts");
  expect(kindOf(".mp4")).toBeUndefined(); // a hidden file with no ending
  expect(kindOf("/a/.mp4")).toBeUndefined();
  expect(kindOf("notes.txt")).toBeUndefined();
  expect(kindOf("mp4")).toBeUndefined();
});

test("the fake library removes and renames, and keeps a file a video uses", async () => {
  const t = fake({ delay: 1 });
  await expect(
    t.changeFile("p1", "remove", { kind: "footage", name: "interview.mov" }),
  ).rejects.toThrow("interview.mov can't be removed while Interview uses it.");
  await t.changeFile("p1", "rename", { kind: "pictures", name: "logo.png", to: "mark" });
  await t.changeFile("p1", "remove", { kind: "music", name: "soft piano.mp3" });
  const names = (await t.library("p1")).items.map((i) => i.name);
  expect(names).toContain("mark.png");
  expect(names).not.toContain("logo.png");
  expect(names).not.toContain("soft piano.mp3");
  expect(names).toContain("interview.mov");
});

test("the groups are footage, pictures, music and fonts, each with a line for when it's empty", () => {
  const groups = Object.values(GROUPS);
  expect(groups.map((g) => g.title)).toEqual(["Footage", "Pictures", "Music", "Fonts"]);
  for (const g of groups) expect(g.empty).toMatch(/ go(es)? here\.$/);
});

test("a search finds files by name in any case and spelling of an accent, and drops empty groups", async () => {
  const l = await fake({ delay: 1 }).library("p1");
  const names = (q: string) => groupsOf(l, q).map((g) => [g.key, ...g.files.map((f) => f.name)]);
  expect(groupsOf(l, " ").length).toBe(5);
  expect(names("PIANO")).toEqual([["music", "soft piano.mp3"]]);
  expect(names("undefined")).toEqual([]);
  // A finished video by the thread it's from.
  expect(names("instagram")).toEqual([["finished", "Interview"]]);
  const cafe = l.items.find((i) => i.kind === "pictures");
  if (cafe) cafe.name = "cafe\u0301.png"; // as a Mac's disk writes it
  expect(names("caf\u00e9").length).toBe(1);
});

test("the picked file is followed through a rename, let go when removed here, and gone otherwise", async () => {
  const l = await fake({ delay: 1 }).library("p1");
  const before = groupsOf(l).flatMap((g) => g.files.map((f) => f.key));
  const key = "pictures/logo.png";
  expect(follow(undefined, l)).toBeUndefined();
  expect(follow({ key, gone: true }, l)).toEqual({ key });
  const logo = l.items.find((i) => i.name === "logo.png");
  if (logo) logo.name = "mark.png";
  // Another file came in meanwhile, and the server kept the ending.
  l.items.unshift({ kind: "pictures", name: "beach.png", bytes: 1, at: 1, url: "" });
  expect(follow({ key }, l, { key, to: "mark", before })).toEqual({ key: "pictures/mark.png" });
  expect(follow({ key }, l, { key, before })).toBeUndefined();
  expect(follow({ key }, l)).toEqual({ key, gone: true });
  expect(follow({ key }, l, { key: "music/x.mp3", before })).toEqual({ key, gone: true });
});

test("the fake library takes files in by kind, refuses by name, and tells the page", async () => {
  const t = fake({ delay: 1 });
  const got: ServerMessage[] = [];
  t.subscribe((m) => got.push(m));
  const before = await t.library("p1");
  expect(new Set(before.items.map((i) => i.kind))).toEqual(
    new Set(["footage", "pictures", "music", "fonts"]),
  );
  expect(before.finished.length).toBe(2);
  expect((await t.library("p2")).items).toEqual([]);

  const added = await t.addFiles("p2", ["/uploads/beach.mp4", "/uploads/notes.txt"]);
  expect(added).toEqual([
    { file: "/uploads/beach.mp4", kind: "footage", name: "beach.mp4" },
    {
      file: "/uploads/notes.txt",
      error: "mockingbird can't use notes.txt. It takes video, sound, pictures and fonts.",
    },
  ]);
  expect((await t.library("p2")).items.map((i) => i.name)).toEqual(["beach.mp4"]);
  await Bun.sleep(10);
  expect(got.filter((m) => m.type === "library")).toEqual([{ type: "library", project: "p2" }]);

  expect(await t.addFiles("p2", ["/elsewhere/beach.mp4"])).toEqual([
    { file: "/elsewhere/beach.mp4", kind: "footage", name: "beach.mp4", already: true },
  ]);
  await Bun.sleep(10);
  expect(got.filter((m) => m.type === "library").length).toBe(1);
  // The other project's library is its own.
  expect((await t.library("p1")).items.length).toBe(before.items.length);
});

test("footage goes on the video the timeline shows, or a new one named after the project (#407)", () => {
  const tl = (name: string, clips = 1) =>
    ({ name, clips: Array(clips).fill({}) }) as unknown as Timeline;
  expect(addingTo({ timelines: [], outputs: [] }, "Lisbon")).toBe("Lisbon");
  expect(addingTo({ timelines: [tl("A", 0), tl("B")], outputs: [] }, "Lisbon")).toBe("B");
  const out = { name: "a.mp4", url: "", at: 1, bytes: 1, draft: true, video: "A" };
  expect(addingTo({ timelines: [tl("A", 0), tl("B")], outputs: [out] }, "Lisbon")).toBe("A");
  // The one the timeline shows now, picked in its menu since (#460), if it's still there.
  expect(addingTo({ timelines: [tl("A"), tl("B", 0)], outputs: [out] }, "Lisbon", "B")).toBe("B");
  expect(addingTo({ timelines: [tl("A")], outputs: [out] }, "Lisbon", "gone")).toBe("A");
});

test("a drop's folders are told apart from its files, and none is read as a file (#559)", () => {
  const item = (name: string, isDirectory: boolean | undefined, kind = "file") => ({
    kind,
    getAsFile: () => new File([""], name),
    webkitGetAsEntry: () => (isDirectory === undefined ? null : { isDirectory, name }),
  });
  const data = {
    items: [
      item("take.mov", false),
      item("clips", true),
      item("made.png", undefined),
      item("a line of text", undefined, "string"),
    ],
  } as unknown as DataTransfer;
  const { files, folders } = dropped(data);
  expect(files.map((f) => f.name)).toEqual(["take.mov", "made.png"]);
  expect(folders).toEqual(["clips"]);
});

test("a finished import's results go once no Library view of the project is mounted (#693)", async () => {
  const failed = { file: "notes.txt", error: "no" };
  // Kept while a view is mounted, even when the import is over.
  const unmount = viewing("imp");
  setImport("imp", () => ({ busy: { done: 0, total: 1 }, results: [failed] }));
  setImport("imp", (i) => ({ ...i, busy: undefined }));
  expect(importOf("imp").results).toEqual([failed]);
  // A view that moves (one goes, another comes in the same commit) keeps them.
  const moved = viewing("imp");
  unmount();
  await Bun.sleep(5);
  expect(importOf("imp").results).toEqual([failed]);
  // Gone with the last view.
  moved();
  await Bun.sleep(5);
  expect(importOf("imp").results).toEqual([]);

  // Kept while busy with no view, and gone when the import finishes.
  setImport("imp", () => ({ busy: { done: 0, total: 1 }, results: [failed] }));
  expect(importOf("imp").results).toEqual([failed]);
  setImport("imp", (i) => ({ ...i, busy: undefined }));
  expect(importOf("imp").results).toEqual([]);
});
