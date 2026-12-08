import { expect, test } from "bun:test";
import { tmpdir } from "node:os";
import { join, posix, win32 } from "node:path";
import { renderInThread, threadOf } from "../src/project/thread.ts";

// Windows paths are checked with path.win32 so every OS runs them (#399).
const win = { MOCKINGBIRD_HOME: "C:\\Users\\me\\AppData\\Local\\Temp\\mb\\home" };
const nix = { MOCKINGBIRD_HOME: "/tmp/mb/home" };

test("a project outside any thread isn't in one, on another drive too", () => {
  expect(threadOf(win, "D:\\a\\mockingbird\\mockingbird", win32)).toBeUndefined();
  expect(threadOf(win, "C:\\Users\\me\\AppData\\Local\\Temp\\mb-bed", win32)).toBeUndefined();
  expect(threadOf(nix, "/tmp/mb-bed", posix)).toBeUndefined();
});

test("a folder named threads that isn't <home>/threads isn't a thread", () => {
  expect(threadOf(win, "D:\\work\\threads\\show\\one", win32)).toBeUndefined();
  expect(
    threadOf(win, "C:\\Users\\me\\AppData\\Local\\Temp\\mb\\threads\\show\\one", win32),
  ).toBeUndefined();
  expect(threadOf(nix, "/work/threads/show/one", posix)).toBeUndefined();
  expect(threadOf(nix, "/tmp/mb/home/threads/show", posix)).toBeUndefined();
});

test("a real thread folder, or a folder inside one, is the thread", () => {
  const home = win.MOCKINGBIRD_HOME;
  expect(threadOf(win, `${home}\\threads\\show\\one\\videos`, win32)).toBe(
    `${home}\\threads\\show\\one`,
  );
  expect(threadOf(nix, "/tmp/mb/home/threads/show/one", posix)).toBe(
    "/tmp/mb/home/threads/show/one",
  );
  expect(threadOf({ ...nix, MOCKINGBIRD_THREAD: "/t" }, "/elsewhere", posix)).toBe("/t");
});

test("a folder whose name starts with .. is inside the thread, the folder above isn't", () => {
  expect(threadOf(nix, "/tmp/mb/home/threads/show/..drafts", posix)).toBe(
    "/tmp/mb/home/threads/show/..drafts",
  );
  const thread = join(tmpdir(), "mb-no-such-folder", "thread");
  const before = process.env.MOCKINGBIRD_THREAD;
  process.env.MOCKINGBIRD_THREAD = thread;
  try {
    const project = join(thread, "..drafts", "project.json");
    expect(() => renderInThread(project, join(thread, "..cut.mp4"))).not.toThrow();
    expect(() => renderInThread(join(thread, "..", "project.json"), undefined)).toThrow();
    expect(() => renderInThread(project, join(thread, ".."))).toThrow();
  } finally {
    if (before === undefined) delete process.env.MOCKINGBIRD_THREAD;
    else process.env.MOCKINGBIRD_THREAD = before;
  }
});
