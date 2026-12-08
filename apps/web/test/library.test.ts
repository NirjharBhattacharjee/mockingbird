import { expect, test } from "bun:test";
import type { ServerMessage } from "@mockingbird/wire";
import { fake } from "../src/dev/fake.ts";
import { GROUPS, outcome, size } from "../src/lib/library.ts";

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

test("the groups are footage, pictures, music and fonts, each with a line for when it's empty", () => {
  const groups = Object.values(GROUPS);
  expect(groups.map((g) => g.title)).toEqual(["Footage", "Pictures", "Music", "Fonts"]);
  for (const g of groups) expect(g.empty).toMatch(/ go(es)? here\.$/);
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
