import { expect, test } from "bun:test";
import { tempo } from "@mockingbird/audio";
import { moving, seekClips, timeline } from "../src/render/camera.ts";

test("each clip is its own input, opened at its start and read for its length", () => {
  expect(
    seekClips("/v.mp4", [
      { from: 1, to: 2.5 },
      { from: 10, to: 12 },
    ]),
  ).toEqual([
    "-hwaccel",
    "auto",
    "-ss",
    "1",
    "-t",
    "1.5",
    "-i",
    "/v.mp4",
    "-hwaccel",
    "auto",
    "-ss",
    "10",
    "-t",
    "2",
    "-i",
    "/v.mp4",
  ]);
});

test("speed and transitions set where each clip starts and how long the cut is", () => {
  expect(
    timeline([
      { from: 0, to: 4 },
      { from: 10, to: 18, speed: 2, transition: { type: "fade", duration: 0.5 } },
      { from: 0, to: 1, speed: 0.5 },
    ]),
  ).toEqual({ starts: [0, 3.5, 7.5], length: 9.5 });
  // atempo takes 0.5-2 a step.
  expect(tempo(2)).toBe("atempo=2");
  expect(tempo(4)).toBe("atempo=2,atempo=2");
  expect(tempo(0.25)).toBe("atempo=0.5,atempo=0.5");
  expect(tempo(1.5)).toBe("atempo=1.5");
});

test("moves frame each frame with perspective, eased between them", () => {
  const filter = moving(
    { from: 0, to: 4, zoom: 1, moves: [{ at: 2, zoom: 1.5, focus: { x: 0.3, y: 0.5 } }] },
    "1080x1920",
    30,
  );
  expect(filter).toStartWith("perspective=x0='clip(if(lt((in/30),2),(0.5+-0.2*");
  expect(filter).toContain("(min(W,H*9/16)/if(lt((in/30),2),(1+0.5*(clip(((in/30)-0)/2,0,1)*");
  expect(filter).toEndWith(":interpolation=linear:eval=frame,scale=1080:1920,setsar=1");
});
