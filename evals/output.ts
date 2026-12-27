/**
 * `bun run eval:output <video> [--project <project.json>] [--kind short|long|demo] [--said <text file>]`
 *
 * Measures a finished render against the reviewer's bar (AIE 3.3) and, given
 * what it should say, its word error rate (AIE 3.4). One line per check;
 * exits 1 on any fail. Local and deterministic: ffmpeg, the VAD model and
 * Whisper on this machine, no network. Development only: nothing in apps/
 * or packages/ imports it.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { audioStats } from "../apps/daemon/src/inspect/audio-stats.ts";
import { findPauses } from "../apps/daemon/src/inspect/pauses.ts";
import { probe } from "../apps/daemon/src/inspect/probe.ts";
import { findWhisperServer } from "../apps/daemon/src/install/whisper.ts";
import { transcribe } from "../apps/daemon/src/transcript/transcribe.ts";
import { compile, load, type Project } from "../packages/timeline/src/index.ts";
import {
  type Check,
  cuts,
  type Edge,
  fades,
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

/** The project at `file`. */
function open(file: string): Project {
  // load() makes an empty project for a missing file; a typo must not read as "nothing to check".
  if (!existsSync(file)) throw new Error(`No project at ${file}`);
  return load(file).project;
}

/** How far off a pause each clip edge lands, from a 2 s window of its source around the edge. */
async function edges(project: Project, projectFile: string): Promise<Edge[]> {
  const compiled = compile(project, dirname(projectFile));
  const sources = new Map<string, { audio: boolean; seconds: number }>();
  const out: Edge[] = [];
  for (const [i, c] of compiled.clips.entries()) {
    const id = project.clips[i]?.id ?? `clip ${i + 1}`;
    const sound = c.sound ?? c;
    if (!sources.has(c.path)) sources.set(c.path, await probe(c.path));
    const { audio, seconds } = sources.get(c.path) as { audio: boolean; seconds: number };
    if (audio && seconds <= 0) throw new Error(`ffprobe gives ${c.path} no length`);
    for (const side of ["from", "to"] as const) {
      const at = sound[side];
      // The source's own start or end isn't a cut, so it isn't counted.
      if (at <= 0.05 || at >= seconds - 0.05) continue;
      // A source with no sound can't be measured: off stays undefined.
      const pauses = audio
        ? await findPauses(c.path, { from: Math.max(0, at - 1), to: at + 1, shortest: 0.1 })
        : undefined;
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
  const real = resolve(process.env.MOCKINGBIRD_HOME ?? join(homedir(), ".mockingbird"));
  const home = mkdtempSync(join(tmpdir(), "mockingbird-eval-"));
  symlinkSync(join(real, "models"), join(home, "models"));
  const before = process.env.MOCKINGBIRD_HOME;
  const server = process.env.MOCKINGBIRD_WHISPER_SERVER;
  // The pulled whisper-server lives under the real home's bin/, which the temp home doesn't have.
  const found = findWhisperServer(process.env, real);
  if (found) process.env.MOCKINGBIRD_WHISPER_SERVER = found;
  process.env.MOCKINGBIRD_HOME = home;
  try {
    const file = o.project && resolve(o.project);
    const project = file ? open(file) : undefined;
    const p = await probe(video);
    const [w, h] = p.size.split("x").map(Number);
    const kind = o.kind ?? ((h ?? 0) > (w ?? 0) ? "short" : "long");
    const said: string[] = [];
    // Settled, not all: the temp home is removed below only once every scan has stopped.
    const settled = await Promise.allSettled([
      p.audio ? audioStats(video, {}, home).then(parseAudioStats) : undefined,
      p.video ? detect(video, p.seconds) : undefined,
      file && project ? edges(project, file) : undefined,
      o.said && p.audio ? transcribe(video, (m) => said.push(m)).then(heardText) : undefined,
    ]);
    const failed = settled.find((r) => r.status === "rejected");
    if (failed) throw failed.reason;
    const [stats, scan, cutEdges, heard] = settled.map(
      (r) => (r as PromiseFulfilledResult<unknown>).value,
    ) as [
      ReturnType<typeof parseAudioStats> | undefined,
      Awaited<ReturnType<typeof detect>> | undefined,
      Edge[] | undefined,
      string | undefined,
    ];
    const skip = (name: string, topic: Check["topic"], why: string): Check => ({
      name,
      topic,
      verdict: "skipped",
      measured: why,
    });
    return [
      streams(kind, p),
      ...spec(kind, p),
      stats
        ? loudness(stats, project?.loudness)
        : kind === "demo"
          ? skip("loudness", "3.3", "no sound")
          : { name: "loudness", topic: "3.3", verdict: "fail", measured: "no sound" },
      stats ? musicUnder(stats) : skip("music under voice", "3.3", "no sound"),
      ...(scan
        ? frames(scan, project && fades(project.clips))
        : [skip("black frames", "3.3", "no picture"), skip("freezes", "3.3", "no picture")]),
      cutEdges ? cuts(cutEdges) : skip("cuts in pauses", "3.3", "no --project"),
      o.said && heard !== undefined
        ? withNotes(words(readFileSync(o.said, "utf8"), heard), said)
        : skip("words", "3.4", o.said ? "no sound" : "no --said"),
    ];
  } finally {
    if (before === undefined) delete process.env.MOCKINGBIRD_HOME;
    else process.env.MOCKINGBIRD_HOME = before;
    if (server === undefined) delete process.env.MOCKINGBIRD_WHISPER_SERVER;
    else process.env.MOCKINGBIRD_WHISPER_SERVER = server;
    rmSync(home, { recursive: true, force: true });
  }
}

/**
 * The words check with what transcribe warned about (a model for the wrong
 * language, say), and a reminder that the temp home has no saved model or
 * dictionary: set MOCKINGBIRD_ASR_MODEL to pick the model.
 */
const withNotes = (c: Check, notes: string[]): Check => ({
  ...c,
  measured: `${c.measured} (${process.env.MOCKINGBIRD_ASR_MODEL ?? "default model"}, no dictionary${notes.length ? `; ${notes.join("; ")}` : ""})`,
});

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
  // Exit 2 is a usage error; 1 is a failed check.
  if (
    positionals.length !== 1 ||
    !video ||
    Object.values(values).some((v) => v === "") ||
    (kind && !["short", "long", "demo"].includes(kind))
  ) {
    console.error(
      "Usage: bun run eval:output <video> [--project <project.json>] [--kind short|long|demo] [--said <text file>]",
    );
    process.exit(2);
  }
  const checks = await evaluate(video, { project: values.project, kind, said: values.said });
  console.log(report(checks));
  process.exit(checks.some((c) => c.verdict === "fail") ? 1 : 0);
}
