/**
 * `bun run eval:output <video> [--project <project.json>] [--kind short|long|demo] [--said <text file>]`
 *
 * Measures a finished render against the reviewer's bar (AIE 3.3) and, given
 * what it should say, its word error rate (AIE 3.4). One line per check;
 * exits 1 on any fail. Local and deterministic: ffmpeg, the VAD model and
 * Whisper on this machine, no network. Development only: nothing in apps/
 * or packages/ imports it.
 */
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { audioStats } from "../apps/daemon/src/inspect/audio-stats.ts";
import { findPauses } from "../apps/daemon/src/inspect/pauses.ts";
import { probe } from "../apps/daemon/src/inspect/probe.ts";
import { transcribe } from "../apps/daemon/src/transcript/transcribe.ts";
import { compile, load } from "../packages/timeline/src/index.ts";
import {
  type Check,
  cuts,
  type Edge,
  frames,
  heardText,
  type Kind,
  loudness,
  musicUnder,
  offPause,
  parseAudioStats,
  parseDetect,
  spec,
  streams,
  words,
} from "./checks.ts";

/** The reviewer's black and freeze scan, as its recipe runs it. */
async function detect(video: string, seconds: number) {
  const proc = Bun.spawn(
    [
      ...["ffmpeg", "-hide_banner", "-nostats", "-nostdin", "-i", video, "-an"],
      ...["-vf", "blackdetect=d=0,freezedetect=n=-60dB:d=0.5", "-f", "null", "-"],
    ],
    { stdout: "ignore", stderr: "pipe" },
  );
  const log = await new Response(proc.stderr).text();
  if ((await proc.exited) !== 0)
    throw new Error(`ffmpeg couldn't scan ${video}: ${log.trim().split("\n").at(-1)}`);
  return parseDetect(log, seconds);
}

/** How far off a pause each clip edge lands, from a 2 s window of its source around the edge. */
async function edges(projectFile: string): Promise<Edge[]> {
  const { project } = load(projectFile);
  const compiled = compile(project, dirname(projectFile));
  const lengths = new Map<string, number>();
  const out: Edge[] = [];
  for (const [i, c] of compiled.clips.entries()) {
    const id = project.clips[i]?.id ?? `clip ${i + 1}`;
    const sound = c.sound ?? c;
    if (!lengths.has(c.path)) lengths.set(c.path, (await probe(c.path)).seconds);
    const length = lengths.get(c.path) ?? 0;
    for (const side of ["from", "to"] as const) {
      const at = sound[side];
      // The source's own start or end isn't a cut.
      if (at <= 0.05 || at >= length - 0.05) {
        out.push({ clip: id, side, at, off: 0 });
        continue;
      }
      const pauses = await findPauses(c.path, {
        from: Math.max(0, at - 1),
        to: at + 1,
        shortest: 0.1,
      }).catch(() => undefined);
      out.push({ clip: id, side, at, off: pauses && offPause(at, pauses) });
    }
  }
  return out;
}

export type Options = { project?: string; kind?: Kind; said?: string };

/**
 * Every check on `video`. Runs in a temporary MOCKINGBIRD_HOME holding only a
 * link to the models, so it never opens the real data.db or its word cache.
 */
export async function evaluate(video: string, o: Options = {}): Promise<Check[]> {
  const models = join(process.env.MOCKINGBIRD_HOME ?? join(homedir(), ".mockingbird"), "models");
  const home = mkdtempSync(join(tmpdir(), "mockingbird-eval-"));
  symlinkSync(models, join(home, "models"));
  const before = process.env.MOCKINGBIRD_HOME;
  process.env.MOCKINGBIRD_HOME = home;
  try {
    const p = await probe(video);
    const kind = o.kind ?? (p.size === "1080x1920" ? "short" : "long");
    const [stats, scan, cutEdges, heard] = await Promise.all([
      p.audio ? audioStats(video, {}, home).then(parseAudioStats) : undefined,
      p.video ? detect(video, p.seconds) : undefined,
      o.project ? edges(resolve(o.project)) : undefined,
      o.said && p.audio ? transcribe(video, () => {}).then(heardText) : undefined,
    ]);
    const skip = (name: string, topic: Check["topic"], why: string): Check => ({
      name,
      topic,
      verdict: "skipped",
      measured: why,
    });
    return [
      streams(p),
      ...spec(kind, p),
      stats
        ? loudness(stats)
        : { name: "loudness", topic: "3.3", verdict: "fail", measured: "no sound" },
      stats ? musicUnder(stats) : skip("music under voice", "3.3", "no sound"),
      ...(scan
        ? frames(kind, scan)
        : [skip("black frames", "3.3", "no picture"), skip("freezes", "3.3", "no picture")]),
      cutEdges ? cuts(cutEdges) : skip("cuts in pauses", "3.3", "no --project"),
      o.said && heard !== undefined
        ? words(readFileSync(o.said, "utf8"), heard)
        : skip("words", "3.4", o.said ? "no sound" : "no --said"),
    ];
  } finally {
    if (before === undefined) delete process.env.MOCKINGBIRD_HOME;
    else process.env.MOCKINGBIRD_HOME = before;
    rmSync(home, { recursive: true, force: true });
  }
}

/** One line per check, the verdict first, so `grep ^fail` finds the failures. */
export const report = (checks: Check[]) =>
  checks
    .map((c) => `${c.verdict.padEnd(7)} ${c.name.padEnd(17)} ${c.measured}  [AIE ${c.topic}]`)
    .join("\n");

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { project: { type: "string" }, kind: { type: "string" }, said: { type: "string" } },
  });
  const [video] = positionals;
  const kind = values.kind as Kind | undefined;
  if (!video || (kind && !["short", "long", "demo"].includes(kind))) {
    console.error(
      "Usage: bun run eval:output <video> [--project <project.json>] [--kind short|long|demo] [--said <text file>]",
    );
    process.exit(2);
  }
  const checks = await evaluate(video, { project: values.project, kind, said: values.said });
  console.log(report(checks));
  process.exit(checks.some((c) => c.verdict === "fail") ? 1 : 0);
}
