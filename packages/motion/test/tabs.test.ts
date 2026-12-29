import { expect, test } from "bun:test";
import { tabsFor } from "../src/tabs.ts";

const GB = 1024 ** 3;
const hd = { width: 1080, height: 1920, video: true };
const uhd = { width: 2160, height: 3840, video: true };

test("tabs follow the picture's size and the memory a draw may take (#1357)", () => {
  // A 1080p graphic keeps all eight, on a computer with 16 GB or 8 GB.
  expect(tabsFor(hd, 4 * GB, 8)).toBe(8);
  expect(tabsFor(hd, (8 * GB) / 3, 8)).toBe(8);
  // 9 s of 4K over a video took 4.5 GB in five tabs.
  expect(tabsFor(uhd, 4 * GB, 8)).toBe(4);
  expect(tabsFor(uhd, (8 * GB) / 3, 8)).toBe(1);
  // With no video there's none to decode, and transparency takes a bigger encoder.
  expect(tabsFor({ ...uhd, video: false }, 4 * GB, 8)).toBe(6);
  expect(tabsFor({ ...uhd, video: false, alpha: true }, 4 * GB, 8)).toBe(5);
});

test("a page drawn on the GPU gets fewer, and always one", () => {
  expect(tabsFor({ ...hd, gpu: true }, 4 * GB, 8)).toBe(4);
  expect(tabsFor({ ...uhd, gpu: true }, 4 * GB, 8)).toBe(1);
  expect(tabsFor({ ...uhd, gpu: true }, 1, 8)).toBe(1);
});

test("never more tabs than cores, and a limit when none is given", () => {
  expect(tabsFor(hd, 4 * GB, 2)).toBe(2);
  expect(tabsFor(uhd, undefined, 8)).toBe(1);
});
