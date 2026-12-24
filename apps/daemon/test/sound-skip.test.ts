import { expect, test } from "bun:test";
import { mixGraph } from "../src/render/mix.ts";

test("a sound a start trim skipped into is read from that far into its file (#612)", () => {
  const sound = { at: 0, skip: 3, volume: 1, loop: true, duck: false };
  expect(mixGraph([sound], { speech: false, length: 4, first: 1 })[0]).toBe(
    "[1:a:0]atrim=start=3,asetpts=PTS-STARTPTS,atrim=duration=4,adelay=0:all=1,asetpts=N/SR/TB,volume=1[m0]",
  );
});
