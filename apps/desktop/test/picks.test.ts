import { expect, test } from "bun:test";
import { standIns } from "../src/picks.ts";

const env = {
  MOCKINGBIRD_SMOKE_PICKS: JSON.stringify({ folder: "/f", files: ["/a.png"], drop: ["/c.png"] }),
};

test("a normal start takes no stand-in paths, even with the variable set", () => {
  expect(standIns([".", "--screenshot", "x.png"], env)).toBeUndefined();
});

test("a smoke run answers the dialogs with the test's paths", () => {
  expect(standIns([".", "--smoke"], env)).toEqual({
    folder: "/f",
    files: ["/a.png"],
    drop: ["/c.png"],
  });
  expect(standIns([".", "--smoke"], {})).toBeUndefined();
  expect(() => standIns(["--smoke"], { MOCKINGBIRD_SMOKE_PICKS: '{"folder":1}' })).toThrow();
});
