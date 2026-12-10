import { expect, test } from "bun:test";
import type { LibraryItem } from "@mockingbird/wire";
import { CAPTION_FONTS } from "../../../packages/captions/src/fonts.ts";
import { fileOf, PINNED } from "../src/lib/fonts.ts";

test("the page's pinned families are the engine's (#463)", () => {
  expect(PINNED).toEqual([...CAPTION_FONTS]);
});

test("a pinned family is never drawn from a library file of its name (#463)", () => {
  const files = ["Inter.ttf", "anton.otf", "Inter-Bold.ttf"].map((name) => ({ name }));
  const at = (name: string) => fileOf(name, files as LibraryItem[]);
  expect(at("Inter")).toBe(-1);
  expect(at("anton")).toBe(-1);
  expect(at("Inter-Bold")).toBe(2);
  expect(at("Missing")).toBe(-1);
});
