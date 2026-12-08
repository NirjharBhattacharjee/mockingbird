import { expect, test } from "bun:test";
import { posix, win32 } from "node:path";
import { threadOf } from "../src/project/thread.ts";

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
