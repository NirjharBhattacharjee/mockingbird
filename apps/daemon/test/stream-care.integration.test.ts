import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GRADE_DEFAULTS } from "@mockingbird/grade";
import { cancellable } from "@mockingbird/motion/children";
import { check } from "@mockingbird/timeline";
import type { Timeline } from "@mockingbird/wire";
import { matchFiles } from "../src/colour/match.ts";
import { see } from "../src/colour/see.ts";
import { frames } from "../src/inspect/frames.ts";
import { probe } from "../src/inspect/probe.ts";
import { seekable } from "../src/inspect/stream.ts";
import { inspectTools } from "../src/inspect/tools.ts";
import { exportProject } from "../src/project/export.ts";
import { render } from "../src/render/cut.ts";
import { renderProject } from "../src/render/project.ts";
import { still } from "../src/workspace/stills.ts";
import { withRate } from "../src/workspace/timeline-view.ts";

/** What an MPEG-TS's copy costs, and what goes wrong around it (#900): when one's made, and what isn't left behind. */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("copies of MPEG-TS footage", () => {
  let dir = "";
  const at = (name: string) => join(dir, name);
  const saved = process.env.MOCKINGBIRD_HOME;
  const run = (...args: string[]) => {
    const p = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", "-y", ...args]);
    if (p.exitCode !== 0) throw new Error(p.stderr.toString());
    return p.stdout;
  };
  const streams = () => join(process.env.MOCKINGBIRD_HOME as string, "cache", "streams");
  const copies = () => (existsSync(streams()) ? readdirSync(streams()) : []);
  const lock = () => join(streams(), "one-at-a-time.part");

  /** The number each frame of `file` shows, in ten stripes. */
  const numbers = (file: string, ...more: string[]) => {
    const vf = ["-vf", "scale=10:1:flags=area", "-fps_mode", "passthrough"];
    const raw = run(...more, "-i", file, ...vf, "-f", "rawvideo", "-pix_fmt", "gray", "-");
    return Array.from({ length: raw.length / 10 }, (_, i) =>
      [...raw.subarray(i * 10, i * 10 + 10)].reduce((n, v, bit) => n + (v > 128 ? 1 << bit : 0), 0),
    );
  };
  /** When the first click of `file` from `from` on is, in seconds. */
  const click = (file: string, from = 0) => {
    const raw = run(
      "-ss",
      `${from}`,
      "-i",
      file,
      "-vn",
      "-ac",
      "1",
      "-ar",
      "8000",
      "-f",
      "s16le",
      "-",
    );
    const s = new Int16Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
    return from + s.findIndex((v) => Math.abs(v) > 6000) / 8000;
  };

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mb-care-"));
    process.env.MOCKINGBIRD_HOME = join(dir, "home");
    const bits = "235*mod(floor(N/pow(2,floor(X*10/W))),2)";
    run(
      ...[
        "-f",
        "lavfi",
        "-i",
        `color=black:s=320x180:r=30:d=12,format=yuv420p,geq=lum='${bits}':cb=128:cr=128`,
      ],
      // A click at the start of every second.
      ...["-f", "lavfi", "-i", "aevalsrc='if(lt(mod(t,1),0.02),0.8,0)':s=48000:d=12"],
      ...["-c:v", "libx264", "-preset", "ultrafast", "-bf", "2", "-g", "60", "-sc_threshold", "0"],
      ...["-pix_fmt", "yuv420p", "-c:a", "aac", at("a.mp4")],
    );
    run("-i", at("a.mp4"), "-c", "copy", "-f", "mpegts", at("a.ts"));
    writeFileSync(
      at("twice.ts"),
      Buffer.concat([readFileSync(at("a.ts")), readFileSync(at("a.ts"))]),
    );
  }, 60_000);
  afterAll(() => {
    if (saved === undefined) delete process.env.MOCKINGBIRD_HOME;
    else process.env.MOCKINGBIRD_HOME = saved;
    rmSync(dir, { recursive: true, force: true });
  });

  test("a library's thumbnails and opening a thread make none, and the rate they say is the render's", async () => {
    for (const n of [1, 2, 3]) {
      copyFileSync(at("a.ts"), at(`card${n}.ts`));
      const jpg = await still(join(dir, "home"), at(`card${n}.ts`), 0, 320);
      expect(numbers(jpg as string)).toEqual([0]);
    }
    const lists = { clips: [], texts: [], inserts: [], sound: [] };
    const bare: Timeline = { name: "Main", length: 1, captions: false, ...lists };
    for (const name of ["a.ts", "twice.ts"]) {
      const p = check({
        ...{ version: 1, texts: [], inserts: [], audio: [] },
        clips: [{ id: "a", path: name, from: 0, to: 1 }],
      });
      expect((await withRate(bare, at("p.json"), p)).fps).toBe(30);
    }
    expect(copies()).toEqual([]);
    expect((await probe(await seekable(at("twice.ts")))).fps).toBe(30);
  }, 60_000);

  test("they're made one at a time, and a call that's cancelled while it waits stops waiting", async () => {
    const names = [1, 2, 3, 4, 5].map((n) => `queue${n}.ts`);
    for (const n of names) copyFileSync(at("twice.ts"), at(n));
    const before = copies().length;
    let most = 0;
    const look = setInterval(() => {
      most = Math.max(
        most,
        copies().filter((f) => f.endsWith(".part") && f.includes("copy")).length,
      );
    }, 1);
    await Promise.all(names.map((n) => still(join(dir, "home"), at(n), 1, 64)));
    clearInterval(look);
    expect(most).toBe(1);
    expect(copies()).toHaveLength(before + 5);

    writeFileSync(lock(), String(process.pid)); // another call's, still going
    copyFileSync(at("a.ts"), at("waits.ts"));
    const stop = new AbortController();
    const asked = cancellable(stop.signal, () => seekable(at("waits.ts")));
    setTimeout(() => stop.abort(), 100);
    const since = performance.now();
    await expect(asked).rejects.toThrow();
    expect(performance.now() - since).toBeLessThan(1000);

    // One that's deleted while it waits its turn says that, and leaves nothing.
    const gone = seekable(at("waits.ts"));
    rmSync(at("waits.ts"));
    rmSync(lock());
    await expect(gone).rejects.toThrow("was moved or deleted while it was being read");
    expect(copies()).toHaveLength(before + 5);
  }, 60_000);

  test("one ffmpeg can't copy isn't tried again for every still", async () => {
    writeFileSync(
      at("junk.ts"),
      Buffer.concat(Array.from({ length: 50 }, () => Buffer.from([0x47, ...Array(187).fill(0)]))),
    );
    const first = await seekable(at("junk.ts")).catch((e) => e);
    const again = await seekable(at("junk.ts")).catch((e) => e);
    expect(first.message).toContain("Convert it to an MP4");
    expect(again).toBe(first);
  });

  test("one that starts between keyframes keeps its zero, so its picture, sound and words agree", async () => {
    // From frame 40 on, its first keyframe being 60, and its sound sixteen frames later than its picture.
    const all = readFileSync(at("a.ts"));
    const packets = Array.from({ length: all.length / 188 }, (_, i) =>
      all.subarray(i * 188, i * 188 + 188),
    );
    const pid = (p: Buffer) => (((p[1] as number) & 31) << 8) | (p[2] as number);
    const starts = packets.flatMap((p, i) =>
      pid(p) === 256 && (p[1] as number) & 0x40 ? [i] : [],
    );
    const [start, sound] = [starts[40] as number, starts[56] as number];
    const tables = packets
      .slice(0, 40)
      .filter((p) => [0, 17, 4096].includes(pid(p)))
      .slice(0, 3);
    const rest = packets.filter((p, i) => i >= start && !(pid(p) === 257 && i < sound));
    writeFileSync(at("mid.ts"), Buffer.concat([...tables, ...rest]));

    // The words are heard in the file itself: its clicks are what they'd be timed by.
    const said = click(at("mid.ts"), 1.1);
    const copy = await seekable(at("mid.ts"));
    expect(Math.abs(click(copy, 1.1) - said)).toBeLessThan(0.03);
    const out = await render(at("mid.ts"), [{ from: 0, to: 4 }], { out: at("mid.mp4") });
    const cut = out.split(" (")[0] as string;
    expect(Math.abs(click(cut, 1.1) - said)).toBeLessThan(0.03);
    // A second's first frame is on screen at its click.
    const seen = numbers(cut);
    const second = seen[Math.round(said * 30)] as number;
    expect(Math.abs(second - Math.round(second / 30) * 30)).toBeLessThanOrEqual(1);
    expect(seen).toHaveLength(120);
    expect(seen.slice(0, 18).every((n) => n === 60)).toBe(true); // the first there is to show, until its time
  }, 60_000);

  test("a picture a .mov can't hold is still read, at its frame", async () => {
    run(
      "-i",
      at("a.mp4"),
      "-c:v",
      "vc2",
      "-pix_fmt",
      "yuv422p10le",
      "-an",
      "-f",
      "mpegts",
      at("vc2.ts"),
    );
    const said = await frames(at("vc2.ts"), 5, { from: 7, to: 7.1 });
    const shown = numbers(said.split("] ")[1] as string)[0] as number;
    expect(Math.abs(shown - 210)).toBeLessThanOrEqual(1);
  }, 60_000);

  test("one whose clock starts again is measured, tracked and matched in its second half", async () => {
    const tool = (name: string) =>
      inspectTools.find((t) => t.name === name) as (typeof inspectTools)[0];
    const box = { x: 0.4, y: 0.4, w: 0.2, h: 0.2 };
    const points = await tool("track").run({
      path: at("twice.ts"),
      from: 15,
      to: 16,
      box,
    } as never);
    expect((points as string).match(/"at"/g)?.length).toBeGreaterThan(3);
    const report = await tool("scopes").run({ path: at("twice.ts"), from: 15, to: 16 } as never);
    expect(report).toContain("luma");
    const shot = { id: "a", path: at("twice.ts"), from: 15, to: 16, base: { ...GRADE_DEFAULTS } };
    expect(await see(shot)).toBeDefined();
    const matched = await matchFiles({ reference: shot, clip: shot, luts: at("luts") });
    expect(matched.grade).toBeDefined();
    const clips = [{ id: "a", path: "twice.ts", from: 15, to: 16 }];
    writeFileSync(at("twice.json"), JSON.stringify({ version: 1, clips }));
    await exportProject(at("twice.json"), "otio", dir);
    const otio = JSON.stringify(JSON.parse(readFileSync(at("twice.otio"), "utf8")));
    const long = [...otio.matchAll(/"available_range":.*?"duration":\{[^}]*?"value":([\d.]+)/g)];
    expect(Number(long[0]?.[1])).toBeGreaterThan(700); // 24 s of 30 a second;
  }, 60_000);

  test("a render's answer names the rate it took when the project sets none", async () => {
    const clips = [{ id: "a", path: "a.ts", from: 0, to: 1 }];
    writeFileSync(at("none.json"), JSON.stringify({ version: 1, clips }));
    writeFileSync(at("set.json"), JSON.stringify({ version: 1, fps: 25, clips }));
    expect(await renderProject(at("none.json"), () => {})).toContain("30 frames a second, a.ts's");
    expect(await renderProject(at("set.json"), () => {})).not.toContain("frames a second");
  }, 60_000);
});
