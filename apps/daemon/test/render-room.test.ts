import { describe, expect, test } from "bun:test";
import { cancellable } from "@mockingbird/motion/children";
import { jobMemory, mostMemory } from "../src/memory.ts";
import { batches, CLIPS_PER_PASS, type Over } from "../src/render/batch.ts";
import { place } from "../src/render/place.ts";
import { checkHeld, fewest, room } from "../src/render/room.ts";
import { ffmpeg, ranOut, whyStopped } from "../src/render/run.ts";
import { segments } from "../src/render/segments.ts";
import type { Clip } from "../src/render/types.ts";

const GB = 1024 ** 3;
const [HD, UHD] = ["1920x1080", "3840x2160"];
const files: Record<string, { size: string; pix: string; transfer?: string }> = {
  hd: { size: HD, pix: "yuv420p" },
  uhd: { size: UHD, pix: "yuv420p" },
  hdr: { size: UHD, pix: "yuv420p10le", transfer: "arib-std-b67" },
};
/** The room on an 8-core computer with `gb` of memory. */
const on = (gb: number, size = HD) => {
  const look = { size, fps: 30, memory: jobMemory(gb * GB) };
  return { look, ...room(look, (file) => files[file ?? "hd"], 8) };
};
const grade = [{ name: "grade", exposure: 0.2 }];
const cut = (n: number, path: string, more: Partial<Clip> = {}) =>
  Array.from({ length: n }, (_, i) => ({ path, from: i * 2, to: i * 2 + 2, ...more }));
const most = (path: string, r: ReturnType<typeof on>, more: Partial<Clip> = {}) =>
  batches(cut(200, path, more), r.fits)[0]?.[1] as number;

describe("the clips in a pass (#1356)", () => {
  test("a job is planned to take a third of the computer's memory, 4 GB at most", () => {
    expect([6, 12, 64].map((gb) => jobMemory(gb * GB) / GB)).toEqual([2, 4, 4]);
  });

  test("the sum is never under what was measured on an M3, in MB, nor far over it", () => {
    const [hd, uhd] = [on(16), on(16, UHD)];
    const tall = on(16, "1080x1920");
    const near = (what: string, planned: number, measured: number, most = 1.45) => {
      expect([what, planned / 1e6 >= measured]).toEqual([what, true]);
      expect([what, planned / 1e6 < measured * most]).toEqual([what, true]);
    };
    for (const [r, n, path, effects, measured] of [
      [hd, 4, "hd", undefined, 649],
      [hd, 16, "hd", undefined, 1160],
      [hd, 16, "hd", grade, 2414],
      [hd, 16, "hd", [{ name: "vignette" }], 1378],
      [uhd, 1, "uhd", undefined, 1639],
      // Decoded in software.
      [uhd, 4, "uhd", undefined, 2559],
      [uhd, 6, "uhd", undefined, 2772],
      [uhd, 4, "uhd", grade, 3969],
      [uhd, 1, "hdr", undefined, 2222],
      [uhd, 8, "hdr", undefined, 3899],
      [uhd, 3, "hdr", grade, 3865],
      [tall, 1, "hdr", undefined, 1268],
      [tall, 8, "hdr", undefined, 2594],
    ] as const) {
      const clips = cut(n, path, { effects: effects && [...effects] });
      near(`${n} ${path} ${effects?.[0]?.name}`, r.needs(clips), measured);
    }
    const fade = { transition: { type: "fade", duration: 0.2 } };
    near("fades", hd.needs([...cut(1, "hd"), ...cut(15, "hd", fade)]), 1766);
    const six = { from: 0, to: 6, effects: [{ name: "reverse" }] };
    near("reverse", hd.needs([{ path: "hd", ...six }]), 1016);
    const mask = { shape: "rect", w: 0.4, h: 0.4 };
    const masked = [{ name: "reverse", mask }];
    near("masked reverse", hd.needs([{ path: "hd", ...six, effects: masked }]), 1854);
    near("a layer's reverse", hd.needs(cut(1, "hd"), [six]), 1415);
    const slow = { speed: 0.5, effects: [{ name: "interpolate" }] };
    near("interpolate", hd.needs(cut(1, "hd", slow)), 1136);
    const inserts = ["hd", "hd", "hdr"].map((path) => ({ from: 0, to: 3, path }));
    near("inserts", hd.needs(cut(4, "hd"), inserts), 1630);
  });

  test("they follow the size of the pictures, and the memory there is", () => {
    // An ordinary short is one pass, as before.
    expect(most("hd", on(16))).toBeGreaterThan(50);
    expect(most("hd", on(16), { effects: grade })).toBeGreaterThan(20);
    const uhd = [8, 16].map((gb) => most("hdr", on(gb, UHD)));
    expect(uhd).toEqual([2, 7]);
    expect(most("hdr", on(16, UHD), { effects: grade })).toBe(3);
    // Memory for one or none: one goes in all the same.
    expect(most("hdr", on(4, UHD), { effects: grade })).toBe(1);
    // Never more than CLIPS_PER_PASS, however small.
    files.tiny = { size: "160x120", pix: "yuv420p" };
    expect(most("tiny", on(16, "160x120"))).toBe(CLIPS_PER_PASS);
  });

  test("a heavy clip makes only its own part shorter", () => {
    const { fits } = on(16, UHD);
    const clips = [...cut(3, "uhd"), ...cut(6, "hdr", { effects: grade }), ...cut(3, "uhd")];
    const parts = batches(clips, fits).map(([a, b]) => b - a);
    expect(parts.length).toBeGreaterThan(2);
    expect(Math.max(...parts)).toBeGreaterThan(3);
    for (const [a, b] of batches(clips, fits)) expect(fits(clips.slice(a, b))).toBe(true);
  });

  test("a segment fits with what's laid over it, and never ends where a transition or a layer goes on (#740, #901)", () => {
    const { fits } = on(16, UHD);
    const fade = { transition: { type: "fade", duration: 0.5 } };
    const clips = place(
      cut(30, "hdr").map((c, i) => (i % 4 === 2 ? { ...c, ...fade } : c)),
      30,
    );
    const over: Over[] = [{ from: 20, to: 25, path: "uhd" }];
    const runs = segments(clips, over, 30, fits);
    expect(runs.flatMap(([a, b]) => Array.from({ length: b - a }, (_, i) => a + i))).toEqual(
      clips.map((_, i) => i),
    );
    const parts = (i: number) => {
      const c = clips[i];
      return !c || (!c.transition && (c.at <= 20 * 30 || c.at >= 25 * 30));
    };
    for (const [a, b] of runs) {
      expect(parts(b)).toBe(true);
      // One that's too much has no edge inside it to end at.
      if (fits(clips.slice(a, b))) continue;
      for (let i = a + 1; i < b; i++) expect([i, parts(i)]).toEqual([i, false]);
    }
    expect(runs.length).toBeGreaterThan(5);
    // A run too big that transitions join all through is one segment, to be tried.
    const joined = place(
      cut(20, "hdr").map((c, i) => (i ? { ...c, ...fade } : c)),
      30,
    );
    expect(segments(joined, [], 30, fits)).toEqual([[0, 20]]);
  });

  test("taking a clip out of a heavy edit moves only the ends beside it (#890)", () => {
    let x = 11;
    const next = () => {
      x = (x * 48271) % 2147483647;
      return x / 2147483647;
    };
    const frames = (t: number) => Math.round(t * 30) / 30;
    const { fits } = on(16, UHD);
    /** What each segment is drawn from: its clips, placed from its start. */
    const drawn = (clips: Clip[]) => {
      const placed = place(clips, 30);
      return segments(placed, [], 30, fits).map(([a, b]) =>
        JSON.stringify(
          placed.slice(a, b).map((c) => ({ ...c, at: c.at - (placed[a]?.at ?? 0), heard: 0 })),
        ),
      );
    };
    let again = 0;
    for (let round = 0; round < 20; round++) {
      const clips = Array.from({ length: 80 }, () => {
        const from = frames(next() * 600);
        return { path: "hdr", from, to: from + frames(1 + next()), effects: grade };
      });
      const kept = new Set(drawn(clips));
      again += drawn(clips.toSpliced(round % 15, 1)).filter((s) => !kept.has(s)).length;
    }
    // Ending each when it's full, 31 of 34.
    expect(again / 20).toBeLessThan(4);
  });

  test("the pieces of a long clip are joined past as many as the heaviest leaves room for", () => {
    expect(fewest(cut(3, "hdr"), on(16, UHD).fits)).toBe(7);
    expect(fewest(cut(3, "hdr", { effects: grade }), on(4, UHD).fits)).toBe(1);
  });
});

describe("an effect that keeps its pictures (#1356)", () => {
  const reverse = [{ name: "reverse" }];
  const check = (gb: number, size: string, clip: Partial<Clip>) => {
    const r = on(gb, size);
    const most = { ...r.look, memory: mostMemory(gb * GB) };
    return () => checkHeld(cut(1, "uhd", clip), [], [], r, most);
  };
  test("reverse is refused past the longest there's room for, which then goes", () => {
    expect(check(16, HD, { to: 20, effects: reverse })).not.toThrow();
    let said = "";
    try {
      check(16, UHD, { to: 30, effects: reverse })();
    } catch (error) {
      said = (error as Error).message;
    }
    expect(said).toMatch(
      /^Clip 1 has `reverse`, which keeps its pictures in memory\. It lasts 30\.0 s, and at 3840x2160 this computer has room for \d\.\d s\. Make it shorter, or render at a smaller size\. To keep all of it, split it into clips of \d\.\d s or less and put them in the opposite order/,
    );
    const longest = Number(said.match(/room for (\S+) s/)?.[1]);
    expect(check(16, UHD, { to: longest, effects: reverse })).not.toThrow();
    expect(check(16, UHD, { to: longest + 0.2, effects: reverse })).toThrow();
    // Twice as fast, it holds half as many.
    expect(check(16, UHD, { to: 2 * longest, speed: 2, effects: reverse })).not.toThrow();
    // Nothing can part it, so a bigger computer has room for more: the 4 GB a pass is planned at isn't its limit.
    expect(longest).toBeGreaterThan(7);
    expect(check(64, UHD, { to: 4 * longest, effects: reverse })).not.toThrow();
  });

  test("so is a layer's or an insert's, and interpolate at a size there's no room for", () => {
    const r = on(16, UHD);
    const layer = { from: 0, to: 60, effects: reverse };
    expect(() => checkHeld([], [], [layer], r, r.look)).toThrow("Adjustment layer 1 has `reverse`");
    expect(() => checkHeld([], [{ ...layer, path: "hd" }], [], r, r.look)).toThrow("Insert 1 has");
    const slow = { speed: 0.5, effects: [{ name: "interpolate" }] };
    expect(check(16, HD, slow)).not.toThrow();
    expect(check(16, UHD, slow)).not.toThrow();
    expect(check(8, UHD, slow)).toThrow("Take it off, or render at a smaller size.");
  });
});

describe("why ffmpeg stopped (#1356)", () => {
  const ended = (said: string, signalCode: string | null) => ({
    stderr: new Response(said).body as ReadableStream<Uint8Array>,
    signalCode,
  });
  test("out of memory is said, killed or in ffmpeg's own words, and what to do", async () => {
    const killed = await whyStopped(ended("", "SIGKILL"));
    expect(killed).toBe(
      "it was stopped, most likely because this computer ran out of memory. Close other apps and try again, or render at a smaller size.",
    );
    const said = await whyStopped(ended("Error: Cannot allocate memory", null));
    expect(said).toBe(
      "Error: Cannot allocate memory\nThis computer ran out of memory. Close other apps and try again, or render at a smaller size.",
    );
    for (const why of [killed, said]) expect(ranOut(new Error(why))).toBe(true);
    for (const other of [ended("Invalid data", null), ended("", "SIGSEGV"), ended("", null)]) {
      const why = await whyStopped(other);
      expect([why.length > 0, ranOut(new Error(why))]).toEqual([true, false]);
    }
  });

  test("a call the user cancelled is never called out of memory", async () => {
    const call = new AbortController();
    const why = await cancellable(call.signal, async () => {
      call.abort();
      return await whyStopped(ended("", "SIGKILL"));
    });
    expect(why).toBe("it was cancelled");
  });

  test.skipIf(!Bun.which("ffmpeg"))("a real one that was cancelled", async () => {
    const call = new AbortController();
    const args = ["-re", "-f", "lavfi", "-i", "color=s=16x16:d=60", "-f", "null", "-"];
    const run = cancellable(call.signal, () => ffmpeg(args, "wait", () => call.abort()));
    await expect(run).rejects.toThrow("it was cancelled");
  });
});
