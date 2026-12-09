import { expect, test } from "bun:test";
import { nameHint } from "../src/lib/names.ts";

test("a name a folder can't have as it is says what it will be (#412)", () => {
  expect(nameHint("Summer trip")).toBeUndefined();
  expect(nameHint("a/b\\c:d*e?f Trip")).toStartWith("It will be called a b c d e f Trip.");
  expect(nameHint("..Trip.")).toStartWith("It will be called Trip.");
  // Nothing left of it: the server says to give a name.
  expect(nameHint("///")).toBeUndefined();
});
