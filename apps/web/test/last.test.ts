import { expect, test } from "bun:test";
import type { Project, Thread } from "@mockingbird/wire";
import { lastUsed } from "../src/lib/last";

const thread = (id: string, updatedAt: number, archived = false, openedAt?: number): Thread => ({
  ...(openedAt !== undefined && { openedAt }),
  id,
  project: "p",
  title: id,
  agent: "claude",
  running: false,
  waiting: false,
  archived,
  updatedAt,
});
const project = (id: string, threads: Thread[], archived = false): Project => ({
  id,
  name: id,
  dir: `/${id}`,
  videos: [],
  archived,
  threads,
});

test("a new window opens the open conversation used last (#410)", () => {
  expect(lastUsed([])).toBeUndefined();
  expect(
    lastUsed([
      project("a", [thread("old", 1), thread("settled", 9, true)]),
      project("b", [thread("new", 5)]),
      project("gone", [thread("archived", 10)], true),
    ]),
  ).toBe("new");
  expect(lastUsed([project("a", [thread("settled", 9, true)])])).toBeUndefined();
});

test("the conversation opened last wins over one an agent moved since", () => {
  expect(
    lastUsed([
      project("a", [thread("busy", 50, false, 1), thread("read", 2, false, 3)]),
      project("b", [thread("never", 99)]),
    ]),
  ).toBe("read");
});

test("a project's side chat is never what a new window opens (#540)", () => {
  const side = { ...thread("side", 9, false, 9), side: true as const };
  expect(lastUsed([project("a", [thread("main", 1), side])])).toBe("main");
  expect(lastUsed([project("a", [side])])).toBeUndefined();
});
