import { describe, expect, test } from "bun:test";
import type { Project, Thread } from "@mockingbird/wire";
import { ago, byUse, hints, listed, settledOf, waitingOn } from "../src/lib/threads";

const thread = (id: string, updatedAt: number, more: Partial<Thread> = {}): Thread => ({
  id,
  project: "",
  title: id,
  agent: "claude",
  running: false,
  waiting: false,
  archived: false,
  updatedAt,
  ...more,
});
const project = (id: string, threads: Thread[], more: Partial<Project> = {}): Project => ({
  id,
  name: id,
  dir: `/Movies/${id}`,
  videos: [],
  archived: false,
  threads,
  ...more,
});
const ids = (l: { thread: Thread }[]) => l.map((x) => x.thread.id);

describe("one list of every project's threads", () => {
  const projects = [
    project("a", [
      thread("a-new", 90),
      thread("a-old", 10),
      thread("a-done", 95, { archived: true }),
    ]),
    project("b", [
      thread("b-mid", 50),
      thread("b-asks", 5, { waiting: true, running: true }),
      thread("b-side", 99, { side: true, waiting: true }),
      thread("b-done", 20, { archived: true }),
    ]),
    project("gone", [thread("gone-1", 100), thread("gone-2", 100, { archived: true })], {
      archived: true,
    }),
    project("empty", []),
  ];

  test("projects mix, the newest first", () => {
    expect(ids(listed(projects))).toEqual(["a-new", "b-mid", "a-old"]);
  });

  test("the ones that wait for the user are on their own, whichever project they're in", () => {
    expect(ids(waitingOn(projects))).toEqual(["b-asks"]);
  });

  test("every row knows its project", () => {
    expect(listed(projects).map((l) => l.project.id)).toEqual(["a", "b", "a"]);
  });

  test("one project's alone, in the same order", () => {
    expect(ids(listed(projects, "a"))).toEqual(["a-new", "a-old"]);
    expect(listed(projects, "empty")).toEqual([]);
    expect(listed(projects, "gone")).toEqual([]);
  });

  test("settled ones are in a list of their own, the newest first", () => {
    expect(ids(settledOf(projects))).toEqual(["a-done", "b-done"]);
  });

  test("every thread is in exactly one of the lists", () => {
    const all = projects
      .filter((p) => !p.archived)
      .flatMap((p) => p.threads)
      .filter((t) => !t.side);
    const shown = [waitingOn(projects), listed(projects), settledOf(projects)].flatMap(ids);
    expect(shown.toSorted()).toEqual(all.map((t) => t.id).toSorted());
  });

  test("the order is the same however the threads come in", () => {
    const tied = [thread("x", 7), thread("y", 7), thread("z", 7)];
    const orders = [tied, tied.toReversed(), [tied[1], tied[2], tied[0]] as Thread[]];
    for (const o of orders) {
      expect(ids(listed([project("p", o)]))).toEqual(["x", "y", "z"]);
      expect(ids(listed(o.map((t) => project(`p-${t.id}`, [t]))))).toEqual(["x", "y", "z"]);
    }
  });

  test("the projects to pick from go by when they were last used", () => {
    expect(byUse(projects).map((p) => p.id)).toEqual(["b", "a", "empty"]);
  });
});

describe("two projects with one name", () => {
  const named = (id: string, name: string, dir: string, archived = false) =>
    project(id, [], { name, dir, archived });

  test("are told apart by their folder, whatever the case", () => {
    const two = [
      named("1", "youtube", "/Users/me/repos/youtube"),
      named("2", "Youtube", "/Users/me/Movies/mockingbird/Youtube"),
      named("3", "Podcast", "/Users/me/Movies/Podcast"),
    ];
    expect([...hints(two)]).toEqual([
      ["1", "repos"],
      ["2", "mockingbird"],
    ]);
  });

  test("a folder with a name of its own says it best", () => {
    const two = [
      named("1", "Trip", "/Movies/Trip"),
      named("2", "Trip", "/Movies/Summer in Lisbon"),
    ];
    expect([...hints(two)]).toEqual([
      ["1", "Trip"],
      ["2", "Summer in Lisbon"],
    ]);
  });

  test("three of them, and two in folders of the same name", () => {
    const three = [
      named("1", "Trip", "/Volumes/Red/Edits/Trip"),
      named("2", "Trip", "/Volumes/Blue/Edits/Trip"),
      named("3", "Trip", "/Movies/Lisbon"),
    ];
    expect([...hints(three).values()]).toEqual(["Red", "Blue", "Lisbon"]);
  });

  test("on Windows, and with a folder that says nothing", () => {
    const two = [named("1", "Trip", "C:\\Videos\\Trip"), named("2", "trip", "D:\\Old\\trip")];
    expect([...hints(two).values()]).toEqual(["Videos", "Old"]);
    expect(hints([named("1", "Trip", ""), named("2", "Trip", "")]).size).toBe(0);
  });

  test("an archived one isn't in the list, so it takes no telling apart", () => {
    expect(hints([named("1", "Trip", "/a/Trip"), named("2", "Trip", "/b/Trip", true)]).size).toBe(
      0,
    );
  });
});

test("how long ago, at each edge", () => {
  const minute = 60_000;
  const day = 1440 * minute;
  const now = 2_000_000_000_000;
  for (const [past, short, words] of [
    [0, "now", "just now"],
    [minute - 1, "now", "just now"],
    [minute, "1m", "1 minute ago"],
    [60 * minute - 1, "59m", "59 minutes ago"],
    [60 * minute, "1h", "1 hour ago"],
    [day - 1, "23h", "23 hours ago"],
    [day, "1d", "1 day ago"],
    [30 * day - 1, "29d", "29 days ago"],
    [30 * day, "1mo", "1 month ago"],
    [365 * day, "1y", "1 year ago"],
    [-5 * day, "now", "just now"],
    [Number.NaN, "now", "just now"],
  ] as const) {
    expect(ago(now - past, now)).toEqual({ short, words });
  }
});
