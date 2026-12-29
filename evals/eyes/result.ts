/** The projects once they're graded: read for the scorer, and drawn for a blind judge. */
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { probe } from "../../apps/daemon/src/inspect/probe.ts";
import { clipStarts } from "../../packages/timeline/src/outline.ts";
import { shuffled } from "../blind/index.ts";
import { type Vote, votesOf } from "../blind/score.ts";
import { call, calls, KEPT } from "./call.ts";
import { type Cell, draw, GAP, OVER } from "./draw.ts";
import { copy, type Key, keyFolder, readKey, writeProject } from "./make.ts";
import { Broken, castLeft, type Engine, engineAt, finished, medianStops } from "./measure.ts";
import type { Project } from "./plan.ts";
import { type Arm, bar, barTable, perClip, type Row, table } from "./score.ts";

/** The size a finished picture is measured at. */
const [W, H] = [640, 360];
type Effects = { name: string; [k: string]: unknown }[];
type Saved = {
  id?: string;
  path: string;
  from?: number;
  to?: number;
  speed?: number;
  transition?: { duration: number };
  effects?: Effects;
}[];
type Layers = { clip?: string; from: number; to: number; effects?: Effects }[];

/**
 * The effects of each clip whose length `long` has: those of the piece that
 * holds its middle, which is the frame judged, if an agent split it, then
 * those of the adjustment layers over that frame. A clip whose middle isn't
 * there any more isn't in the answer.
 */
export function effectsOf(
  clips: Saved,
  long: Map<string, number>,
  layers: Layers = [],
): Map<string, Effects> {
  const all = clips.map((c) => {
    const seconds = long.get(basename(c.path, ".mp4")) ?? 0;
    return { ...c, from: c.from ?? 0, to: c.to ?? seconds, mid: seconds / 2 };
  });
  const starts = clipStarts(all);
  return new Map(
    [...long.keys()].flatMap((id) => {
      const i = all.findIndex(
        (c) => basename(c.path) === `${id}.mp4` && c.from <= c.mid && c.mid < c.to,
      );
      const c = all[i];
      if (!c) return [];
      const at = (starts[i] as number) + (c.mid - c.from) / (c.speed ?? 1);
      const over = layers.filter((l) => {
        // A layer on a clip is timed from that clip's start, any other from the video's.
        const start = starts[all.findIndex((x) => l.clip !== undefined && x.id === l.clip)] ?? 0;
        return start + l.from <= at && at < start + l.to;
      });
      return [[id, [c, ...over].flatMap((x) => x.effects ?? [])] as const];
    }),
  );
}
async function effectsIn(folder: string, p: Project, secret: string) {
  const long = await Promise.all(
    p.clips.map(async ({ id }) => {
      const { seconds } = await probe(join(secret, "faulty", p.name, `${id}.mp4`));
      return [id, seconds] as const;
    }),
  );
  // A project an agent left unreadable has none of its clips.
  const saved = await Bun.file(join(folder, "project.json"))
    .json()
    .catch(() => undefined);
  const list = (v: unknown) =>
    (Array.isArray(v) ? v : []).filter((x) => x && typeof x === "object");
  const clips = list(saved?.clips).filter((c) => typeof c.path === "string");
  const all = effectsOf(clips, new Map(long), list(saved?.adjust));
  // A file is named from the project's own folder.
  for (const e of [...all.values()].flat())
    if (typeof e.file === "string") e.file = resolve(folder, e.file);
  return all;
}
/** Where the engine that graded the project in `folder` keeps its things, its LUTs among them. */
const homeOf = (folder: string) => join(folder, KEPT, "home");

const plainAt = (arm: Key["arms"][number], name: string, secret: string) =>
  join(secret, "plain", basename(arm.folder), name);
/** Grades the project in `at` by `arm`'s own engine with nothing said, and marks it done. */
async function gradePlain(arm: Key["arms"][number], project: string, at: string) {
  const { text, failed } = await call(arm.engine, at, "color_grade", { project });
  if (failed) throw new Error(`${arm.name}, ${basename(at)} without its faults: ${text}`);
  await Bun.write(join(at, "done"), "");
}

/**
 * The clips made too dark or too bright as they were before, graded by `arm`'s
 * own engine with nothing said, once: a second mark for them, outside the bar.
 * A clip of the same place comes along, as an engine can read the two as one.
 */
async function before(arm: Key["arms"][number], p: Project, secret: string) {
  const dark = p.clips.filter((c) => c.fault.exposure);
  const clips = p.clips.filter(
    (c) => dark.includes(c) || (c.pair && dark.some((d) => d.pair === c.pair)),
  );
  const some = { name: `${p.name}-clean`, clips };
  const at = plainAt(arm, some.name, secret);
  if (clips.length && !existsSync(join(at, "done")))
    await gradePlain(arm, await writeProject(some, join(secret, "clean", p.name), at), at);
  return { at, effects: await effectsIn(at, p, secret) };
}

/**
 * The clean clips graded by `arm`'s own engine with nothing said, once: where
 * it puts a picture with no fault. One that was made too dark or too bright is
 * the faulty clip with just that taken out again, as a camera's shoulder bends
 * a bright picture more than any exposure setting can undo.
 */
async function plain(arm: Key["arms"][number], e: Engine, p: Project, secret: string) {
  const at = plainAt(arm, p.name, secret);
  if (!existsSync(join(at, "done"))) {
    const project = await writeProject(p, join(secret, "clean", p.name), at);
    const saved = await Bun.file(project).json();
    for (const { id, fault } of p.clips.filter((c) => c.fault.exposure)) {
      copy(join(secret, "faulty", p.name, `${id}.mp4`), join(at, `${id}.mp4`));
      const clip = saved.clips.find((c: { id: string }) => c.id === id);
      // As a tool that has a `rolloff` takes exposure out when it's told the number.
      const soft = "rolloff" in e.defaults ? { rolloff: 1 } : {};
      clip.effects = [{ name: "grade", exposure: -fault.exposure, ...soft }];
    }
    await Bun.write(project, JSON.stringify(saved, null, 2));
    await gradePlain(arm, project, at);
  }
  return { at, effects: await effectsIn(at, p, secret) };
}

/** `jobs`' answers in their order, three at a time: each runs an engine and a few ffmpegs. */
async function three<T>(jobs: (() => Promise<T>)[]): Promise<T[]> {
  const out: T[] = [];
  let next = 0;
  const work = async () => {
    while (next < jobs.length) {
      const i = next++;
      out[i] = await (jobs[i] as () => Promise<T>)();
    }
  };
  await Promise.all([work(), work(), work()]);
  return out;
}

type One = { rows: Row[]; used: Arm["used"]; failed: NonNullable<Arm["failed"]> };
async function read(arm: Key["arms"][number], p: Project, secret: string): Promise<One> {
  const e = await engineAt(arm.engine);
  const at = join(arm.folder, p.name);
  const now = await effectsIn(at, p, secret);
  const [own, clean] = [await plain(arm, e, p, secret), await before(arm, p, secret)];
  const light = async (kind: string, id: string, effects: Effects, from: string) => {
    const clip = join(secret, kind, p.name, `${id}.mp4`);
    return medianStops(await finished(e, clip, effects, W, H, homeOf(from)), W);
  };
  const rows: Row[] = [];
  for (const { id, from, label, pair, fault } of p.clips) {
    let broken: string | undefined;
    const graded = async (effects: Effects) =>
      [castLeft(e, effects, fault), await light("faulty", id, effects, at)] as const;
    const [[{ other, ...cast }, is], should, was] = await Promise.all([
      graded(now.get(id) ?? []).catch((error) => {
        if (!(error instanceof Broken)) throw error;
        broken = error.message;
        return graded([]);
      }),
      light(fault.exposure ? "faulty" : "clean", id, own.effects.get(id) ?? [], own.at),
      fault.exposure ? light("clean", id, clean.effects.get(id) ?? [], clean.at) : undefined,
    ]);
    rows.push({
      ...{ project: p.name, id, video: from.split("-")[0] as string, label, fault, cast, other },
      ...{ ...(pair ? { pair } : {}), ...(now.has(id) ? {} : { gone: true }) },
      ...{ ...(broken ? { broken } : {}), ...(was === undefined ? {} : { clean: is - was }) },
      light: is - should,
    });
  }
  const made = calls(at);
  const sum = (k: "pictures" | "things" | "doubts" | "white") => made.reduce((n, c) => n + c[k], 0);
  const used = {
    ...{ project: p.name, calls: made.length, pictures: sum("pictures") },
    ...{ things: sum("things"), doubts: sum("doubts"), white: sum("white") },
  };
  return { rows, used: [used], failed: [] };
}

const answersIn = (dir: string) => readdirSync(dir).filter((f) => /^answers.*\.json$/.test(f));
/**
 * The judges' votes in `folder`'s sheets, the camera's picture left in, and
 * how many sheets have none yet. A sheet is one vote, so one with an answer
 * in two files stops the count.
 */
export async function votesIn(folder: string): Promise<{ votes: Vote[]; waiting: number }> {
  const dir = join(folder, "sheets");
  const file = join(keyFolder(folder), "sheets.json");
  if (!existsSync(file)) return { votes: [], waiting: 0 };
  const key: Record<string, string[]> = await Bun.file(file).json();
  const votes: Vote[] = [];
  const answered = new Map<string, string>();
  for (const f of answersIn(dir)) {
    const answers: Parameters<typeof votesOf>[1] = await Bun.file(join(dir, f)).json();
    for (const [sheet, answer] of Object.entries(answers)) {
      const [vote] = votesOf(key, { [sheet]: answer }, (n) =>
        console.error(`${f}: ${n} doesn't rank every row once; left out`),
      );
      if (!vote) continue;
      const before = answered.get(sheet);
      if (before)
        throw new Error(
          `Sheet ${sheet} has an answer in ${before} and in ${f}, and it's one vote. Move one of the files away.`,
        );
      answered.set(sheet, f);
      votes.push(vote);
    }
  }
  return { votes, waiting: Object.keys(key).length - answered.size };
}

/** The tables, and with `clips` a line for each clip. One project that can't be scored leaves the others their numbers. */
export async function scored(folder: string, clips = false): Promise<string> {
  const key = await readKey(folder);
  const secret = keyFolder(folder);
  const every = key.arms.flatMap((a) =>
    key.projects.map(
      (p) => () =>
        read(a, p, secret).catch((error): One => {
          const why = error instanceof Error ? error.message : String(error);
          return { rows: [], used: [], failed: [{ project: p.name, why }] };
        }),
    ),
  );
  const ones = await three(every);
  const arms = key.arms.map(({ name }, i): Arm => {
    const mine = ones.slice(i * key.projects.length, (i + 1) * key.projects.length);
    return {
      ...{ name, rows: mine.flatMap((o) => o.rows) },
      ...{ used: mine.flatMap((o) => o.used), failed: mine.flatMap((o) => o.failed) },
    };
  });
  await Bun.write(join(secret, "score.json"), JSON.stringify(arms, null, 2));
  const out = arms.map(table);
  const [was, now] = arms;
  if (was && now) {
    const { votes, waiting } = await votesIn(folder);
    out.push(barTable(bar(was, now, votes, waiting)));
  }
  if (clips) out.push(perClip(arms));
  return out.join("\n\n");
}

/** The shot, big enough to judge skin, and the ones beside it. */
const [BIG, SMALL] = [
  [800, 450],
  [360, 202],
] as const;
/** As many sheets as a judge reads well in one go. */
const EACH = 24;

/** A sheet a clip: the camera's picture and each arm's, a row each, shuffled, its neighbours beside it. */
export async function sheets(folder: string) {
  const key = await readKey(folder);
  const secret = keyFolder(folder);
  const dir = join(folder, "sheets");
  mkdirSync(dir, { recursive: true });
  const old = answersIn(dir);
  if (old.length)
    throw new Error(
      `${dir} has answers to sheets drawn before (${old.join(", ")}), and they'd be counted for the new ones. Move them away first.`,
    );
  const engines = await Promise.all(key.arms.map((a) => engineAt(a.engine)));
  const order: Record<string, string[]> = {};
  for (const p of key.projects) {
    const versions = await Promise.all([
      {
        ...{ name: "camera", e: engines[0] as Engine, home: homeOf(secret) },
        effects: new Map<string, Effects>(),
      },
      ...key.arms.map(async (a, i) => ({
        ...{ name: a.name, e: engines[i] as Engine, home: homeOf(join(a.folder, p.name)) },
        effects: await effectsIn(join(a.folder, p.name), p, secret),
      })),
    ]);
    for (const [i, clip] of p.clips.entries()) {
      const n = Object.keys(order).length + 1;
      const rows = shuffled(versions, n + key.seed);
      const cells = await Promise.all(
        rows.flatMap(({ name, e, effects, home }, row) =>
          [-1, 0, 1].flatMap((d) => {
            const c = p.clips[i + d];
            if (!c) return [];
            const [w, h] = d ? SMALL : BIG;
            const x = d < 0 ? GAP : d ? 3 * GAP + SMALL[0] + BIG[0] : 2 * GAP + SMALL[0];
            const y = OVER + row * (BIG[1] + OVER) + ((BIG[1] - h) >> 1);
            const file = join(secret, "faulty", p.name, `${c.id}.mp4`);
            return finished(e, file, effects.get(c.id) ?? [], w, h, home)
              .catch((error) => {
                if (!(error instanceof Broken)) throw error;
                console.error(`${name}, ${p.name} ${c.id} is drawn ungraded: ${error.message}`);
                return finished(e, file, [], w, h, home);
              })
              .then(
                ({ rgb }): Cell => ({
                  ...{ rgb, w, h, x, y },
                  ...(d ? {} : { name: "ABCDEFGH"[row] as string }),
                }),
              );
          }),
        ),
      );
      const name = String(n).padStart(3, "0");
      await draw(cells, join(dir, `${name}.jpg`));
      order[name] = [clip.from, ...rows.map((v) => v.name)];
    }
  }
  await Bun.write(join(secret, "sheets.json"), JSON.stringify(order));
  const brief = await Bun.file(join(import.meta.dir, "judge.md")).text();
  const all = Object.keys(order);
  for (let k = 0; k * EACH < all.length; k++) {
    const some = all.slice(k * EACH, (k + 1) * EACH).map((n) => join(dir, `${n}.jpg`));
    const text = brief
      .replaceAll("{last}", "ABCDEFGH"[key.arms.length] as string)
      .replace("{answers}", join(dir, `answers-${k + 1}.json`))
      .replace("{sheets}", some.join(", "));
    await Bun.write(join(dir, `judge-${k + 1}.md`), text);
  }
  console.log(`${all.length} sheets in ${dir}. Give each judge-*.md to the judge, then score.`);
}
