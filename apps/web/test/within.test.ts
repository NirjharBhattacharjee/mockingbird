import { expect, test } from "bun:test";
import { within } from "../src/lib/utils.ts";

test("a file is inside a folder only past its separator (#439)", () => {
  expect(within("/u/film", "/u/film/footage/a.mp4")).toBe(true);
  expect(within("/u/film", "/u/film-old/a.mp4")).toBe(false);
  expect(within("/u/film/", "/u/film/a.mp4")).toBe(true);
  expect(within("C:\\u\\film", "C:\\u\\film\\a.mp4")).toBe(true);
  expect(within("C:\\u\\film", "C:\\u\\film2\\a.mp4")).toBe(false);
});
