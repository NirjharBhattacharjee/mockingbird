import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { captionStyle } from "@mockingbird/captions";
import { probe } from "../src/inspect/probe.ts";
import { findChrome } from "../src/install/chrome.ts";
import { timeline } from "../src/render/camera.ts";
import { render } from "../src/render/cut.ts";
import { onePass } from "../src/render/pass.ts";
import { onClips, place } from "../src/render/place.ts";
import type { Clip } from "../src/render/types.ts";

/**
 * A cached render cut where its clips say (#890) has the picture and the sound
 * one pass gives, at every seam. One layer over more clips than an ffmpeg can
 * open goes on in batches instead (#901).
 */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("segments' seams (integration)", () => {
  let dir = "";
  // In the real home, which the empty one below hides.
  const chrome = findChrome();
  const saved = [process.env.MOCKINGBIRD_HOME, process.env.MOCKINGBIRD_CHROME];
  const [W, H] = [160, 120];
  const ffmpeg = (...args: string[]) => {
    const made = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", ...args]);
    if (made.exitCode !== 0) throw new Error(made.stderr.toString());
    return made.stdout;
  };
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mb-seams-"));
    process.env.MOCKINGBIRD_HOME = join(dir, "home");
    if (chrome) process.env.MOCKINGBIRD_CHROME = chrome;
  });
  afterAll(() => {
    for (const [i, name] of ["MOCKINGBIRD_HOME", "MOCKINGBIRD_CHROME"].entries()) {
      if (saved[i] === undefined) delete process.env[name];
      else process.env[name] = saved[i];
    }
    rmSync(dir, { recursive: true, force: true });
  });

  /** 22 s whose every frame has its own brightness, 4 from the last one's, under a rising tone. */
  const source = (rate: string) => {
    const file = join(dir, `${rate.replace("/", "-")}.mp4`);
    const lum = `color=black:s=${W}x${H}:r=${rate}:d=22,format=gray,geq=lum='60+4*mod(N,30)+X/8'`;
    const tone = "aevalsrc='0.3*sin(2*PI*(200*t+20*t*t))':d=22:s=48000";
    ffmpeg(
      ...["-f", "lavfi", "-i", lum, "-f", "lavfi", "-i", tone],
      ...["-pix_fmt", "yuv420p", "-crf", "4", "-y", file],
    );
    return file;
  };
  const frames = (file: string, w = W, h = H) => {
    const all = ffmpeg(
      ...["-i", file, "-fps_mode", "passthrough", "-pix_fmt", "gray", "-f", "rawvideo", "-"],
    );
    return Array.from({ length: all.length / (w * h) }, (_, i) =>
      all.subarray(i * w * h, (i + 1) * w * h),
    );
  };
  const sound = (file: string) =>
    new Float32Array(new Uint8Array(ffmpeg("-i", file, "-ac", "1", "-f", "f32le", "-")).buffer);

  for (const [rate, fps] of [
    ["30000/1001", 29.97],
    ["60", 60],
  ] as const) {
    test(`${fps} fps: a seam beside a fade, a J and an L cut, an insert, a speed, and under a caption`, async () => {
      const file = source(rate);
      const f = Math.round(fps);
      /** `n` frames of the source from `from` s, 7.1 s or more, so each clip marks an end. */
      const clip = (from: number, n: number, more: Partial<Clip> = {}): Clip => ({
        ...{ from, to: from + (n / fps) * (more.speed ?? 1), ...more },
      });
      const n = Math.ceil(7.1 * f);
      const [j, l] = [clip(6, n + 3), clip(9, n + 5)];
      const lead = 12 / fps;
      const clips = [
        clip(1, n), // |
        clip(2, n + 1, { speed: 1.5 }), // |
        clip(3, n + 2),
        clip(8, n, { transition: { type: "dissolve", duration: 10 / fps } }), // |
        // A J cut into the second of these, then an L cut out of the third.
        { ...clip(2, n), sound: { from: 2, to: 2 + n / fps - lead } },
        { ...j, sound: { from: j.from - lead, to: j.to } }, // |
        { ...l, sound: { from: l.from, to: l.to + lead } },
        { ...clip(4, n), sound: { from: 4 + lead, to: 4 + n / fps } }, // |
        // An insert plays across this edge.
        clip(12, n),
        clip(5, n + 1), // |
        clip(0.5, f),
      ];
      const starts = (cs: Clip[]) => {
        let at = 0;
        return cs.map((c) => {
          at -= c.transition?.duration ?? 0;
          const start = at;
          at += (c.to - c.from) / (c.speed ?? 1);
          return start;
        });
      };
      const insert = (cs: Clip[]) => {
        const edge = starts(cs).at(-2) as number;
        return { path: file, from: edge - 15 / fps, to: edge + 9 / fps };
      };
      const out = (name: string) => join(dir, `${f}-${name}.mp4`);
      // A caption over the first seam, and a text over the second.
      const [, first = 0, second = 0] = starts(clips);
      const srt = (t: number) =>
        new Date(Math.round(t * 1000)).toISOString().slice(11, 23).replace(".", ",");
      const over = {
        fps,
        inserts: [insert(clips)],
        ...(chrome && {
          captions: `1\n${srt(first - 0.5)} --> ${srt(first + 0.7)}\nMMMM\n`,
          texts: [{ text: "WWWW", from: second - 0.4, to: second + 0.3, y: 0.3 }],
        }),
      };
      const go = (name: string, cs: Clip[], how: object) =>
        render(file, structuredClone(cs), { ...structuredClone(how), out: out(name) } as Parameters<
          typeof render
        >[2]);
      await go("whole", clips, over);
      expect(await go("joined", clips, { ...over, cache: true })).toContain(
        "0 of 7 segments reused",
      );

      const [whole, joined] = [frames(out("whole")), frames(out("joined"))];
      expect(joined.length).toBe(whole.length);
      const off = whole.flatMap((a, i) => {
        const b = joined[i] as Uint8Array;
        const d = a.reduce((sum, v, k) => sum + Math.abs(v - (b[k] as number)), 0) / a.length;
        // A frame early or late is 4 off.
        return d > 1.5 ? [`frame ${i}: ${d.toFixed(1)}`] : [];
      });
      expect(off).toEqual([]);
      const [a, b] = [sound(out("whole")), sound(out("joined"))];
      // A segment's sound is whole samples, and at 29.97 its frames aren't: up to a sample a seam.
      expect(Math.abs(b.length - a.length)).toBeLessThanOrEqual(6);
      expect(a.reduce((m, v, i) => Math.max(m, Math.abs(v - (b[i] ?? v))), 0)).toBeLessThan(0.1);

      // The first clip taken out: every other segment is used again (#890).
      const rest = clips.slice(1);
      const bare = { fps, cache: true };
      await go("all", clips, { ...bare, inserts: [insert(clips)] });
      expect(await go("rest", rest, { ...bare, inserts: [insert(rest)] })).toContain(
        "6 of 6 segments reused",
      );
    }, 180_000);
  }

  /** `n` clips of 0.2 s, more than one ffmpeg should open. */
  const cut = (n: number, more: (i: number) => Partial<Clip> = () => ({})): Clip[] =>
    Array.from({ length: n }, (_, i) => {
      const from = (i % 100) / 5;
      return { from, to: from + 0.2, ...more(i) };
    });
  const many = (path: string, clips: Clip[], how: object, fps = 30, name = "many") => {
    const out = join(dir, `${name}.mp4`);
    rmSync(out, { force: true });
    return render(path, clips, { cache: true, draft: true, fps, out, ...how });
  };
  /** The mean difference of two renders' worst frame. */
  const worst = (a: string, b: string, w = W / 2, h = H / 2) => {
    const [x, y] = [frames(join(dir, `${a}.mp4`), w, h), frames(join(dir, `${b}.mp4`), w, h)];
    expect(y.length).toBe(x.length);
    return x.reduce((top, p, i) => {
      const q = y[i] as Uint8Array;
      return Math.max(top, p.reduce((s, v, k) => s + Math.abs(v - (q[k] as number)), 0) / p.length);
    }, 0);
  };
  const effects = [{ name: "color", exposure: 0.1 }];

  test("one layer over more clips than an ffmpeg can open has them joined in batches, and is kept (#901)", async () => {
    const [file, logo] = [source("30"), join(dir, "logo.png")];
    ffmpeg("-f", "lavfi", "-i", "color=red:s=32x32", "-frames:v", "1", logo);
    const box = { x: 0, y: 0, w: 0.2, h: 0.2 };
    for (const over of [
      { adjust: [{ from: 0, to: 100, effects }] },
      { inserts: [{ path: logo, from: 0, to: 100, box }] },
    ]) {
      expect(await many(file, cut(500), over)).toContain("0 of 1 segments reused");
      expect(frames(join(dir, "many.mp4"), W / 2, H / 2).length).toBe(3000);
      expect(await many(file, cut(500), over)).toContain("1 of 1 segments reused");
    }
    // A long clip under one isn't cut in more pieces than that: here 110, of 10 s.
    const long = join(dir, "long.mp4");
    ffmpeg("-f", "lavfi", "-i", `color=gray:s=${W}x${H}:r=5:d=1100`, "-pix_fmt", "yuv420p", long);
    const all = { adjust: [{ from: 0, to: 1100, effects }] };
    expect(await many(long, [{ from: 0, to: 1100 }], all, 5)).toContain("0 of 1 segments reused");
  }, 180_000);

  test("only the clips under a long layer are in batches: every segment is kept, and it's what one pass gives (#901)", async () => {
    const file = source("30");
    const over = { adjust: [{ from: 0, to: 22, effects }] };
    const first = await many(file, cut(170), over, 30, "batched");
    const [, n = 0] = (first.match(/0 of (\d+) segments reused/) ?? []).map(Number);
    expect(n).toBeGreaterThan(1);
    expect(await many(file, cut(170), over, 30, "batched")).toContain(`${n} of ${n} segments`);
    await many(file, cut(170), { ...over, cache: false }, 30, "plain");
    expect(worst("plain", "batched")).toBeLessThan(2);
    const [a, b] = [sound(join(dir, "plain.mp4")), sound(join(dir, "batched.mp4"))];
    expect(Math.abs(b.length - a.length)).toBeLessThanOrEqual(6);
    expect(a.reduce((m, v, i) => Math.max(m, Math.abs(v - (b[i] ?? v))), 0)).toBeLessThan(0.1);
  }, 180_000);

  test("word-edge cuts with a caption, a text, an insert and a sound: cached is what batches give (#1089)", async () => {
    const file = source("30000/1001");
    const beep = join(dir, "beep.wav");
    ffmpeg("-f", "lavfi", "-i", "sine=900:d=0.3", beep);
    const ms = (t: number) => Math.round(t * 1000) / 1000;
    // 110 clips of 0.5 to 1 s, each length its own.
    const clips = Array.from({ length: 110 }, (_, i) => {
      const from = ms((i * 7.137) % 20);
      return { from, to: ms(from + 0.5 + ((i * 377) % 509) / 1000) };
    });
    const { starts } = timeline(clips);
    const on = (i: number) => starts[i] as number;
    const srt = (t: number) =>
      new Date(Math.round(t * 1000)).toISOString().slice(11, 23).replace(".", ",");
    const over = {
      inserts: [{ path: file, from: on(20), to: on(21) }],
      sounds: [{ path: beep, at: on(70), volume: 0.5, loop: false, duck: false }],
      ...(chrome && {
        captions: [5, 50, 100]
          .map((i) => `${i}\n${srt(on(i) + 0.1)} --> ${srt(on(i) + 0.4)}\nMMMM`)
          .join("\n\n"),
        texts: [{ text: "WWWW", from: on(60) + 0.05, to: on(61), y: 0.3 }],
      }),
    };
    await many(file, clips, { ...over, cache: false }, 29.97, "words-plain");
    await many(file, clips, over, 29.97, "words");
    // A frame early or late is 4 off, and a caption on or off is more.
    expect(worst("words-plain", "words")).toBeLessThan(2.5);
    const [a, b] = [sound(join(dir, "words-plain.mp4")), sound(join(dir, "words.mp4"))];
    // At 29.97 a frame isn't whole samples: in batches each clip's sound rounds, and it adds up to 0.5 ms here.
    expect(Math.abs(b.length - a.length)).toBeLessThanOrEqual(48);
  }, 180_000);

  test("cached, one-pass, batched and copied renders of one edit agree frame for frame (#1089)", async () => {
    const file = source("30");
    const bed = join(dir, "bed.wav");
    ffmpeg("-f", "lavfi", "-i", "sine=330:d=7:r=48000", bed);
    const ms = (t: number) => Math.round(t * 1000) / 1000;
    // 109 word-edge cuts, a push in on some, and a still one long enough to be cut in pieces.
    const clips = Array.from({ length: 110 }, (_, i): Clip => {
      const from = i === 40 ? 0.517 : ms((i * 7.137) % 19);
      const to = i === 40 ? 21.391 : ms(from + 0.5 + ((i * 377) % 509) / 1000);
      return { from, to, ...(i % 9 === 5 && { moves: [{ at: 0.3, zoom: 1.6 }] }) };
    });
    // A grade in a window that follows a path: what of a grade changes over a clip.
    const path = [
      { at: 0, x: 0, y: 0.2 },
      { at: 0.4, x: 0.5, y: 0.4 },
    ];
    const grade = (mask?: object) => [{ name: "grade", exposure: 0.6, ...(mask && { mask }) }];
    const graded = clips.map((c, i) =>
      i % 5 === 2
        ? { ...c, effects: grade({ shape: "rect", w: 0.4, h: 0.5, path }) }
        : i === 40
          ? { ...c, effects: grade() }
          : c,
    );
    // From between two cuts, looped, under everything.
    const sounds = [{ path: bed, at: 3.21, volume: 0.2, loop: true, duck: false }];
    const small = { size: `${W}x${H}`, fps: 30 };
    const files = (name: string) => join(dir, `${name}.mp4`);
    /** All of `cut` in one ffmpeg, which render itself does only up to 100 clips. */
    const whole = async (cut: Clip[], name: string, bare = false) => {
      const placed = place(cut, 30);
      return await onePass(file, placed, {
        ...{ ...small, audio: true, captionsY: 0.7, captionStyle: captionStyle(undefined) },
        ...{ texts: [], inserts: [], adjust: [], sounds: sounds.map(onClips(placed, 30).sound) },
        ...{ out: files(name), named: name, kind: "render", draft: false, soundOnly: false },
        ...{ bare, probes: new Map([[file, await probe(file)]]) },
      });
    };
    const made = (cut: Clip[], name: string, cache: boolean) =>
      render(file, cut, { ...small, sounds, cache, out: files(name) });

    await whole(graded, "one");
    await made(graded, "batched-graded", false);
    expect(await made(graded, "cached", true)).toMatch(/0 of \d+ segments reused/);
    // With no grade its frames can be copied, all but the ends of each clip and what's zoomed.
    // Each clip starts on a frame here: from between two, a copy opens on the nearest one and an
    // encode on the next, so their pictures are a frame apart inside the clip.
    const onFrames = clips.map((c) => ({ ...c, from: Math.round(c.from * 30) / 30 }));
    await whole(onFrames, "encoded");
    await whole(onFrames, "copied", true);
    // A clip given a frame more than it has: a copy holds its last, an encode shows the source's next.
    const lasts = new Set(place(onFrames, 30).map(({ at, frames }) => at + frames - 1));
    // It falls back to encoding in silence, so look for the source's own frames in it, as they're
    // stored and without the headers each container adds.
    const bare = "h264_mp4toannexb,filter_units=remove_types=6-9";
    const packets = (of: string) =>
      String(ffmpeg("-i", of, "-map", "0:v", "-c", "copy", "-bsf:v", bare, "-f", "framehash", "-"))
        .split("\n")
        .flatMap((l) => (l.startsWith("0") ? [l.split(",").at(-1)?.trim()] : []));
    const own = new Set(packets(file));
    const kept = (of: string) => packets(files(of)).filter((hash) => own.has(hash)).length;
    expect([kept("copied") > 200, kept("encoded")]).toEqual([true, 0]);

    for (const [a, b] of [
      ["one", "batched-graded"],
      ["one", "cached"],
      ["encoded", "copied"],
    ] as const) {
      const [x, y] = [frames(files(a)), frames(files(b))];
      expect([b, y.length]).toEqual([b, x.length]);
      // A frame early or late is 4 off in all of the picture.
      const far = x.map((p, i) => {
        const q = y[i] as Uint8Array;
        return p.reduce((s, v, k) => s + Math.abs(v - (q[k] as number)), 0) / p.length;
      });
      const off = far.flatMap((v, i) =>
        v < 2 || (b === "copied" && lasts.has(i)) ? [] : [[i, v]],
      );
      expect([b, off]).toEqual([b, []]);
      const [s, t] = [sound(files(a)), sound(files(b))];
      expect([b, Math.abs(s.length - t.length) <= 48]).toEqual([b, true]);
    }
  }, 240_000);

  test("a montage of more than 100 clips all joined by transitions is rendered in one pass (#901)", async () => {
    const file = source("30");
    const faded = cut(120, (i) =>
      i && i < 110 ? { transition: { type: "fade", duration: 0.1 } } : {},
    );
    expect(await many(file, faded, {}, 30, "faded")).toMatch(/0 of \d+ segments reused/);
    // 120 clips of 6 frames, 109 of them 3 frames over the one before.
    expect(frames(join(dir, "faded.mp4"), W / 2, H / 2).length).toBe(720 - 109 * 3);
    // Without the cache too, in render's own batches.
    await many(file, faded, { cache: false }, 30, "faded-plain");
    expect(worst("faded", "faded-plain")).toBeLessThan(2);
  }, 180_000);
});
