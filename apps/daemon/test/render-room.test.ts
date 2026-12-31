import { describe, expect, test } from "bun:test";
import { cancellable } from "@mockingbird/motion/children";
import { jobMemory, mostMemory } from "../src/memory.ts";
import { batches, CLIPS_PER_PASS, type Over } from "../src/render/batch.ts";
import { pieceRuns } from "../src/render/pieces.ts";
import { place } from "../src/render/place.ts";
import { checkHeld, room } from "../src/render/room.ts";
import { ffmpeg, ranOut, whyStopped } from "../src/render/run.ts";
import { across, segments } from "../src/render/segments.ts";
import type { Clip } from "../src/render/types.ts";

const GB = 1024 ** 3;
const [HD, UHD] = ["1920x1080", "3840x2160"];
const files: Record<string, { size: string; pix: string; transfer?: string }> = {
  hd: { size: HD, pix: "yuv420p" },
  little: { size: "640x360", pix: "yuv420p" },
  uhd: { size: UHD, pix: "yuv420p" },
  hdr: { size: UHD, pix: "yuv420p10le", transfer: "arib-std-b67" },
  // A graphic in ProRes 4444.
  graphic: { size: HD, pix: "yuva444p12le" },
  "sticker.png": { size: "64x64", pix: "rgba" },
  // 12 megapixels, and 48.
  "photo.png": { size: "4032x3024", pix: "rgb24" },
  "big.jpg": { size: "8064x6048", pix: "yuvj420p" },
  "big-full.jpg": { size: "8064x6048", pix: "yuvj444p" },
  "big.png": { size: "8064x6048", pix: "rgb24" },
  "big-clear.png": { size: "8064x6048", pix: "rgba" },
  "big-deep.png": { size: "8064x6048", pix: "rgb48be" },
  "big-both.png": { size: "8064x6048", pix: "rgba64be" },
};
/** The room on an 8-core computer with `gb` of memory. */
const on = (gb: number, size = HD) => {
  const look = { size, fps: 30, memory: jobMemory(gb * GB) };
  return { look, ...room(look, (file) => files[file ?? "hd"], 8) };
};
/** As `color_grade` grades a clip: the edges let down a little too. */
const grade = [{ name: "grade", exposure: 0.2, vignette: -0.2 }];
const colour = [{ name: "color", exposure: 0.1 }];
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
    const laid = (n: number, path: string, box?: Over["box"]) =>
      Array.from({ length: n }, () => ({ from: 0, to: 4, path, box }));
    near("graphics", hd.needs(cut(4, "hd"), laid(3, "graphic")), 1437);
    const small = laid(20, "sticker.png", { w: 0.05, h: 0.09 });
    near("small stickers", hd.needs(cut(4, "hd"), small), 665);
    // Read once, however long it shows (#1376). With grain in them, as a camera's have: a flat one's
    // file is next to nothing, and it's held too.
    near("a photo", hd.needs(cut(4, "hd"), laid(1, "photo.png")), 710, 1.5);
    near("eight that move", hd.needs(cut(4, "hd"), laid(8, "photo.png")), 1720, 1.55);
    near("a big JPEG", hd.needs(cut(4, "hd"), laid(1, "big.jpg")), 748, 1.6);
    // Over a small video the photo is nearly all of it.
    const little = on(16, "640x360");
    for (const [photo, measured] of [
      ["big-full.jpg", 490],
      ["big.png", 695],
      ["big-clear.png", 830],
      ["big-deep.png", 1188],
      ["big-both.png", 1463],
    ] as const)
      near(photo, little.needs(cut(4, "little"), laid(1, photo)), measured, 1.6);
    // Several effects on a clip are about as much as the heaviest.
    const crop = { name: "crop", left: 0.1 };
    const more = [{ name: "sharpen" }, ...colour, crop, { name: "vignette" }];
    const light = { name: "grade", exposure: 0.2 };
    near("five effects", hd.needs(cut(8, "hd", { effects: [light, ...more] })), 1352, 1.55);
    near("on HDR", uhd.needs(cut(2, "hdr", { effects: [light, ...more] })), 3051);
    near("a light grade", hd.needs(cut(4, "hd", { effects: [light] })), 702);
    // But each finishing of a grade is filters of its own, and they add up.
    const finishing = {
      ...{ grain: 1412, halation: 1118, bloom: 1389, vignette: 1072, diffusion: 1226 },
      sharpen: 889,
    };
    for (const [name, measured] of Object.entries(finishing)) {
      near(name, hd.needs(cut(4, "hd", { effects: [{ ...light, [name]: 0.3 }] })), measured);
    }
    const all = Object.fromEntries(Object.keys(finishing).map((name) => [name, 0.3]));
    near("all six", hd.needs(cut(4, "hd", { effects: [{ ...light, ...all }] })), 3520);
    const grainy = [{ ...light, sharpen: 0.3, grain: 0.3 }, ...more];
    near("grain, and more", hd.needs(cut(8, "hd", { effects: grainy })), 3229);
    // What an edit really has: a film look on each clip, a window on a face, and that look as a layer.
    const film = [{ ...light, vignette: -0.2, grain: 0.3, halation: 0.3 }];
    near("a film look", hd.needs(cut(8, "hd", { effects: film })), 3540);
    near("on 4K HDR", uhd.needs(cut(1, "hdr", { effects: film })), 3517);
    near("as a layer", hd.needs(cut(4, "hd"), [{ from: 0, to: 4, effects: film }]), 944);
    const face = [...grade, { name: "grade", gammaM: 1.2, mask }];
    near("a window", hd.needs(cut(8, "hd", { effects: face })), 2132);
    // Footage that's quick to decode takes less than the sum, by up to twice.
    const blurred = { effects: [light, { name: "blur", mask }] };
    near("a masked blur", hd.needs(cut(8, "hd", blurred)), 1340, 2);
    const moves = [{ at: 0, zoom: 1.4 }];
    near("moves", hd.needs(cut(16, "hd", { moves })), 1195, 2);
  });

  test("4K the hardware decodes takes less, and never less than was measured (#1404)", () => {
    const [hd, uhd, tall] = [on(16), on(16, UHD), on(16, "1080x1920")];
    const hardware = true;
    const fade = { transition: { type: "fade", duration: 0.4 } };
    for (const [r, n, path, more, measured] of [
      [uhd, 1, "uhd", {}, 1744],
      [uhd, 6, "uhd", {}, 2425],
      [uhd, 4, "uhd", { effects: grade }, 3305],
      [uhd, 1, "hdr", {}, 1955],
      [uhd, 3, "hdr", {}, 2408],
      [uhd, 8, "hdr", {}, 3384],
      [uhd, 10, "hdr", {}, 3688],
      [uhd, 3, "hdr", { effects: grade }, 3413],
      [uhd, 4, "hdr", fade, 3946],
      [tall, 8, "hdr", {}, 2068],
      [hd, 1, "uhd", {}, 767],
      [hd, 6, "hdr", {}, 1650],
      [hd, 12, "hdr", {}, 2547],
    ] as const) {
      const planned = r.needs(cut(n, path, { ...more, hardware } as Partial<Clip>)) / 1e6;
      const what = `${n} ${path} at ${r.look.size}`;
      expect([what, planned >= measured && planned < measured * 1.6]).toEqual([what, true]);
      expect(planned).toBeLessThan(r.needs(cut(n, path, more as Partial<Clip>)) / 1e6);
    }
    // So more go in one ffmpeg, on 8 GB and on 16.
    const counts = (more: Partial<Clip>) =>
      [8, 16].flatMap((gb) => [
        most("uhd", on(gb, UHD), more),
        most("hdr", on(gb, UHD), more),
        most("hdr", on(gb), more),
      ]);
    expect(counts({})).toEqual([4, 2, 6, 10, 7, 11]);
    expect(counts({ hardware })).toEqual([6, 2, 8, 13, 9, 14]);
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

  test("a long clip's pieces are joined again only where they don't fit, with what's over them", () => {
    const { fits } = on(16, UHD);
    const cutUnder = (to: number, layer: Over[]) => {
      const clips = place([...cut(1, "hdr", { to }), ...cut(1, "hdr", { to: 40 })], 30);
      const grid = () => ({ start: 0, rate: 30 });
      const parts = (cs: typeof clips) => segments(cs, layer, 30, fits);
      const runs = pieceRuns(clips, 30, grid, parts, (cs) => fits(cs, across(cs, layer, 30)));
      return runs.map((r) => r.clips.length);
    };
    const layer = (to: number) => [{ from: 0, to, effects: colour }];
    // One input under its layer; the next clip's four pieces are still segments of their own.
    expect(cutUnder(300, layer(300))).toEqual([1, 1, 1, 1, 1]);
    // Seven pieces fit, but not with the layer; six do.
    expect(cutUnder(70, layer(70))).toEqual([1, 1, 1, 1, 1]);
    expect(cutUnder(60, layer(60))).toEqual([6, 1, 1, 1, 1]);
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

  /** What `clip` is refused with on `gb` at `size`. */
  const said = (gb: number, size: string, clip: Partial<Clip>) => {
    try {
      check(gb, size, clip)();
    } catch (error) {
      return (error as Error).message;
    }
    return "";
  };
  const longest = (words: string) => Number(words.match(/room for (\S+) s/)?.[1]);

  test("what's said to do about it works", () => {
    // At half the speed it plays twice as long, and is split by its source's seconds.
    const slow = said(16, UHD, { to: 30, speed: 0.5, effects: reverse });
    const [each] = (slow.match(/clips of (\S+) s or less of its source/) ?? []).slice(1);
    expect(longest(slow)).toBeGreaterThan(7);
    expect(Math.abs(Number(each) - longest(slow) / 2)).toBeLessThan(0.11);
    expect(check(16, UHD, { to: Number(each), speed: 0.5, effects: reverse })).not.toThrow();
    // A hair too long never reads as if it fits.
    const most = longest(said(16, UHD, { to: 30, effects: reverse }));
    const near = said(16, UHD, { to: most + 0.11, effects: reverse });
    expect(Number(near.match(/It lasts (\S+) s/)?.[1])).toBeGreaterThan(longest(near));
    // Split, the picture round a mask would play in the wrong order, and a move would start again.
    const mask = { shape: "rect", w: 0.4, h: 0.4 };
    const moves = [{ at: 0, zoom: 1.2 }];
    for (const more of [{ effects: [{ name: "reverse", mask }] }, { effects: reverse, moves }]) {
      const words = said(16, UHD, { to: 30, ...more });
      expect([words.includes("room for"), words.includes("split it")]).toEqual([true, false]);
    }
  });

  test("so is a layer's or an insert's, and interpolate at a size there's no room for", () => {
    const r = on(16, UHD);
    const layer = { from: 0, to: 60, effects: reverse };
    const refused = (clips: Clip[], adjust: Over[], inserts: Over[] = []) => {
      try {
        checkHeld(place(clips, 30), inserts, adjust, r, r.look);
      } catch (error) {
        return (error as Error).message;
      }
      return "";
    };
    expect(refused([], [layer])).toStartWith("Adjustment layer 1 has `reverse`");
    expect(refused([], [], [{ ...layer, path: "hd" }])).toStartWith("Insert 1 has `reverse`");
    // The clip under a layer is in memory with it, and more than one as the one they're joined into.
    const over = (clips: Clip[]) => longest(refused(clips, [layer]));
    expect(over(cut(1, "hdr", { to: 60 }))).toBeLessThan(over([]));
    expect(over(cut(30, "hdr"))).toBeCloseTo(over(cut(3, "hdr", { to: 20 })), 6);
    const slow = { speed: 0.5, effects: [{ name: "interpolate" }] };
    expect(check(16, HD, slow)).not.toThrow();
    expect(check(16, UHD, slow)).not.toThrow();
    expect(check(8, UHD, slow)).toThrow("Take it off, or render at a smaller size.");
  });

  test("a split's clips are held at their own size, and it's never told to be smaller", () => {
    const look = { size: "1080x1920", framed: UHD, fps: 30, memory: mostMemory(16 * GB) };
    const split = room(look, (file) => files[file ?? "uhd"], 8);
    const clips = cut(1, "uhd", { to: 30, effects: reverse });
    let words = "";
    try {
      checkHeld(clips, [], [], split, look);
    } catch (error) {
      words = (error as Error).message;
    }
    expect(words).toContain("at 3840x2160 this computer has room for");
    expect(words).not.toContain("smaller size");
    // It's drawn at 1080x1920, so there's more room than in a 4K video, and its layers take less.
    expect(longest(words)).toBeGreaterThan(longest(said(16, UHD, { to: 30, effects: reverse })));
    const layer = [{ from: 0, to: 2, effects: grade }];
    const more = (r: ReturnType<typeof room>) => r.needs(clips, layer) - r.needs(clips);
    expect(more(split)).toBeLessThan(more(on(16, UHD)) / 3);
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
    // As Windows, ffmpeg's filters and x264 say it.
    for (const words of ["Not enough space", "Out of memory", "x264: malloc of size 8 failed"]) {
      expect(await whyStopped(ended(words, null))).toContain("This computer ran out of memory.");
    }
    // A full disk isn't that, on Windows either.
    const full = ["No space left on device", "There is not enough space on the disk"];
    const others = [...full.map((words) => ended(words, null)), ended("Invalid data", null)];
    for (const other of [...others, ended("", "SIGSEGV"), ended("", null)]) {
      const why = await whyStopped(other);
      expect([why.length > 0, ranOut(new Error(why))]).toEqual([true, false]);
      expect(why).not.toContain("SIG");
    }
    expect([ranOut(undefined), ranOut("Out of memory")]).toEqual([false, false]);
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
