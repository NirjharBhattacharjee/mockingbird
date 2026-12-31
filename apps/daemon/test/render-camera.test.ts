import { expect, test } from "bun:test";
import { tempo } from "@mockingbird/audio";
import { moving, onFrames, seekClips, timeline } from "../src/render/camera.ts";
import type { Clip } from "../src/render/types.ts";

test("each clip is its own input, opened 0.1 s before its start for its sound (#1215)", () => {
  expect(
    seekClips("/v.mp4", [
      { from: 1, to: 2.5 },
      { from: 10, to: 12 },
    ]),
  ).toEqual([
    "-hwaccel",
    "auto",
    "-ss",
    "0.9",
    "-t",
    "1.6",
    "-i",
    "/v.mp4",
    "-hwaccel",
    "auto",
    "-ss",
    "9.9",
    "-t",
    "2.1",
    "-i",
    "/v.mp4",
  ]);
});

test("a clip the hardware decodes is opened with two decoder threads (#1404)", () => {
  const clips = [
    { from: 0, to: 2, hardware: true },
    { from: 0, to: 2 },
  ];
  expect(seekClips("/v.mp4", clips)).toEqual([
    ...["-hwaccel", "auto", "-threads", "2", "-t", "2", "-i", "/v.mp4"],
    ...["-hwaccel", "auto", "-t", "2", "-i", "/v.mp4"],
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
  expect(tempo(0.25)).toBe("aresample=48000,atempo=0.5,atempo=0.5");
  expect(tempo(1.5)).toBe("atempo=1.5");
});

test("moves frame each frame with perspective, eased between them", () => {
  const filter = moving(
    { from: 0, to: 4, zoom: 1, moves: [{ at: 2, zoom: 1.5, focus: { x: 0.3, y: 0.5 } }] },
    "1080x1920",
    30,
  );
  expect(filter).toStartWith("perspective=x0='clip(if(lt(((in-1)/30),2),(0.5+-0.2*");
  expect(filter).toContain(
    "(min(W,H*9/16)/if(lt(((in-1)/30),2),(1+0.5*(clip((((in-1)/30)-0)/2,0,1)*",
  );
  expect(filter).toEndWith(":interpolation=linear:eval=frame,scale=1080:1920,setsar=1");
});

test("a move's first frame gets its start framing: `in` counts from 1 (#789)", () => {
  expect(moving({ from: 0, to: 4, moves: [{ at: 2, zoom: 2 }] }, "1080x1920", 30, 0.5)).toContain(
    "((in-1)/30+0.5)",
  );
});

test.skipIf(!Bun.which("ffmpeg"))(
  "a move's first frame is the start framing in ffmpeg (#789)",
  () => {
    // Through ffmpeg: frame 0 of a move that starts at once is the still framing's, frame 1 is not.
    const hash = (clip: Clip, n: number) =>
      Bun.spawnSync([
        ...["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=30"],
        ...["-vf", moving(clip, "320x180", 30), "-frames:v", String(n + 1), "-f", "framemd5", "-"],
      ])
        .stdout.toString()
        .trim()
        .split("\n")
        .pop()
        ?.split(",")
        .pop();
    const still: Clip = { from: 0, to: 4 };
    const move: Clip = { from: 0, to: 4, moves: [{ at: 0.1, zoom: 3 }] };
    expect(hash(move, 0)).toBe(hash(still, 0));
    expect(hash(move, 1)).not.toBe(hash(still, 1));
  },
);

test("a layer covers whole frames, its edges half way between them (#835), each at its nearest (#837)", () => {
  const frames = (start: number, end: number, fps: number) => {
    const on = onFrames({ start, end }, fps);
    // Doing it again, or a few milliseconds of drift, changes nothing.
    expect(onFrames(on, fps)).toEqual(on);
    return [on.start * fps + 0.5, on.end * fps + 0.5].map((n) => Number(n.toFixed(6)));
  };
  for (const fps of [24, 25, 30000 / 1001, 30, 60]) {
    expect(frames(67 / fps, 97 / fps, fps)).toEqual([67, 97]);
    // A project's times are rounded to the millisecond, up as often as down.
    const ms = (t: number) => Math.round(t * 1000) / 1000;
    expect(frames(ms(2 / fps), ms(1801 / fps), fps)).toEqual([2, 1801]);
    // Off a frame, each edge goes to the nearest, as a cut does.
    expect(frames(10.3 / fps, 20.6 / fps, fps)).toEqual([10, 21]);
  }
});
