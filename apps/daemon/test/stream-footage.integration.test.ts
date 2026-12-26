import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cancellable } from "@mockingbird/motion/children";
import { frames } from "../src/inspect/frames.ts";
import { probe } from "../src/inspect/probe.ts";
import { seekable } from "../src/inspect/stream.ts";
import { render } from "../src/render/cut.ts";
import { renderProject } from "../src/render/project.ts";
import { still } from "../src/workspace/stills.ts";

/**
 * MPEG-TS footage opens on the frame it's cut at, its sound with it (#900). Each frame draws its
 * number in ten stripes, a keyframe comes every two seconds, and second n is a tone of 300+40n Hz.
 */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("footage in an MPEG-TS (integration)", () => {
  let dir = "";
  const at = (name: string) => join(dir, name);
  const saved = process.env.MOCKINGBIRD_HOME;
  const run = (...args: string[]) => {
    const p = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", "-y", ...args]);
    if (p.exitCode !== 0) throw new Error(p.stderr.toString());
    return p.stdout;
  };
  /** 20 s at 30 a second, `size`, as an MP4. Drawn small and scaled up: `geq` is slow. */
  const made = (name: string, size: string) => {
    const bits = "235*mod(floor(N/pow(2,floor(X*10/W))),2)";
    run(
      ...[
        "-f",
        "lavfi",
        "-i",
        `color=black:s=320x180:r=30:d=20,format=yuv420p,geq=lum='${bits}':cb=128:cr=128,scale=${size.replace("x", ":")}:flags=neighbor`,
      ],
      ...["-f", "lavfi", "-i", "aevalsrc='0.4*sin(2*PI*(300+40*floor(t))*t)':s=48000:d=20"],
      ...["-c:v", "libx264", "-preset", "ultrafast", "-bf", "2", "-g", "60", "-sc_threshold", "0"],
      ...["-pix_fmt", "yuv420p", "-c:a", "aac", at(name)],
    );
  };
  const streams = () => join(process.env.MOCKINGBIRD_HOME as string, "cache", "streams");
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mb-ts-"));
    process.env.MOCKINGBIRD_HOME = join(dir, "home");
    made("a.mp4", "320x180");
    const ts = (...args: string[]) =>
      run("-i", at("a.mp4"), ...args.slice(0, -1), "-f", "mpegts", at(args.at(-1) as string));
    ts("-c", "copy", "a.ts");
    ts("-c", "copy", "-mpegts_m2ts_mode", "1", "a.m2ts");
    ts("-c:v", "copy", "-c:a", "ac3", "a.mts");
    ts("-c:v", "copy", "-c:a", "pcm_bluray", "-mpegts_m2ts_mode", "1", "pcm.m2ts");
    ts("-c:v", "copy", "-c:a", "libopus", "opus.ts");
  }, 60_000);
  afterAll(() => {
    if (saved === undefined) delete process.env.MOCKINGBIRD_HOME;
    else process.env.MOCKINGBIRD_HOME = saved;
    rmSync(dir, { recursive: true, force: true });
  });

  /** The number each frame of `file` shows. */
  const numbers = (file: string) => {
    const raw = run(
      "-i",
      file,
      "-vf",
      "scale=10:1:flags=area",
      "-fps_mode",
      "passthrough",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "gray",
      "-",
    );
    return Array.from({ length: raw.length / 10 }, (_, i) =>
      [...raw.subarray(i * 10, i * 10 + 10)].reduce((n, v, bit) => n + (v > 128 ? 1 << bit : 0), 0),
    );
  };
  /** The second of the source heard `t` seconds into `file`: its tone's crossings of zero over 0.1 s. */
  const heard = (file: string, t: number) => {
    const raw = run(
      "-i",
      file,
      "-af",
      `atrim=start=${t}:duration=0.1`,
      "-ac",
      "1",
      "-f",
      "s16le",
      "-",
    );
    const s = new Int16Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
    let n = 0;
    for (let i = 1; i < s.length; i++) if ((s[i - 1] as number) < 0 && (s[i] as number) >= 0) n++;
    return Math.round((n * 10 - 300) / 40) || 0; // a crossing short of second 0 is -0
  };
  let n = 0;
  const cut = async (file: string, clips: object[], more: object = {}) => {
    const out = at(`out-${n++}.mp4`);
    await render(at(file), clips as Parameters<typeof render>[1], { ...more, out });
    return out;
  };
  const from = (frame: number, count: number, step = 1) =>
    Array.from({ length: count }, (_, i) => frame + Math.floor(i * step));

  for (const file of ["a.ts", "a.m2ts", "a.mts", "pcm.m2ts", "opus.ts"]) {
    test(`a clip of ${file} opens on its frame, with its sound, wherever it starts`, async () => {
      const out = await cut(file, [
        { from: 0, to: 0.5 },
        { from: 2.4, to: 3 },
        { from: 5.9, to: 6.5 },
        { from: 11.4, to: 12 },
        { from: 19.4, to: 19.9 },
      ]);
      const same = await cut("a.mp4", [
        { from: 0, to: 0.5 },
        { from: 2.4, to: 3 },
        { from: 5.9, to: 6.5 },
        { from: 11.4, to: 12 },
        { from: 19.4, to: 19.9 },
      ]);
      const [got, want] = [numbers(out), numbers(same)];
      expect(got).toHaveLength(want.length);
      // Its picture can start part of a frame after its sound, so a frame either way.
      expect(got.map((v, i) => Math.abs(v - (want[i] as number))).filter((d) => d > 1)).toEqual([]);
      expect([0.2, 0.7, 1.3, 1.8, 2.4].map((t) => heard(out, t))).toEqual([0, 2, 6, 11, 19]);
    }, 60_000);
  }

  test("as an insert, at another speed, reversed, frozen, with a J cut and through a mask, it's the picture an MP4 gives", async () => {
    const ways: [object[], object][] = [
      [[{ from: 2.4, to: 4.4, speed: 2 }], {}],
      [[{ from: 2.4, to: 4.4, effects: [{ name: "reverse" }] }], {}],
      [[{ from: 5.9, to: 6.9, effects: [{ name: "freeze" }] }], {}],
      [
        [
          { from: 1, to: 2 },
          { from: 7.3, to: 8.3, sound: { from: 6.8, to: 8.3 } },
        ],
        {},
      ],
      [
        [
          {
            from: 9.7,
            to: 10.7,
            effects: [{ name: "blur", radius: 0.5, mask: { shape: "rect", w: 0.5 } }],
          },
        ],
        {},
      ],
    ];
    for (const [clips, more] of ways) {
      const [got, want] = [
        numbers(await cut("a.ts", clips, more)),
        numbers(await cut("a.mp4", clips, more)),
      ];
      expect(got).toHaveLength(want.length);
      expect(got.filter((v, i) => Math.abs(v - (want[i] as number)) > 1)).toEqual([]);
    }
    const over = (path: string) =>
      cut("a.mp4", [{ from: 10, to: 12 }], {
        inserts: [{ path: at(path), from: 0.5, to: 1.5, trimmed: 2.4 }],
      });
    const [got, want] = [numbers(await over("a.ts")), numbers(await over("a.mp4"))];
    expect(got.filter((v, i) => Math.abs(v - (want[i] as number)) > 1)).toEqual([]);
  }, 60_000);

  test("a draft's proxy, its render and its cached render show the same frames", async () => {
    made("big.mp4", "2400x1350");
    run("-i", at("big.mp4"), "-c", "copy", "-f", "mpegts", at("big.ts"));
    const file = at("p.json");
    writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        clips: [
          { id: "a", path: "big.ts", from: 2.4, to: 3.4 },
          { id: "b", path: "big.ts", from: 11, to: 12 },
        ],
      }),
    );
    const want = [...from(71, 30), ...from(329, 30)];
    for (const draft of [true, false, false]) {
      const said = await renderProject(file, () => {}, undefined, draft);
      const got = numbers(said.split(" (")[0] as string);
      expect(got).toHaveLength(want.length);
      expect(got.filter((v, i) => Math.abs(v - (want[i] as number)) > 1)).toEqual([]);
    }
  }, 120_000);

  test("the page's stills and `frames` show the frame that's asked for", async () => {
    const shown = (jpg: string) => numbers(jpg)[0] as number;
    for (const t of [2.4, 11, 19.5]) {
      const jpg = await still(join(dir, "home"), at("a.ts"), t, 320);
      expect(Math.abs(shown(jpg as string) - t * 30)).toBeLessThanOrEqual(1);
      const said = await frames(at("a.ts"), 5, { from: t, to: t + 0.1 });
      expect(Math.abs(shown(said.split("] ")[1] as string) - t * 30)).toBeLessThanOrEqual(1);
    }
  }, 60_000);

  test("a recording whose clock starts again plays on, one frame after the other", async () => {
    copyFileSync(at("a.ts"), at("twice.ts"));
    appendFileSync(at("twice.ts"), await Bun.file(at("a.ts")).bytes());
    expect((await probe(await seekable(at("twice.ts")))).seconds).toBeCloseTo(40, 0);
    const got = numbers(
      await cut("twice.ts", [
        { from: 2.4, to: 2.9 },
        { from: 24, to: 24.5 },
      ]),
    );
    expect(got.slice(0, 15).every((v, i) => Math.abs(v - 72 - i) <= 1)).toBe(true);
    expect(got.slice(15).every((v, i) => Math.abs(v - 119 - i) <= 2)).toBe(true);
  }, 60_000);

  test("two that ask together make one copy, a cancelled one leaves nothing, and a changed file is copied again", async () => {
    copyFileSync(at("a.ts"), at("b.ts"));
    const before = readdirSync(streams()).length;
    const both = await Promise.all([seekable(at("b.ts")), seekable(at("b.ts"))]);
    expect(both[0]).toBe(both[1]);
    expect(readdirSync(streams())).toHaveLength(before + 1);

    appendFileSync(at("b.ts"), await Bun.file(at("a.ts")).bytes());
    // Cancelled while it's made: that call fails, and the one waiting for it makes its own.
    const stop = new AbortController();
    const first = cancellable(stop.signal, () => seekable(at("b.ts")));
    const second = seekable(at("b.ts"));
    stop.abort();
    await expect(first).rejects.toThrow();
    const again = await second;
    expect(again).not.toBe(both[0]);
    expect(existsSync(again)).toBe(true);
    expect(readdirSync(streams()).filter((f) => f.includes("part"))).toEqual([]);
    expect(readdirSync(streams())).toHaveLength(before + 2);
  }, 60_000);

  test("two engines that ask together make one copy", async () => {
    copyFileSync(at("a.ts"), at("c.ts"));
    const before = readdirSync(streams()).length;
    const code = `const { seekable } = await import(${JSON.stringify(join(import.meta.dir, "../src/inspect/stream.ts"))}); console.log(await seekable(${JSON.stringify(at("c.ts"))}))`;
    const ask = () =>
      Bun.spawn([process.execPath, "-e", code], { env: process.env, stdout: "pipe" });
    const said = await Promise.all([ask(), ask(), ask()].map((p) => new Response(p.stdout).text()));
    expect(new Set(said).size).toBe(1);
    expect(existsSync((said[0] as string).trim())).toBe(true);
    expect(readdirSync(streams())).toHaveLength(before + 1);
    // One that crashed while it was copying isn't waited for.
    rmSync((said[0] as string).trim());
    const crashed = Bun.spawn([process.execPath, "-e", ""]);
    await crashed.exited;
    writeFileSync(`${(said[0] as string).trim()}.part`, String(crashed.pid));
    expect(await seekable(at("c.ts"))).toBe((said[0] as string).trim());
  }, 60_000);

  test("one whose frames are off their places holds the frame on screen at its start", async () => {
    // Every third frame missing, so 2.4 s can be in a gap.
    for (const [name, to] of [
      ["gaps.mp4", []],
      ["gaps.ts", ["-f", "mpegts"]],
    ] as const) {
      run(
        "-i",
        at("a.mp4"),
        "-vf",
        "select='mod(n,3)'",
        "-fps_mode",
        "passthrough",
        "-c:v",
        "libx264",
        "-g",
        "40",
        "-c:a",
        "copy",
        ...to,
        at(name),
      );
    }
    const clips = [
      { from: 2.41, to: 3.41 },
      { from: 12.03, to: 13.03 },
    ];
    const [got, want] = [
      numbers(await cut("gaps.ts", clips)),
      numbers(await cut("gaps.mp4", clips)),
    ];
    expect(got).toHaveLength(60);
    expect(want).toHaveLength(60);
    expect(got.filter((v, i) => Math.abs(v - (want[i] as number)) > 2)).toEqual([]);
  }, 60_000);

  test("one with its first sound 10 MB in keeps it", async () => {
    // Noise nothing can compress, so half a second of picture before the sound is over 10 MB.
    run(
      ...[
        "-f",
        "lavfi",
        "-i",
        "nullsrc=s=1920x1080:r=30:d=1,geq=lum='random(1)*255':cb=128:cr=128",
      ],
      ...["-itsoffset", "0.8", "-f", "lavfi", "-i", "sine=d=0.2"],
      ...["-c:v", "libx264", "-preset", "ultrafast", "-qp", "4", "-pix_fmt", "yuv420p"],
      ...["-c:a", "aac", "-f", "mpegts", at("dense.ts")],
    );
    expect(statSync(at("dense.ts")).size).toBeGreaterThan(20e6);
    expect((await probe(await seekable(at("dense.ts")))).audio).toBe(true);
  }, 60_000);

  test("one that can't be copied says so", async () => {
    writeFileSync(
      at("junk.ts"),
      Buffer.concat(Array.from({ length: 50 }, () => Buffer.from([0x47, ...Array(187).fill(0)]))),
    );
    await expect(
      render(at("junk.ts"), [{ from: 0, to: 1 }], { out: at("junk.mp4") }),
    ).rejects.toThrow(/Convert it to an MP4/);
    expect(existsSync(at("junk.mp4"))).toBe(false);
  });
});
