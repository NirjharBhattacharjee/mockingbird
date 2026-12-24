import { expect, test } from "bun:test";
import type { Look, Style } from "../look.ts";
import { inOrder, ordered } from "./order.ts";

test("text that's all left to right isn't touched", () => {
  for (const s of ["How AI learns", "মেশিন কীভাবে শেখে", "मशीन कैसे सीखती है", "👍🏽 ok", ""])
    expect(inOrder(s)).toBe(s);
});

test("a line runs the way its title does, and its words stay in one piece", () => {
  expect(inOrder("قالت Luna")).toBe("\u2067قالت\u00A0Luna\u2069");
  expect(inOrder("Luna قالت")).toBe("\u2066Luna\u00A0قالت\u2069");
  // The second line of a wrapped title, that starts with the name.
  const lines = ["قالت لنا", "Luna Nova"];
  const got: string[] = [];
  const look = { title: (s: string) => void got.push(s) } as Look;
  const style: Style = { id: "x", name: "X", category: "", make: () => look };
  const { title } = ordered(style).make(null, 0, null);
  for (const [i, s] of lines.entries()) title(s, { line: [i, lines, 0.1] });
  expect(got[1]).toBe("\u2067Luna\u00A0Nova\u2069");
});
