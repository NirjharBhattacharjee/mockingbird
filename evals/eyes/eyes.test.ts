import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gains } from "../../packages/grade/src/film-aims.ts";
import { doubtsIn } from "./call.ts";
import { type Fault, gains as faultGains, NONE, planted, through } from "./fault.ts";
import { type Answers, agreed } from "./labels.ts";
import { keyFolder, neutral } from "./make.ts";
import { type Cast, castLeft, engineAt } from "./measure.ts";
import { faulty, plant, projects } from "./plan.ts";
import { effectsOf, votesIn } from "./result.ts";
import { type Arm, bar, barTable, missedBy, perClip, type Row, right, table } from "./score.ts";

const stops = (v: number, was: number) => 2.4 * Math.log2(v / was);

test("no fault leaves every value as it was, and a fault moves a grey by just its stops", () => {
  for (let v = 0; v <= 1; v += 0.05) expect(through(v, 1)).toBeCloseTo(v, 6);
  const [r, g, b] = planted([0.4, 0.4, 0.4], { warm: 0.8, green: 0, exposure: -1 });
  expect(stops(r, 0.4) - stops(b, 0.4)).toBeCloseTo(0.8, 5);
  const luma = 0.2126 * r ** 2.4 + 0.7152 * g ** 2.4 + 0.0722 * b ** 2.4;
  expect(Math.log2(luma / 0.4 ** 2.4)).toBeCloseTo(-1, 5);
  const [r2, g2, b2] = planted([0.4, 0.4, 0.4], { ...NONE, green: 0.3 });
  expect(stops(g2, 0.4) - (stops(r2, 0.4) + stops(b2, 0.4)) / 2).toBeCloseTo(0.3, 5);
  const k = faultGains({ warm: 1, green: 0.4, exposure: 0 });
  expect(0.2126 * k[0] + 0.7152 * k[1] + 0.0722 * k[2]).toBeCloseTo(1, 9);
});

test("no cast takes the greys it's read on to where a grade's rolloff starts", () => {
  for (const warm of [-1.5, 0, 1.5])
    for (const green of [-0.5, 0, 0.5])
      expect(Math.max(...planted([0.45, 0.45, 0.45], { warm, green, exposure: 0 }))).toBeLessThan(
        0.65,
      );
});

test("a clip with white parts is never made too dark", () => {
  const { run } = projects(VIDEOS);
  for (const [i, c] of run.flatMap((p) => p.clips).entries()) c.bright = i % 2 === 0;
  for (const seed of [1, 2, 3]) {
    const all = plant(run, "run", seed).flatMap((p) => p.clips);
    expect(all.filter((c) => c.fault.exposure < 0).map((c) => !!c.bright)).toEqual(
      Array(6).fill(false),
    );
    expect(all.filter(faulty).length).toBe(28);
  }
  for (const c of run.flatMap((p) => p.clips)) c.bright = true;
  expect(() => plant(run, "run", 1)).toThrow("without white parts");
});

test("a fault clips softly, as a camera does", () => {
  // A burnt window keeps nearly white under a cast; more light burns what was only bright.
  const [r, , b] = planted([1, 1, 1], { ...NONE, warm: 1 });
  expect(r).toBe(1);
  expect(b).toBeGreaterThan(0.95);
  let last = -1;
  for (let v = 0; v <= 1; v += 0.01) {
    const now = through(v, 2.2);
    expect(now).toBeGreaterThanOrEqual(last);
    expect(now).toBeLessThanOrEqual(1);
    last = now;
  }
  expect(through(0.97, 2.2)).toBe(1);
});

test("only what every judge says alike counts", () => {
  const key = { 1: "7-0", 2: "7-1", 3: "8-0", 4: "9-0", 5: "9-1" };
  const a: Answers = {
    pictures: { 1: "neutral", 2: "neutral", 3: "coloured", 4: "neutral", 5: "mixed" },
    pairs: { "1-2": true, "4-5": true },
  };
  const b: Answers = {
    pictures: { 1: "neutral", 2: "neutral", 3: "unsure", 4: "neutral", 5: "mixed" },
    pairs: { "1-2": true, "4-5": false },
  };
  expect(agreed(key, [a, b])).toEqual([
    {
      video: "7",
      clips: [
        { id: "7-0", label: "neutral" },
        { id: "7-1", label: "neutral" },
      ],
      same: true,
    },
    { video: "8", clips: [], same: false },
    {
      video: "9",
      clips: [
        { id: "9-0", label: "neutral" },
        { id: "9-1", label: "mixed" },
      ],
      same: false,
    },
  ]);
  const wrong = { ...a, pictures: { 1: "warm" } } as unknown as Answers;
  expect(() => agreed(key, [wrong])).toThrow("warm");
});

/** `n` videos of a kind, two clips each. */
const some = (kind: string, n: number, label: "neutral" | "coloured" | "mixed", same = false) =>
  Array.from({ length: n }, (_, i) => ({
    video: `${kind}${i}`,
    clips: [0, 1].map((k) => ({ id: `${kind}${i}-${k}`, label })),
    same,
  }));
const VIDEOS = [
  ...some("place", 10, "neutral", true),
  ...some("neutral", 45, "neutral"),
  ...some("lamp", 16, "coloured"),
  ...some("two", 5, "mixed"),
];

test("twelve projects of six, with the counts set beforehand, and no clip twice", () => {
  const { run, held } = projects(VIDEOS);
  expect([run.length, held.length]).toEqual([8, 4]);
  expect(projects(VIDEOS)).toEqual({ run, held });
  const every = [...run, ...held].flatMap((p) => p.clips);
  expect(every.length).toBe(72);
  expect(new Set(every.map((c) => c.from)).size).toBe(72);
  expect(every.some((c) => c.from.startsWith("two"))).toBe(false);
  for (const [set, seed] of [
    ["run", 1],
    ["run", 2],
    ["held", 1],
  ] as const) {
    const all = plant({ run, held }[set], set, seed).flatMap((p) => p.clips);
    const faults = all.filter(faulty).map((c) => c.fault);
    const [n, k] = set === "run" ? [48, 1] : [24, 0.5];
    expect(all.length).toBe(n);
    expect(faults.filter((f) => f.warm || f.green).length).toBe(16 * k);
    expect(faults.filter((f) => f.exposure < 0).length).toBe(6 * k);
    expect(faults.filter((f) => f.exposure > 0).length).toBe(6 * k);
    const alone = all.filter((c) => !faulty(c));
    expect(alone.filter((c) => c.label === "coloured").length).toBe(10 * k);
    expect(alone.filter((c) => c.label === "neutral").length).toBe(10 * k);
    const pairs = Map.groupBy(
      all.filter((c) => c.pair),
      (c) => c.pair,
    );
    if (set === "run") expect(pairs.size).toBeGreaterThanOrEqual(6);
    for (const [a, b] of pairs.values()) {
      expect([a, b].filter((c) => c && faulty(c)).length).toBe(1);
      expect(all.indexOf(b as (typeof all)[number]) - all.indexOf(a as (typeof all)[number])).toBe(
        1,
      );
    }
    for (const { warm, green, exposure } of faults) {
      if (warm) expect(Math.abs(warm)).toBeWithin(0.4, 1.501);
      if (green) expect(Math.abs(green)).toBeWithin(0.15, 0.501);
      if (exposure > 0) expect(exposure).toBeWithin(0.7, 1.501);
      if (exposure < 0) expect(-exposure).toBeWithin(1, 2.001);
    }
  }
  expect(plant(run, "run", 1)).not.toEqual(plant(run, "run", 2));
  expect(() => projects(VIDEOS.slice(0, 40))).toThrow("Too few");
});

const engine = await engineAt(join(import.meta.dir, "../.."));
const grade = (g: object) => [{ name: "grade", ...g }];

test("what's left of a cast: all of it, none of it, or what a wrong grade put in", () => {
  const fault = { warm: 0.8, green: 0.3, exposure: 0 };
  const left = (effects: { name: string }[], f = fault) => castLeft(engine, effects, f);
  expect(left([]).warm).toBeCloseTo(0.8, 3);
  expect(left([]).green).toBeCloseTo(0.3, 3);
  const undone = left(grade({ temperature: -80, tint: 60 }));
  expect(undone.warm).toBeCloseTo(0, 3);
  expect(undone.green).toBeCloseTo(0, 3);
  // The gains a fit writes, which work on the display's values.
  const [r, g, b] = gains(fault.warm, fault.green);
  const fitted = left(grade({ gainR: r, gainG: g, gainB: b }));
  expect(fitted.warm).toBeCloseTo(0, 2);
  expect(fitted.green).toBeCloseTo(0, 2);
  expect(left(grade({ temperature: 50 }), NONE).warm).toBeCloseTo(0.5, 3);
  // A film's own warmth isn't a cast, and no more than that is let off.
  const film = { fitted: "warm 1 - 0 auto" };
  expect(left(grade({ temperature: 25, ...film }), NONE).warm).toBeCloseTo(0, 3);
  expect(left(grade({ temperature: 50, ...film }), NONE).warm).toBeCloseTo(0.2, 3);
  // A curve is tone, not balance; a lut can't be read.
  expect(left(grade({ curve: "0/0 0.5/0.6 1/1" }), NONE).warm).toBeCloseTo(0, 6);
  expect(left([{ name: "lut" }], NONE).other).toBe(true);
});

test("a colour on a part of the picture, a look and a library LUT are flagged as unread", () => {
  const other = (e: { name: string }[]) => castLeft(engine, e, NONE).other;
  const mask = { shape: "ellipse" };
  for (const name of ["grade", "color", "lut"]) expect(other([{ name, mask } as never])).toBe(true);
  expect(other(grade({ look: "punchy" }))).toBe(true);
  expect(other(grade({ lut: "match-1" }))).toBe(true);
  expect(other(grade({ look: "punchy", lookMix: 0 }))).toBe(false);
  expect(other([...grade({ temperature: 20 }), { name: "blur", mask } as never])).toBe(false);
});

test("a grade's rolloff bends the balance it's read with, and nothing of its tone does", () => {
  const seen: object[] = [];
  const soft = {
    ...engine,
    checkGrade: (g: unknown) => ({ ok: true as const, grade: g as never }),
    saidOf: () => undefined,
    gradePixel: (c: [number, number, number], g: object) => {
      seen.push(g);
      return c;
    },
  };
  castLeft(soft, grade({ temperature: 20, rolloff: 1, contrast: 40 }), NONE);
  expect(seen[0]).toMatchObject({ temperature: 20, rolloff: 1 });
  expect((seen[0] as { contrast: number }).contrast).toBe(engine.defaults.contrast as number);
});

test("a checkout whose path has an arm's name in it is refused, through a link too", () => {
  const dir = mkdtempSync(join(tmpdir(), "eyes-arms-"));
  try {
    for (const d of ["colour-today", "a1", "a2"]) mkdirSync(join(dir, d));
    symlinkSync(join(dir, "colour-today"), join(dir, "b1"));
    const arms = (today: string) => ({ today: join(dir, today), fresh: join(dir, "a2") });
    expect(() => neutral(arms("a1"))).not.toThrow();
    expect(() => neutral(arms("colour-today"))).toThrow('"today"');
    expect(() => neutral(arms("b1"))).toThrow('"today"');
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("a thing's doubts are counted, and near white apart from the ones that missed", () => {
  const near = "near white, where a camera leaves about half of a cast";
  const line = (n: number, why: string) =>
    `${n} wall, white (c1 at 0.5 0.5): camera and now x${why}`;
  const text = [
    ...[line(1, ""), line(2, `. doubt: ${near}`), line(3, `. doubt: ${near}; burnt out now`)],
    ...[
      line(4, ". doubt: more than one colour in the square"),
      "wall, against c1 (doubt): c2 +0.1",
    ],
  ];
  expect(doubtsIn(text.join("\n"))).toEqual({ doubts: 2, white: 1 });
});

const row = (id: string, fault: Partial<Fault>, cast: Partial<Cast> = {}, light = 0): Row => ({
  ...{ project: "p1", id, video: id, label: "neutral", light, other: false },
  ...{ fault: { ...NONE, ...fault }, cast: { warm: 0, green: 0, ...cast } },
});
const arm = (name: string, rows: Row[]): Arm => ({
  ...{ name, rows },
  used: [{ project: "p1", calls: 9, pictures: 4, things: 5, doubts: 1, white: 0 }],
});

test("the tolerances: a fault by its own kind, a clip left alone by both", () => {
  expect(right(row("a", { warm: 1 }, { warm: 0.35, green: -0.13 }, 2))).toBe(true);
  expect(right(row("a", { warm: 1 }, { warm: 0.36 }))).toBe(false);
  expect(right(row("a", { green: 1 }, { green: 0.14 }))).toBe(false);
  expect(right(row("a", { exposure: -1 }, { warm: 1 }, 0.5))).toBe(true);
  expect(right(row("a", { exposure: -1 }, {}, -0.51))).toBe(false);
  expect(right(row("a", {}, {}, 0.6))).toBe(false);
  expect(right(row("a", {}, { warm: -0.4 }))).toBe(false);
});

test("a split clip is scored by the piece with its middle, and one that's gone is a named miss", () => {
  const [a, b] = [[{ name: "a" }], [{ name: "b" }]];
  const clips = [
    { path: "c1.mp4", from: 0, to: 1.2, effects: a },
    { path: "/x/c1.mp4", from: 1.2, to: 3, effects: b },
    { path: "c2.mp4", from: 0, to: 1.5, effects: a },
    { path: "c2.mp4", from: 1.5, to: 3 },
    { path: "c3.mp4", from: 0, to: 1, effects: a },
  ];
  const long = new Map(["c1", "c2", "c3", "c4"].map((id) => [id, 3]));
  expect([...effectsOf(clips, long)]).toEqual([
    ["c1", b],
    ["c2", []],
  ]);
  // Split with the grade on both halves, it scores as the whole one does.
  const whole = [{ path: "c1.mp4", from: 0, to: 3, effects: b }];
  const halves = [1, 2].map((k) => ({
    ...{ path: "c1.mp4", effects: b, from: k === 1 ? 0 : 1.5, to: 1.5 * k },
  }));
  const one = new Map([["c1", 3]]);
  expect(effectsOf(halves, one)).toEqual(effectsOf(whole, one));
  const gone = [row("a", { warm: 1 }), row("b", {})].map((r) => ({ ...r, gone: true }));
  expect(gone.map(right)).toEqual([false, false]);
  expect(table(arm("new", gone))).toContain("Taken out by the agent, so a miss | p1 a, p1 b");
  expect(bar(arm("today", []), arm("new", gone), [])[1]?.numbers).toBe("0, 1");
});

test("an adjustment layer over a clip's middle counts after the clip's own effects", () => {
  const [own, a, b, c] = ["own", "a", "b", "c"].map((name) => [{ name }]) as [
    { name: string }[],
    ...{ name: string }[][],
  ];
  // c1 is at 0 to 2 in the video; c2 plays at double speed from 1.5, over its end, so its middle is at 2.5.
  const clips = [
    { id: "x", path: "c1.mp4", from: 1, to: 3, effects: own },
    { id: "y", path: "c2.mp4", from: 0, to: 4, speed: 2, transition: { duration: 0.5 } },
  ];
  const long = new Map([
    ["c1", 4],
    ["c2", 4],
  ]);
  const layers = [
    { from: 0.9, to: 1.1, effects: a },
    { clip: "y", from: 0.9, to: 1.1, effects: b },
    { from: 2.6, to: 9, effects: c },
  ];
  expect([...effectsOf(clips, long, layers)]).toEqual([
    ["c1", [...own, ...(a ?? [])]],
    ["c2", b ?? []],
  ]);
});

test("the bar, all five parts of it", () => {
  const casts = (left: number, good: number) =>
    Array.from({ length: 16 }, (_, i) => row(`c${i}`, { warm: 1 }, { warm: i < good ? 0 : left }));
  const pair = (left: number) =>
    [row("x", { warm: 1 }, { warm: left }), row("y", {})].map((r) => ({ ...r, pair: "7" }));
  const was = arm("today", [...casts(0.9, 6), ...pair(0.9)]);
  const now = arm("new", [...casts(0.5, 10), ...pair(0.1)]);
  const votes = (up: number, n: number) =>
    Array.from({ length: n }, (_, i) => ({
      ...{ video: String(i), verdict: {} },
      rank: i < up ? ["new", "camera", "today"] : ["today", "new", "camera"],
    }));
  const met = (a: Arm, b: Arm, up = 28) => bar(a, b, votes(up, 48)).map((p) => p.met);
  expect(met(was, now)).toEqual([true, true, true, true, true]);
  expect(met(was, now, 27)[4]).toBe(false);
  expect(met(now, was)).toEqual([false, true, false, false, false]);
  // Three more isn't enough, whatever the share.
  expect(met(was, arm("new", [...casts(0.5, 9), ...pair(0.9)]))[0]).toBe(false);
  const moved = [row("m", {}, { warm: 1 }), row("n", {}, {}, 1)];
  expect(met(was, arm("new", [...now.rows, ...moved]))[1]).toBe(false);
  expect(bar(was, now, []).at(-1)?.met).toBeUndefined();
  expect(barTable(bar(was, now, []))).toContain("6, 11");
  // Nothing's settled on part of the answers, or on part of the projects.
  expect(bar(was, now, votes(28, 47), 1)[4]).toMatchObject({ met: undefined });
  const less = { ...now, failed: [{ project: "p2", why: "a | b" }] };
  expect(met(was, less)).toEqual([undefined, undefined, undefined, undefined, true]);
  expect(table(less)).toContain("in no number here | p2 (a b)");
  expect(barTable(bar(was, now, []))).toContain("within 0.1 of a tolerance is the same");
  expect(table(now)).toContain("| Casts put right | 11 of 17");
  expect(table(now)).toContain("p1 (9)");
});

test("a sheet is one vote: a place's two sheets both wait for theirs, and one answered twice stops the count", async () => {
  const dir = mkdtempSync(join(tmpdir(), "eyes-votes-"));
  const folder = join(dir, "run");
  const answer = (rank: string) => ({ rank, verdict: { A: 2, B: 1, C: 0 } });
  const answers = (file: string, a: object) =>
    Bun.write(join(folder, "sheets", file), JSON.stringify(a));
  const last = async () => {
    const { votes, waiting } = await votesIn(folder);
    return bar(arm("today", []), arm("new", []), votes, waiting)[4];
  };
  try {
    // Two clips of one video, then one of another.
    const key = {
      "001": ["v-0", "camera", "today", "new"],
      "002": ["v-1", "new", "camera", "today"],
      "003": ["w-0", "today", "new", "camera"],
    };
    await Bun.write(join(keyFolder(folder), "sheets.json"), JSON.stringify(key));
    await answers("answers-1.json", { "001": answer("CBA"), "003": answer("BB") });
    expect(await votesIn(folder)).toMatchObject({
      ...{ waiting: 2, votes: [{ video: "v", rank: ["new", "today", "camera"] }] },
    });
    expect((await last())?.met).toBeUndefined();
    await answers("answers-2.json", { "002": answer("ACB"), "003": answer("ABC") });
    expect(await last()).toMatchObject({ met: false, numbers: "over on 2, under on 1" });
    await answers("answers-2-again.json", { "002": answer("ACB") });
    expect(votesIn(folder)).rejects.toThrow("Sheet 002 has an answer in answers-2");
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("outside the bar: big casts apart, which way each was missed, light against the clean clip, a line a clip", () => {
  const rows = [
    row("big", { warm: -1.2 }, { warm: -0.5 }),
    row("over", { warm: 0.8 }, { warm: -0.5 }),
    row("side", { warm: 0.8 }, { warm: 0.4, green: 0.3 }),
    row("ok", { green: 0.4 }),
    { ...row("dark", { exposure: -1 }, {}, 0.1), clean: -0.7 },
    { ...row("bad", {}), broken: "no\nLUT" },
  ];
  expect(rows.slice(0, 3).map(missedBy)).toEqual([
    "too little warmth",
    "too much warmth",
    "too much green",
  ]);
  const text = table(arm("new", rows));
  expect(text).toContain("past 1 stop of warmth or 0.5 of green | 0 of 1 ");
  expect(text).toContain("Of the rest | 1 of 3 ");
  expect(text).toContain("p1 big: too little warmth; p1 over: too much warmth; p1 side");
  expect(text).toContain("| Too dark, put right | 1 of 1 ");
  expect(text).toContain("too dark against the clean clip | 0 of 1 ");
  expect(text).toContain("so a miss | p1 bad (no LUT)");
  const lines = perClip([arm("new", rows)]).split("\n");
  expect(lines.length).toBe(2 + rows.length);
  expect(lines[2]).toBe("| new | p1 | big | cast | no | -0.50 | 0.00 | 0.00 |");
  expect(lines[6]).toBe("| new | p1 | dark | too dark | yes | 0.00 | 0.00 | 0.10 |");
});
