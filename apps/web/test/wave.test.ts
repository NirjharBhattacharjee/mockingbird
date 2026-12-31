import { afterEach, expect, jest, test } from "bun:test";
import type { Bar } from "@mockingbird/wire";
import { fakeWave, waveOf } from "../src/dev/fake-wave.ts";
import { gainOf, loudest, stretchOf, tall, waveAt } from "../src/lib/wave.ts";

afterEach(() => void jest.useRealTimers());

test("bars of one file share a fetch, two files are fetched at a time, and a failed one is asked for again later", async () => {
  jest.useFakeTimers();
  const calls: string[] = [];
  const answers = new Map<string, PromiseWithResolvers<Uint8Array>>();
  const wave = (address: string) => {
    calls.push(address);
    const answer = Promise.withResolvers<Uint8Array>();
    answers.set(address, answer);
    return answer.promise;
  };
  const a = waveAt({ wave }, "a");
  expect(waveAt({ wave }, "a")).toBe(a);
  const b = waveAt({ wave }, "b");
  const c = waveAt({ wave }, "c");
  expect(calls).toEqual(["a", "b"]);

  answers.get("a")?.reject(new Error("gone"));
  expect((await a).wave).toHaveLength(0);
  expect(calls).toEqual(["a", "b", "c"]);
  // Not at once, or a file that's gone would be asked for at every change.
  expect(waveAt({ wave }, "a")).toBe(a);
  jest.advanceTimersByTime(30_000);
  const again = waveAt({ wave }, "a");
  expect(again).not.toBe(a);

  answers.get("b")?.resolve(new Uint8Array([51]));
  expect(await b).toEqual({ address: "b", wave: new Uint8Array([51]), gain: 10 });
  answers.get("c")?.resolve(new Uint8Array());
  expect((await c).wave).toHaveLength(0);
  answers.get("a")?.resolve(new Uint8Array([255]));
  expect((await again).gain).toBe(1);
  expect(calls).toEqual(["a", "b", "c", "a"]);
});

test("one nobody waits for any more isn't fetched, unless it's asked for again first", async () => {
  const calls: string[] = [];
  const answers: ((wave: Uint8Array) => void)[] = [];
  const wave = (address: string) => {
    calls.push(address);
    return new Promise<Uint8Array>((ok) => answers.push(ok));
  };
  const [first, next] = [new AbortController(), new AbortController()];
  const busy = ["one", "two"].map((a) => waveAt({ wave }, a, first.signal));
  const left = waveAt({ wave }, "left", first.signal);
  waveAt({ wave }, "both", first.signal);
  const both = waveAt({ wave }, "both", next.signal);
  first.abort();
  const wanted = waveAt({ wave }, "wanted", next.signal);
  for (const answer of answers.splice(0)) answer(new Uint8Array([1]));
  await Promise.all(busy);
  expect((await left).wave).toHaveLength(0);
  expect(calls).toEqual(["one", "two", "both", "wanted"]);
  for (const answer of answers.splice(0)) answer(new Uint8Array([1]));
  await Promise.all([both, wanted]);
  // Not kept as one that failed is.
  waveAt({ wave }, "left", next.signal);
  expect(calls.at(-1)).toBe("left");
  answers.pop()?.(new Uint8Array([1]));
});

test("past 24 MB, the waves used longest ago are let go of", async () => {
  const calls: string[] = [];
  const wave = async (address: string) => {
    calls.push(address);
    return new Uint8Array(10 * 1024 * 1024);
  };
  const ask = (a: string) => waveAt({ wave }, a);
  await ask("m1");
  await ask("m2");
  await ask("m1");
  await ask("m3");
  await ask("m1");
  expect(calls).toEqual(["m1", "m2", "m3"]);
  await ask("m2");
  expect(calls).toEqual(["m1", "m2", "m3", "m2"]);
});

test("a quiet recording is turned up by how loud it stays, and a silent room only so far", () => {
  // A level is a peak's square root: 102 is 0.16 of full scale.
  const quiet = new Uint8Array(6000).fill(14);
  quiet.fill(102, 1000, 3000);
  expect(gainOf(quiet)).toBeCloseTo(6.25);
  // A clap is as loud as can be, but not for long.
  quiet.fill(255, 4000, 4010);
  expect(gainOf(quiet)).toBeCloseTo(6.25);
  expect(gainOf(new Uint8Array(6000).fill(255))).toBe(1);
  const room = new Uint8Array(6000).fill(14);
  expect(tall(14, gainOf(room))).toBeLessThan(0.15);
  expect(gainOf(new Uint8Array(6000))).toBe(10);
});

test("a volume scales the height by its square root, up to half as much again, and never past the lane", () => {
  expect(tall(128, 1, 0.25)).toBeCloseTo(tall(128, 1) / 2);
  expect(tall(128, 1, 9)).toBeCloseTo(tall(128, 1) * 1.5);
  expect(tall(255, 1, 9)).toBe(1);
  expect(tall(255, 1, 0)).toBe(0);
});

test("the loudest in a stretch is found, between buckets it's a line, and only a loop goes past the end", () => {
  const wave = new Uint8Array([0, 10, 200, 30]);
  expect(loudest(wave, 0, 4)).toBe(200);
  expect(loudest(wave, 0, 2)).toBe(10);
  expect(loudest(wave, 1.9, 2.9)).toBe(200);
  expect(loudest(wave, 1.95, 2.05)).toBeCloseTo(105);
  expect(loudest(wave, 4, 9)).toBe(0);
  expect(loudest(wave, 4, 6, true)).toBe(10);
  expect(loudest(wave, 5, 9, true)).toBe(200);
  expect(loudest(new Uint8Array(), 0, 5, true)).toBe(0);
});

test("a bar's stretch is where it's heard, at its speed, cut to fit the video", () => {
  const bar: Bar = {
    id: "a",
    start: 10,
    length: 5,
    label: "",
    from: 30,
    to: 40,
    speed: 2,
    skip: 7,
  };
  const tl = { length: 60 };
  expect(stretchOf(bar, "voice", tl)).toEqual({ start: 10, length: 5, from: 30, speed: 2 });
  const heard = { start: 8, length: 6, from: 26 };
  expect(stretchOf({ ...bar, heard }, "voice", tl)).toEqual({ ...heard, speed: 2 });
  // A sound's `from` is where it's put, not where in its file it starts.
  expect(stretchOf(bar, "sound", tl)).toEqual({ start: 10, length: 5, from: 7, speed: 1 });
  expect(stretchOf({ ...bar, start: -1 }, "voice", { length: 3 })).toEqual({
    start: 0,
    length: 3,
    from: 32,
    speed: 2,
  });
});

test("the fake's sounds are the same each time, with pauses in the talking", async () => {
  const talk = await fakeWave(waveOf("a.mov"));
  expect(talk).toEqual(await fakeWave(waveOf("a.mov")));
  expect(talk).not.toEqual(await fakeWave(waveOf("b.mov")));
  const quiet = talk.filter((v) => v < 36).length / talk.length;
  expect(quiet).toBeGreaterThan(0.15);
  expect(quiet).toBeLessThan(0.6);
  expect(await fakeWave(waveOf("a", true))).toHaveLength(6400);
});
