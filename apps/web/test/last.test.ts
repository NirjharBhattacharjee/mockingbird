import { expect, test } from "bun:test";
import type { Project, Thread } from "@mockingbird/wire";
import { lastUsed } from "../src/lib/last";

const thread = (id: string, updatedAt: number, archived = false): Thread => ({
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
