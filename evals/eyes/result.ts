/** The projects once they're graded: read for the scorer, and drawn for a blind judge. */
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";
import { probe } from "../../apps/daemon/src/inspect/probe.ts";
import { shuffled } from "../blind/index.ts";
import { type Vote, votesOf } from "../blind/score.ts";
import { call, calls } from "./call.ts";
import { type Cell, draw, GAP, OVER } from "./draw.ts";
import { copy, type Key, keyFolder, readKey, writeProject } from "./make.ts";
import { castLeft, type Engine, engineAt, finished, medianStops } from "./measure.ts";
import type { Project } from "./plan.ts";
import { type Arm, bar, barTable, type Row, table } from "./score.ts";

/** The size a finished picture is measured at. */
const [W, H] = [640, 360];
type Effects = { name: string }[];
type Saved = { path: string; from?: number; to?: number; effects?: Effects }[];

/**
 * The effects of each clip whose length `long` has: those of the piece that
 * holds its middle, which is the frame judged, if an agent split it. A clip
 * whose middle isn't there any more isn't in the answer.
 */
export function effectsOf(clips: Saved, long: Map<string, number>): Map<string, Effects> {
  return new Map(
    [...long].flatMap(([id, seconds]) => {
      const piece = clips.find(
        ({ path, from = 0, to = seconds }) =>
          basename(path) === `${id}.mp4` && from <= seconds / 2 && seconds / 2 < to,
      );
      return piece ? [[id, piece.effects ?? []] as const] : [];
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
  return effectsOf(Array.isArray(saved?.clips) ? saved.clips : [], new Map(long));
}

/**
 * The clean clips graded by `arm`'s own engine with nothing said, once: where
 * it puts a picture with no fault. One that was made too dark or too bright is
 * the faulty clip with just that taken out again, as a camera's shoulder bends
 * a bright picture more than any exposure setting can undo.
 */
async function plain(arm: Key["arms"][number], e: Engine, p: Project, secret: string) {
  const at = join(secret, "plain", basename(arm.folder), p.name);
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
    const { text, failed } = await call(arm.engine, at, "color_grade", { project });
    if (failed) throw new Error(`${arm.name}, ${p.name} without its faults: ${text}`);
    await Bun.write(join(at, "done"), "");
  }
  return effectsIn(at, p, secret);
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

type One = { rows: Row[]; used: Arm["used"][number] };
async function read(arm: Key["arms"][number], p: Project, secret: string): Promise<One> {
  const e = await engineAt(arm.engine);
  const at = join(arm.folder, p.name);
  const [now, clean] = [await effectsIn(at, p, secret), await plain(arm, e, p, secret)];
  const light = async (kind: string, id: string, effects: Effects) =>
    medianStops(await finished(e, join(secret, kind, p.name, `${id}.mp4`), effects, W, H), W);
  const rows: Row[] = [];
  for (const { id, from, label, pair, fault } of p.clips) {
    const effects = now.get(id) ?? [];
    const { other, ...cast } = castLeft(e, effects, fault);
    const [is, should] = await Promise.all([
      light("faulty", id, effects),
      light(fault.exposure ? "faulty" : "clean", id, clean.get(id) ?? []),
    ]);
    rows.push({
      ...{ project: p.name, id, video: from.split("-")[0] as string, label, fault, cast, other },
      ...{ ...(pair ? { pair } : {}), ...(now.has(id) ? {} : { gone: true }) },
      light: is - should,
    });
  }
  const made = calls(at);
  const sum = (k: "pictures" | "things" | "doubts" | "white") => made.reduce((n, c) => n + c[k], 0);
  const used = {
    ...{ project: p.name, calls: made.length, pictures: sum("pictures") },
    ...{ things: sum("things"), doubts: sum("doubts"), white: sum("white") },
  };
  return { rows, used };
}

/** The judges' votes in `folder`'s sheets, the camera's picture left in. */
async function votesIn(folder: string): Promise<Vote[]> {
  const dir = join(folder, "sheets");
  const file = join(keyFolder(folder), "sheets.json");
  if (!existsSync(file)) return [];
  const key = await Bun.file(file).json();
  const answers = readdirSync(dir).filter((f) => /^answers.*\.json$/.test(f));
  const all = await Promise.all(
    answers.map(async (f) =>
      votesOf(key, await Bun.file(join(dir, f)).json(), (n) =>
        console.error(`${f}: ${n} doesn't rank every row once; left out`),
      ),
    ),
  );
  return all.flat();
}

export async function scored(folder: string): Promise<string> {
  const key = await readKey(folder);
  const secret = keyFolder(folder);
  const every = key.arms.flatMap((a) => key.projects.map((p) => () => read(a, p, secret)));
  const ones = await three(every);
  const arms = key.arms.map(({ name }, i): Arm => {
    const mine = ones.slice(i * key.projects.length, (i + 1) * key.projects.length);
    return { name, rows: mine.flatMap((o) => o.rows), used: mine.map((o) => o.used) };
  });
  await Bun.write(join(secret, "score.json"), JSON.stringify(arms, null, 2));
  const out = arms.map(table);
  const [was, now] = arms;
  if (was && now) out.push(barTable(bar(was, now, await votesIn(folder))));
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
  const engines = await Promise.all(key.arms.map((a) => engineAt(a.engine)));
  const order: Record<string, string[]> = {};
  for (const p of key.projects) {
    const versions = await Promise.all([
      { name: "camera", e: engines[0] as Engine, effects: new Map<string, { name: string }[]>() },
      ...key.arms.map(async (a, i) => ({
        ...{ name: a.name, e: engines[i] as Engine },
        effects: await effectsIn(join(a.folder, p.name), p, secret),
      })),
    ]);
    for (const [i, clip] of p.clips.entries()) {
      const n = Object.keys(order).length + 1;
      const rows = shuffled(versions, n + key.seed);
      const cells = await Promise.all(
        rows.flatMap(({ e, effects }, row) =>
          [-1, 0, 1].flatMap((d) => {
            const c = p.clips[i + d];
            if (!c) return [];
            const [w, h] = d ? SMALL : BIG;
            const x = d < 0 ? GAP : d ? 3 * GAP + SMALL[0] + BIG[0] : 2 * GAP + SMALL[0];
            const y = OVER + row * (BIG[1] + OVER) + ((BIG[1] - h) >> 1);
            return finished(
              e,
              join(secret, "faulty", p.name, `${c.id}.mp4`),
              effects.get(c.id) ?? [],
              w,
              h,
            ).then(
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
