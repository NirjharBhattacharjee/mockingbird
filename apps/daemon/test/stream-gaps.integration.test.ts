import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clockOf } from "../src/inspect/clock.ts";
import { lengthOnOneClock, seekable, startsAgain } from "../src/inspect/stream.ts";
import { mcpTools } from "../src/mcp/tools.ts";

/**
 * An MPEG-TS that dropped, or was joined from two, plays with the gaps the recording has and no
 * others (#1231). The picture is white and there's a tone in every other second, together.
 */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("gaps in a .ts (integration)", () => {
  const dir = mkdtempSync(join(tmpdir(), "mb-gaps-"));
  const at = (name: string) => join(dir, name);
  const home = process.env.MOCKINGBIRD_HOME;
  const tools = mcpTools(
    async () => ({}),
    () => {},
  );
  const call = (name: string, args: Record<string, unknown>) =>
    (tools.find((t) => t.name === name) as (typeof tools)[number]).run(args);
  const run = (cmd: string, ...args: string[]) => {
    const p = Bun.spawnSync([cmd, "-v", "error", ...args]);
    if (p.exitCode !== 0) throw new Error(p.stderr.toString());
    return p.stdout;
  };
  const make = (name: string, seconds: number, ...more: string[]) =>
    run(
      ...(["ffmpeg", "-nostdin", "-y", "-f", "lavfi", "-i"] as const),
      `color=black:s=320x180:r=25:d=${seconds},format=gray,geq=lum='16+200*mod(floor(T),2)'`,
      ...[
        "-f",
        "lavfi",
        "-i",
        `aevalsrc='0.5*sin(2*PI*440*t)*mod(floor(t),2)':s=48000:d=${seconds}`,
      ],
      ...[
        "-pix_fmt",
        "yuv420p",
        "-c:v",
        "mpeg2video",
        "-g",
        "5",
        "-bf",
        "2",
        "-c:a",
        "ac3",
        ...more,
      ],
      ...["-f", "mpegts", at(name)],
    );
  /** Each picture of `file`, as its brightness, in the order it's shown. */
  const frames = (file: string) => [
    ...run(
      ...(["ffmpeg", "-nostdin", "-i", file, "-map", "0:v:0", "-vf", "scale=1:1"] as const),
      ...["-fps_mode", "passthrough", "-pix_fmt", "gray", "-f", "rawvideo", "-"],
    ),
  ];
  const join2 = (name: string, ...parts: (string | Uint8Array)[]) =>
    writeFileSync(
      at(name),
      Buffer.concat(parts.map((p) => (typeof p === "string" ? readFileSync(at(p)) : p))),
    );
  /** `file` without what's from `from` to `to` seconds, its clock going on: cut at keyframes. */
  const without = (file: string, from: number, to: number) => {
    const rows = run(
      ...([
        "ffprobe",
        "-select_streams",
        "v",
        "-show_entries",
        "packet=pts_time,pos,flags",
      ] as const),
      ...["-of", "csv=p=0", at(file)],
    );
    const keys = rows
      .toString()
      .split("\n")
      .map((r) => r.split(","))
      .filter((r) => r[2]?.includes("K"));
    const byte = (t: number) => Number(keys.find(([pts]) => Number(pts) >= t + 1.4)?.[1]);
    const all = readFileSync(at(file));
    return Buffer.concat([all.subarray(0, byte(from)), all.subarray(byte(to))]);
  };

  /** `file` with its sound stored `by` seconds later than it was, or earlier, and every time as it was. */
  const stored = (name: string, file: string, by: number) => {
    const rows = run(
      ...(["ffprobe", "-select_streams", "v", "-show_entries", "packet=dts_time,pos"] as const),
      ...["-of", "csv=p=0", at(file)],
    );
    const seen = rows
      .toString()
      .split("\n")
      .filter(Boolean)
      .map((r) => r.split(",").map(Number) as [number, number]);
    const all = readFileSync(at(file));
    const packets = Array.from({ length: all.length / 188 }, (_, n) => {
      const packet = all.subarray(n * 188, (n + 1) * 188);
      const time = seen.findLast(([, pos]) => pos <= n * 188)?.[0] ?? Number.NEGATIVE_INFINITY;
      const sound = (packet.readUInt16BE(1) & 0x1fff) === 0x101;
      return { packet, time: time + (sound ? by : 0) };
    });
    packets.sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
    writeFileSync(at(name), Buffer.concat(packets.map((p) => p.packet)));
  };

  beforeAll(() => {
    process.env.MOCKINGBIRD_HOME = at("home");
    make("eight.ts", 8);
    make("ten.ts", 10);
    for (const [way, by] of [
      ["late", 2],
      ["early", -2],
    ] as const) {
      stored(`eight-${way}.ts`, "eight.ts", by);
      stored(`ten-${way}.ts`, "ten.ts", by);
      join2(`joined-${way}.ts`, `eight-${way}.ts`, `ten-${way}.ts`);
    }
    make("quiet.ts", 8, "-an");
    join2("sound-later.ts", "quiet.ts", "ten-early.ts");
    make("other.ts", 10, "-mpegts_start_pid", "0x200");
    make("program.ts", 10, "-mpegts_start_pid", "0x200", "-mpegts_pmt_start_pid", "0x1100");
    make("long.ts", 40);
    join2("joined.ts", "eight.ts", "ten.ts");
    join2("tracks.ts", "eight.ts", "other.ts");
    join2("programs.ts", "eight.ts", "program.ts");
    make("small.ts", 10, "-mpegts_start_pid", "0x200", "-vf", "scale=160:90");
    join2("sizes.ts", "eight.ts", "small.ts");
    join2("back-again.ts", "eight.ts", "other.ts", "eight.ts");
    writeFileSync(at("gap3.ts"), without("long.ts", 8, 11));
    writeFileSync(at("gap12.ts"), without("long.ts", 15, 27));
    join2("both.ts", "gap3.ts", "ten.ts");
    // It drops 6 s in, and its clock starts again 3 s back.
    const start = readFileSync(at("eight.ts"));
    make("back.ts", 10, "-output_ts_offset", "3");
    join2("dropped.ts", start.subarray(0, Math.round(start.length * 0.76)), "back.ts");
    // 12 s that really passed, then 8 s back: no limit suits both.
    make("early.ts", 10, "-output_ts_offset", "32");
    join2("neither.ts", "gap12.ts", "early.ts");
  }, 60_000);
  afterAll(() => {
    if (home === undefined) delete process.env.MOCKINGBIRD_HOME;
    else process.env.MOCKINGBIRD_HOME = home;
    rmSync(dir, { recursive: true, force: true });
  });

  /** Each stretch of over half a second with no `kind` in `file`, and when the last of it is. */
  const played = (file: string, kind: "v" | "a") => {
    const times = run(
      ...(["ffprobe", "-select_streams", `${kind}:0`, "-show_entries", "packet=dts_time"] as const),
      ...["-of", "csv=p=0", file],
    )
      .toString()
      .split("\n")
      .filter(Boolean)
      .map(Number.parseFloat);
    const holes = times.flatMap((t, i) =>
      i && t - (times[i - 1] as number) > 0.5 ? [Math.round(times[i - 1] as number)] : [],
    );
    return { holes, end: times.at(-1) ?? 0 };
  };
  /** How far the tone's starts are from the picture's, at most, over all of `file`. */
  const apart = (file: string) => {
    const white = [
      ...run(
        ...(["ffmpeg", "-nostdin", "-i", file, "-an", "-vf", "fps=100,scale=1:1"] as const),
        ...["-pix_fmt", "gray", "-f", "rawvideo", "-"],
      ),
    ].map((v) => v > 128);
    const pcm = run(
      ...([
        "ffmpeg",
        "-nostdin",
        "-i",
        file,
        "-vn",
        "-af",
        "aresample=8000:async=1:first_pts=0",
      ] as const),
      ...["-ac", "1", "-f", "s16le", "-"],
    );
    const s = new Int16Array(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.length));
    const loud = Array.from({ length: Math.floor(s.length / 80) }, (_, i) =>
      s.subarray(i * 80, i * 80 + 80).some((v) => Math.abs(v) > 1500),
    );
    const starts = (on: boolean[]) =>
      on.flatMap((v, i) => (v && i > 30 && !on.slice(i - 30, i).some(Boolean) ? [i / 100] : []));
    const [seen, heard] = [starts(white), starts(loud)];
    expect(seen.length).toBeGreaterThan(5);
    return Math.max(...seen.map((t) => Math.min(...heard.map((h) => Math.abs(h - t)))));
  };

  test.each([
    ["two recordings joined", "joined.ts", 18, []],
    ["two whose sound is stored 2 s late", "joined-late.ts", 18, []],
    ["two whose sound is stored 2 s early", "joined-early.ts", 18, []],
    ["a stream that dropped, its clock 3 s back", "dropped.ts", 16, []],
    ["3 s missing, the clock going on", "gap3.ts", 40, [8]],
    ["12 s missing, the clock going on", "gap12.ts", 40, [15]],
    ["3 s missing, then another recording", "both.ts", 50, [8]],
  ] as const)(
    "%s",
    async (_, name, seconds, holes) => {
      const file = await seekable(at(name));
      for (const kind of ["v", "a"] as const) {
        const got = played(file, kind);
        expect([kind, got.holes]).toEqual([kind, [...holes]]);
        expect(Math.abs(got.end - seconds)).toBeLessThan(0.4);
      }
      expect(apart(file)).toBeLessThan(0.1);
      expect(Math.abs((await lengthOnOneClock(at(name))) - seconds)).toBeLessThan(0.4);
      expect((await clockOf(at(name))).gaps).toEqual([]);
      expect(await call("scenes", { path: at(name) })).not.toContain("Note:");
    },
    60_000,
  );

  test("AC-3 with no picture whose clock jumps 10 minutes on is another recording (#1233)", async () => {
    for (const [name, seconds, from] of [
      ["one.ts", 8, 0],
      ["later.ts", 10, 600],
    ] as const)
      run(
        ...(["ffmpeg", "-nostdin", "-y", "-f", "lavfi", "-i", `sine=d=${seconds}`] as const),
        ...["-c:a", "ac3", "-output_ts_offset", String(from), "-f", "mpegts", at(name)],
      );
    join2("sound.ts", "one.ts", "later.ts");
    expect(await startsAgain(at("sound.ts"))).toBe(true);
    const { holes, end } = played(await seekable(at("sound.ts")), "a");
    expect([holes, Math.round(end)]).toEqual([[], 18]);
  });

  test("a file that never dropped is read as ffmpeg reads it, however its sound is stored", async () => {
    for (const name of ["eight.ts", "eight-late.ts", "eight-early.ts"])
      expect(await clockOf(at(name))).toEqual({ again: false, limit: 10, gaps: [] });
  });

  test("a first recording with no sound doesn't put the next one's far from it", async () => {
    // Its sound begins 8 s back from the picture before it, and 2 s from its own.
    const { again, limit } = await clockOf(at("sound-later.ts"));
    expect([again, Math.round(limit)]).toEqual([true, 3]);
    expect(played(await seekable(at("sound-later.ts")), "v").holes).toEqual([]);
  });

  test("only a file ffmpeg reads at the wrong times is read through a copy for its sound", async () => {
    const names = ["eight.ts", "long.ts", "gap3.ts", "gap12.ts", "joined.ts", "dropped.ts"];
    expect(await Promise.all(names.map((n) => startsAgain(at(n))))).toEqual([
      ...[false, false, false, true, true, true],
    ]);
  });

  test("where no limit suits all of it, picture and sound stay together and the tools say where", async () => {
    const file = await seekable(at("neither.ts"));
    expect(apart(file)).toBeLessThan(0.1);
    const { holes } = played(file, "v");
    expect(holes[0]).toBe(15);
    const { gaps } = await clockOf(at("neither.ts"));
    expect(gaps.map((g) => Math.round(g.at))).toEqual(holes.slice(1));
    expect(gaps).toHaveLength(1);
    expect(await call("scenes", { path: at("neither.ts") })).toMatch(
      /nothing in it for 8\.\d s at \[00:(39|40)\.\d\d\]/,
    );
  }, 60_000);

  test.each([
    ["tracks.ts", ["eight.ts", "other.ts"], 18],
    ["programs.ts", ["eight.ts", "program.ts"], 18],
    ["back-again.ts", ["eight.ts", "other.ts", "eight.ts"], 26],
  ] as const)(
    "a recording joined on with other track numbers plays with the rest (#1271): %s",
    async (name, parts, seconds) => {
      expect(await startsAgain(at(name))).toBe(true);
      const file = await seekable(at(name));
      for (const kind of ["v", "a"] as const) {
        const got = played(file, kind);
        expect([kind, got.holes]).toEqual([kind, []]);
        expect(Math.abs(got.end - seconds)).toBeLessThan(0.4);
      }
      expect(frames(file)).toEqual(parts.flatMap((part) => frames(at(part))));
      expect(apart(file)).toBeLessThan(0.1);
      expect(Math.abs((await lengthOnOneClock(at(name))) - seconds)).toBeLessThan(0.4);
      for (const tool of ["frames", "scenes", "measure"])
        expect(await call(tool, { path: at(name) })).not.toContain("Note:");
    },
    60_000,
  );

  test("one joined on that's another size is still said, and how to use it", async () => {
    const said = await call("scenes", { path: at("sizes.ts") });
    expect(said).toMatch(/(9\.9|10\.0) s of picture after that isn't used/);
    const args = said.match(/ffmpeg (-skip_initial_bytes \d+ -i) in\.ts (-c copy) rest\.ts/);
    const [, from = "", copy = ""] = args ?? [];
    run("ffmpeg", "-y", ...from.split(" "), at("sizes.ts"), ...copy.split(" "), at("rest.ts"));
    for (const kind of ["v", "a"] as const)
      expect(Math.abs(played(await seekable(at("rest.ts")), kind).end - 10)).toBeLessThan(0.2);
  }, 60_000);
});
