/**
 * Which grade would you pick, not knowing whose it is? (evals/README.md)
 *
 * `bun run eval:blind sheets <folder> [--test unseen-4] [--versions "camera apple natural warm old=<commit>"] [--limit n] [--apart n]`
 * grades openly licensed clips each way and draws a sheet a still, its
 * versions shuffled and lettered, with a brief for each judge beside them.
 *
 * `bun run eval:blind score <folder> [--us natural] [--keep <test>]` reads
 * the judges' answers; with no folder, the ones kept in `results.tsv`.
 *
 * It calls no AI model: the judges are whoever you hand a brief to. The
 * clips come off Wikimedia Commons, one at a time, only when this is run,
 * and stay in `MOCKINGBIRD_BENCH_COLOUR`.
 */
import { appendFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { random } from "../../packages/grade/src/stats.ts";
import { kept, read, report, type Vote, votesOf } from "./score.ts";
import { ffmpeg, H, version, W } from "./versions.ts";

export const CACHE =
  process.env.MOCKINGBIRD_BENCH_COLOUR ?? join(homedir(), ".cache", "mockingbird-bench", "colour");
const RESULTS = join(import.meta.dir, "results.tsv");
/** As many as a judge reads well in one go. */
const EACH = 25;
/** How far into a video its clips are, and how long they are, in seconds. */
export const [WHERE, LONG] = [[0.3, 0.65], 3];

export type Video = { id: string; test: string; seconds: number; file: string };

export async function videos(test: string): Promise<Video[]> {
  const text = await Promise.all(
    ["unseen", "tuned"].map((n) => Bun.file(join(import.meta.dir, `videos-${n}.tsv`)).text()),
  );
  const all = text.flatMap((t) =>
    t
      .trim()
      .split("\n")
      .slice(1)
      .map((line) => {
        const [id = "", test = "", , , seconds, file = ""] = line.split("\t");
        return { id, test, seconds: Number(seconds), file };
      }),
  );
  return all.filter((v) => v.test === test);
}

/** Where Commons keeps `file`: its 1080p copy, then the file itself. */
export function addresses(file: string): string[] {
  const name = file.replaceAll(" ", "_");
  const sum = new Bun.CryptoHasher("md5").update(name).digest("hex");
  const [at, url] = [`${sum[0]}/${sum.slice(0, 2)}`, encodeURIComponent(name)];
  const root = "https://upload.wikimedia.org/wikipedia/commons";
  return [`${root}/transcoded/${at}/${url}/${url}.1080p.vp9.webm`, `${root}/${at}/${url}`];
}

/**
 * A few seconds of `v`, as they are on Commons, or nothing when it hasn't got
 * them. One clip is four requests in a second, and Commons answers some with
 * 429 and a second's wait: ffmpeg would take that for the file's end, write a
 * header with no frames and call it done.
 */
export async function fetched(
  v: Video,
  share: number,
  file: string,
  from = addresses(v.file),
): Promise<string | undefined> {
  if (existsSync(file)) return file;
  const at = Math.max(0, Math.min(v.seconds - LONG - 1, v.seconds * share)).toFixed(1);
  const part = file.replace(/\.mkv$/, ".part.mkv");
  for (const url of from) {
    try {
      const said = await ffmpeg([
        ...["-user_agent", "colour-bench/1.0", "-rw_timeout", "30000000"],
        ...["-reconnect_on_http_error", "429", "-reconnect_delay_max", "60", "-progress", "-"],
        ...["-ss", at, "-i", url, "-t", String(LONG), "-map", "0:v:0", "-c", "copy", part],
      ]);
      const frames = new TextDecoder().decode(said).match(/^frame=\s*(\d+)/gm);
      if (!/[1-9]/.test(frames?.at(-1) ?? "")) throw new Error("No frames came: 429, most likely.");
      renameSync(part, file);
      return file;
    } catch (error) {
      rmSync(part, { force: true });
      if (String(error).includes("429"))
        throw new Error(
          "Commons wants a break. Run this again in ten minutes: it goes on from here.",
        );
    }
  }
}

/** A to H, three pixels across and five down, a row at a time. */
export const LETTERS = [
  ...["010101111101101", "110101110101110", "011100100100011", "110101101101110"],
  ...["111100110100111", "111100110100100", "011100101101011", "101101111101101"],
];
const [GAP, UNDER, DOT] = [8, 32, 4];

/** `pictures` two across, each with its letter under it, as a JPEG at `file`. */
async function sheet(pictures: Uint8Array[], file: string): Promise<void> {
  const [w, h] = [2 * (W + GAP), Math.ceil(pictures.length / 2) * (H + UNDER)];
  const rgb = new Uint8Array(w * h * 3).fill(255);
  for (const [i, p] of pictures.entries()) {
    const [x, y] = [(i % 2) * (W + GAP) + GAP / 2, Math.floor(i / 2) * (H + UNDER)];
    for (let j = 0; j < H; j++)
      rgb.set(p.subarray(j * W * 3, (j + 1) * W * 3), ((y + j) * w + x) * 3);
    for (const [k, on] of [...(LETTERS[i] as string)].entries())
      for (let j = 0; on === "1" && j < DOT; j++) {
        const row = y + H + 6 + Math.floor(k / 3) * DOT + j;
        const from = (row * w + x + W / 2 + (k % 3) * DOT) * 3;
        rgb.fill(0, from, from + DOT * 3);
      }
  }
  const raw = ["-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${w}x${h}`, "-i", "-"];
  await ffmpeg([...raw, "-frames:v", "1", "-q:v", "2", file], rgb);
}

export function shuffled<T>(list: T[], seed: number): T[] {
  const r = random(seed);
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

async function sheets(folder: string, test: string, versions: string, limit: number, by: number) {
  const store = join(CACHE, "blind");
  mkdirSync(store, { recursive: true });
  const clips: { id: string; file: string }[] = [];
  for (const v of await videos(test))
    for (const [k, share] of WHERE.entries()) {
      if (clips.length >= limit) break;
      const id = `${v.id}-${k}`;
      const file = await fetched(v, share, join(store, `${id}.mkv`));
      if (file) clips.push({ id, file });
      else console.error(`${id}: left out, Commons hasn't got it`);
    }
  if (!clips.length) throw new Error(`No clips for "${test}".`);
  await drawSheets(folder, clips, versions, by);
}

/** How far apart two pictures are, of 255, on average. */
export const apart = (a: Uint8Array, b: Uint8Array) =>
  a.reduce((n, v, i) => n + Math.abs(v - (b[i] as number)), 0) / a.length;

/**
 * The sheets of `clips`, their key and the judges' briefs. With `by`, only of those the first two
 * versions draw further apart than that: of two pictures nobody can tell apart, a judge tosses a coin.
 */
export async function drawSheets(
  folder: string,
  clips: { id: string; file: string }[],
  versions: string,
  by = 0,
) {
  const make = versions.split(" ").filter(Boolean).map(version);
  if (make.length < 2 || make.length > LETTERS.length)
    throw new Error(`2 to ${LETTERS.length} versions, please; got ${make.length}.`);
  mkdirSync(folder, { recursive: true });
  let alike = 0;
  const files = clips.map((c) => c.file);
  const drawn: [string, (Uint8Array | undefined)[]][] = [];
  for (const [name, grade] of make) {
    console.error(`${name}: ${files.length} clips`);
    drawn.push([name, await grade(files, CACHE)]);
  }
  const key: Record<string, string[]> = {};
  for (const [i, { id }] of clips.entries()) {
    const missing = drawn.filter(([, all]) => !all[i]).map(([name]) => name);
    if (missing.length) {
      console.error(`${id}: left out, ${missing.join(" and ")} didn't grade it`);
      continue;
    }
    const [a, b] = drawn.map(([, all]) => all[i] as Uint8Array) as [Uint8Array, Uint8Array];
    if (by && apart(a, b) <= by) {
      alike++;
      continue;
    }
    const n = String(Object.keys(key).length + 1).padStart(3, "0");
    const order = shuffled(drawn, i + 1);
    await sheet(
      order.map(([, all]) => all[i] as Uint8Array),
      join(folder, `${n}.jpg`),
    );
    key[n] = [id, ...order.map(([name]) => name)];
  }
  if (by) console.log(`${alike} stills left out: the first two versions are within ${by} of 255.`);
  // Not beside the sheets, where a judge would see it.
  mkdirSync(join(folder, "key"), { recursive: true });
  await Bun.write(join(folder, "key", "key.json"), JSON.stringify(key));
  const brief = await Bun.file(join(import.meta.dir, "judge.md")).text();
  const all = Object.keys(key);
  for (let k = 0; k * EACH < all.length; k++) {
    const text = brief
      .replaceAll("{n}", String(make.length))
      .replaceAll("{last}", "ABCDEFGH"[make.length - 1] as string)
      .replace("{answers}", join(folder, `answers-${k + 1}.json`))
      .replace(
        "{sheets}",
        all
          .slice(k * EACH, (k + 1) * EACH)
          .map((n) => join(folder, `${n}.jpg`))
          .join(", "),
      );
    await Bun.write(join(folder, `judge-${k + 1}.md`), text);
  }
  console.log(`${all.length} sheets in ${folder}. Give each judge-*.md to a judge, then score it.`);
}

async function score(folder: string | undefined, us: string, keep?: string) {
  if (!folder) {
    const tests = read(await Bun.file(RESULTS).text());
    for (const [test, votes] of tests) console.log(`## ${test}\n\n${report(votes, us)}\n`);
    const all = [...tests].flatMap(([t, vs]) =>
      vs.map((v) => ({ ...v, video: `${t} ${v.video}` })),
    );
    if (tests.size > 1) console.log(`## All of them\n\n${report(all, us)}`);
    return;
  }
  const key = await Bun.file(join(folder, "key", "key.json")).json();
  const votes: Vote[] = [];
  for (const f of readdirSync(folder).filter((f) => /^answers-.*\.json$/.test(f)))
    votes.push(
      ...votesOf(key, await Bun.file(join(folder, f)).json(), (n) =>
        console.error(`${f}: ${n} doesn't rank every version once; left out`),
      ),
    );
  if (!votes.length) throw new Error(`No answers-*.json in ${folder} yet.`);
  console.log(report(votes, us));
  if (keep) appendFileSync(RESULTS, kept(keep, votes));
}

if (import.meta.main) {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      ...{ test: { type: "string", default: "unseen-4" }, keep: { type: "string" } },
      ...{ us: { type: "string", default: "natural" }, limit: { type: "string", default: "999" } },
      apart: { type: "string", default: "0" },
      versions: { type: "string", default: "camera apple natural warm" },
    },
  });
  const [what, where] = positionals;
  const folder = where && resolve(where);
  if (what === "sheets" && folder)
    await sheets(folder, values.test, values.versions, Number(values.limit), Number(values.apart));
  else if (what === "score") await score(folder, values.us, values.keep);
  else {
    console.error("bun run eval:blind sheets <folder> | score [<folder>]");
    process.exitCode = 2;
  }
}
