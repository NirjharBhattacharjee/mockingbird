import { expect, test } from "bun:test";
import { nameHint } from "../src/lib/names.ts";

test("a name a folder can't have as it is says what it will be (#412)", () => {
  expect(nameHint("Summer trip")).toBeUndefined();
  expect(nameHint("a/b\\c:d*e?f Trip")).toStartWith("It will be called a b c d e f Trip.");
  expect(nameHint("..Trip.")).toStartWith("It will be called Trip.");
  // Only spaces or control characters were tidied: no list of refused characters.
  expect(nameHint("Summer  trip")).toBe("It will be called Summer trip.");
  expect(nameHint("Summer\u0001trip")).toBe("It will be called Summer trip.");
  // Nothing left of it: the server says to give a name.
  expect(nameHint("///")).toBeUndefined();
});
