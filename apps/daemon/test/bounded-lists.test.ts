import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clipsFrom, MAX_PAUSES, type Pause, pauseReport } from "../src/inspect/pauses.ts";
import { inspectTools } from "../src/inspect/tools.ts";

const tool = (name: string) => {
  const found = inspectTools.find((t) => t.name === name);
  if (!found) throw new Error(`No ${name} tool`);
  return found;
};

describe("pauseReport (#355)", () => {
  const opts = { min: 0.4, margin: 0.1 };
  const some = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ start: i * 2 + 1, end: i * 2 + 1.5, length: 0.5 }));

  test("leads with a count and the columns", () => {
    const text = pauseReport(some(2), 0, 6, opts);
    expect(text.split("\n")[0]).toBe("2 pauses, start end length (s):");
    expect(text).toContain("\n1.00 1.50 0.50\n3.00 3.50 0.50\n");
    expect(pauseReport(some(1), 0, 6, opts)).toStartWith("1 pause, start end length (s):");
  });

  test("lists at most MAX_PAUSES, stops the clips there and says where to call again", () => {
    const found = some(MAX_PAUSES + 50);
    const text = pauseReport(found, 0, 400, opts);
    expect(text.split("\n")[0]).toBe(`${MAX_PAUSES + 50} pauses, start end length (s):`);
    expect(text.split("\n").filter((l) => /^\d+\.\d\d \d+\.\d\d /.test(l))).toHaveLength(
      MAX_PAUSES,
    );
    const stop = found[MAX_PAUSES]?.start.toFixed(2);
    expect(text).toContain(
      `50 more pauses left out, and the clips stop at ${stop} s. Call again with \`from\`: ${stop} for the rest.`,
    );
    const clips = JSON.parse(text.split("clips: ")[1] ?? "[]") as { to: number }[];
    expect(clips.at(-1)?.to).toBe(Number(stop) + opts.margin);
  });

  test("the clips of two pages join into the unpaged clips, none keeping a pause", () => {
    const found = some(MAX_PAUSES + 50);
    const clipsOf = (text: string) =>
      JSON.parse(text.split("clips: ")[1] ?? "[]") as { from: number; to: number }[];
    const whole = clipsFrom(found, 0, 400, opts);
    const next = found[MAX_PAUSES];
    if (!next) throw new Error("no next pause");
    // What silencedetect finds scanning from next.start: that pause at the start, then the rest.
    const rest = found.slice(MAX_PAUSES);
    const first = clipsOf(pauseReport(found, 0, 400, opts));
    const second = clipsOf(pauseReport(rest, next.start, 400, opts));
    expect(second[0]?.from).toBe(next.end - opts.margin);
    expect([...first, ...second]).toEqual(whole);
  });

  describe("page breaks that don't match the unpaged clips", () => {
    const fromOf = (text: string) => text.match(/`from`: ([\d.]+) for the rest/)?.[1];
    const clipsOf = (text: string) =>
      JSON.parse(text.split("clips: ")[1] ?? "[]") as { from: number; to: number }[];
    // Pages through `found` as the tool would: each call rescans from the `from` it was given.
    const paged = (
      found: Pause[],
      pageOpts: { min: number; margin: number; shortest?: number },
    ) => {
      const clips: { from: number; to: number }[] = [];
      let rest = found;
      let from = 0;
      for (let calls = 0; calls < 10; calls++) {
        const text = pauseReport(rest, from, 400, pageOpts);
        clips.push(...clipsOf(text));
        const again = fromOf(text);
        if (!again) return clips;
        from = Number(again);
        rest = rest.filter((p) => p.start >= from);
      }
      throw new Error("never finished");
    };
    const lead = some(MAX_PAUSES);
    const later = Array.from({ length: 20 }, (_, i) => ({
      start: 205 + i * 2,
      end: 205.5 + i * 2,
      length: 0.5,
    }));

    test("a boundary pause the rounded numbers make too short is not a break", () => {
      // Raw 201.006-201.401 rounds to 201.01-201.4: length 0.4, but 0.39 apart.
      const found = [...lead, { start: 201.01, end: 201.4, length: 0.4 }, ...later];
      expect(paged(found, opts)).toEqual(clipsFrom(found, 0, 400, opts));
    });

    test("a short piece before the break is not cut off from the clip it joins", () => {
      const found = [
        ...some(MAX_PAUSES - 1),
        { start: 200.4, end: 200.95, length: 0.55 },
        { start: 201, end: 201.5, length: 0.5 },
        ...later,
      ];
      expect(paged(found, opts)).toEqual(clipsFrom(found, 0, 400, opts));
    });

    test("a break pause so close to `shortest` that the rescan could miss it is skipped", () => {
      const found = [...lead, { start: 201.01, end: 201.42, length: 0.41 }, ...later];
      const text = pauseReport(found, 0, 400, { ...opts, shortest: 0.4 });
      expect(Number(fromOf(text))).toBeLessThan(201);
    });
  });

  test("no clip starts before `from`, with a pause shorter than the margin at the start", () => {
    const clips = clipsFrom([{ start: 0, end: 0.1, length: 0.1 }], 0, 5, {
      min: 0.05,
      margin: 0.15,
    });
    expect(clips).toEqual([{ from: 0, to: 5 }]);
  });

  test("speech before a pause that starts a little after `from` is kept", () => {
    const clips = clipsFrom([{ start: 0.04, end: 0.54, length: 0.5 }], 0, 5, opts);
    expect(clips).toEqual([{ from: 0, to: 5 }]);
  });

  test("with no pauses it still says so and keeps the whole range as a clip", () => {
    expect(pauseReport([], 0, 5, opts)).toBe('no pauses\n\nclips: [{"from":0,"to":5}]');
  });
});

describe.skipIf(!Bun.which("ffmpeg"))("scenes and pauses on a file (needs ffmpeg)", () => {
  const dir = mkdtempSync(join(tmpdir(), "mb-bounded-"));
  const flicker = join(dir, "flicker.mp4");
  const gaps = join(dir, "gaps.wav");
  // In beforeAll: a skipped describe's body still runs, and ffmpeg isn't there to spawn.
  beforeAll(() => {
    // Two black frames, two white, and on: a hard cut every 1/15 s, about 150 in 10 s. (scdet scores a change
    // against the one before it, so a cut on every frame would score none.)
    Bun.spawnSync([
      ...["ffmpeg", "-loglevel", "error", "-f", "lavfi"],
      ...["-i", "color=c=black:size=160x90:rate=30:duration=10"],
      ...["-vf", "geq=lum='255*mod(floor(N/2),2)':cb=128:cr=128", "-pix_fmt", "yuv420p", flicker],
    ]);
    Bun.spawnSync([
      ...["ffmpeg", "-loglevel", "error", "-f", "lavfi"],
      ...["-i", "sine=frequency=300:duration=6,volume='gt(sin(2*PI*t*0.35),0)':eval=frame", gaps],
    ]);
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  test("scenes refuses a threshold that lists every frame", async () => {
    // At 0 this clip listed a cut on every one of its frames, 593 on a 20 s one.
    for (const threshold of [0, 0.2, -1])
      await expect(
        (async () => tool("scenes").run({ path: flicker, threshold }))(),
      ).rejects.toThrow("threshold must be from 0.5 to 100");
  });

  test("scenes lists 100 cuts, counts them all and says where to go on from", async () => {
    const text = await tool("scenes").run({ path: flicker });
    const lines = text.split("\n");
    expect(lines[0]).toMatch(/: 1\d\d cuts from 00:00\.00 to 00:10\.00/);
    expect(lines.filter((l) => l.startsWith("["))).toHaveLength(100);
    const left = text.match(/\n\n(\d+) more cuts left out\. Call again with `from`: ([\d.]+) /);
    expect(Number(left?.[1])).toBeGreaterThan(30);
    // The `from` it names is where the 101st cut is, so the second call opens on it.
    const next = await tool("scenes").run({ path: flicker, from: Number(left?.[2]) });
    expect(next.split("\n")[1]).toMatch(/^\[00:0[5-9]\.\d\d\]/);
  }, 60_000);

  test("scenes with few cuts has no left-out note", async () => {
    expect(await tool("scenes").run({ path: flicker, from: 0, to: 1 })).not.toContain("left out");
  }, 60_000);

  test("pauses gives its header, the pauses and the clips", async () => {
    const text = await tool("pauses").run({ path: gaps, from: 0.5, to: 5.5 });
    expect(text).toStartWith(
      "2 pauses, start end length (s):\n1.44 2.88 1.44\n4.30 5.50 1.20\n\nclips: ",
    );
  });
});
