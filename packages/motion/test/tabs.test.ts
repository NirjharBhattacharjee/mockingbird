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
  expect(tabsFor({ ...uhd, video: false, alpha: true }, 4 * GB, 8)).toBe(4);
  expect(tabsFor({ ...uhd, video: false, alpha: true }, (8 * GB) / 3, 8)).toBe(1);
});

test("a draw never gets the tabs that were measured to take more than it may, in MB", () => {
  const still = { ...uhd, video: false };
  for (const [load, tabs, took] of [
    [hd, 4, 1350],
    [hd, 8, 2032],
    [uhd, 2, 2992],
    [uhd, 4, 3851],
    [uhd, 5, 4166],
    [still, 2, 2150],
    [still, 4, 2851],
    [still, 8, 4319],
    [{ ...still, alpha: true }, 2, 3025],
    [{ ...still, alpha: true }, 5, 4080],
    [{ ...hd, gpu: true }, 2, 1731],
    [{ ...hd, gpu: true }, 4, 2566],
  ] as const) {
    expect([took, tabsFor(load, (took - 1) * 1e6, 8) < tabs]).toEqual([took, true]);
  }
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
