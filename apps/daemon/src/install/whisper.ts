import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
} from "node:fs";
import { join, relative, sep } from "node:path";
import { type AsrEngine, startWhisperServer } from "@mockingbird/asr";
import type { PcmAudio } from "@mockingbird/audio";
import { callSignal } from "@mockingbird/motion/children";
import { detectSpeech, SileroVad, type SpeechSegment } from "@mockingbird/vad";
import { clearStale, DAY } from "@mockingbird/video";
import { asrChoice, mockingbirdHome, requireFile, SETUP_HINT } from "../runtime.ts";
import { type PullDeps, pullFiles } from "./download.ts";
import { takeLock, unpack } from "./unpack.ts";

/** The whisper-server program: which build, where it is, whether it starts, and starting it with VAD. */

export type Engines = {
  detectSpeech(audio: PcmAudio): Promise<SpeechSegment[]>;
  asr: AsrEngine;
  close(): Promise<void>;
  /** The Whisper model file loaded. */
  model: string;
};

/**
 * A free port, for a whisper-server of its own: two MCP calls can transcribe
 * at once, and one that found another's server on a fixed port would get its
 * health check answered by it and queue behind it.
 */
export function freePort(): number {
  // ponytail: another process could take it before whisper-server does; rare on one Mac.
  const probe = Bun.serve({ port: 0, fetch: () => new Response() });
  const port = probe.port as number;
  probe.stop(true);
  return port;
}

/**
 * whisper.cpp's own build of whisper-server, for systems with no Homebrew:
 * one release, checked against its sha256 (of the archives as downloaded on
 * 2026-11-05; the release publishes none). CPU builds: the CUDA ones are
 * 0.5 GB and need NVIDIA's runtime. macOS has no prebuilt server, and keeps
 * Homebrew's whisper-cpp, which uses Metal.
 */
export const WHISPER_BUILD = "b5454"; // whisper.cpp v1.9.5
const WHISPER_BUILDS: Record<string, { asset: string; folder: string; sha256: string }> = {
  "linux-x64": {
    asset: "whisper-bin-ubuntu-x64.tar.gz",
    folder: "whisper-bin-ubuntu-x64",
    sha256: "a72becf15d7917f990f6313867a52638b82b7f9ef237fb0c980dac56a135781c",
  },
  "linux-arm64": {
    asset: "whisper-bin-ubuntu-arm64.tar.gz",
    folder: "whisper-bin-ubuntu-arm64",
    sha256: "6b95ebfc60447df48e70ef00a73bdc3f41679ed2d01ef465827206a2ff325149",
  },
  "win32-x64": {
    asset: "whisper-bin-x64.zip",
    folder: "Release",
    sha256: "6ba69e3482d7826214f90a6a9c84ca07782aec1e1d0c6a7c30c994fd5d816ccb",
  },
};

const programOf = (system: string) =>
  system.startsWith("win32") ? "whisper-server.exe" : "whisper-server";

/** The pinned whisper-server for this computer, or none where Homebrew's is used. */
export function pinnedWhisper(
  home = mockingbirdHome(),
  system = `${process.platform}-${process.arch}`,
) {
  const build = WHISPER_BUILDS[system];
  if (!build) return undefined;
  // One folder per platform, so Linux x64 and arm64 can share a home.
  const dir = join(home, "bin", `whisper-cpp-${WHISPER_BUILD}-${system}`);
  const archive = {
    name: "whisper-server",
    file: build.asset,
    url: `https://github.com/ggml-org/whisper.cpp/releases/download/${WHISPER_BUILD}/${build.asset}`,
    sha256: build.sha256,
  };
  const program = join(dir, build.folder, programOf(system));
  return { archive, dir, program };
}

/**
 * How long `--help` may take: a Mac's first start compiles Metal shaders
 * before it answers, about 15 s, and killing it doesn't keep them (#857).
 */
export const WHISPER_HELP_MS = 60_000;

/** What `wontStart` says of one that didn't answer in time: slow, not known to be broken. */
export const noAnswer = (ms: number) => `no answer to --help in ${ms / 1000} s`;

/**
 * Why a whisper-server won't start, or undefined when `--help` runs: a build
 * for a newer glibc than this Linux has is there but can't load (#223). Async,
 * so the MCP server answers other calls meanwhile, and killed with SIGKILL at
 * `ms`, which a wrapper can't ignore.
 */
export async function wontStart(
  program: string,
  ms = WHISPER_HELP_MS,
): Promise<string | undefined> {
  try {
    const p = Bun.spawn([program, "--help"], { stdout: "ignore", stderr: "pipe" });
    // Read as it comes: whisper-server prints its usage to stderr, and a full
    // pipe would stall it until the deadline.
    const stderr = new Response(p.stderr).text();
    const timer = setTimeout(() => p.kill("SIGKILL"), ms);
    const code = await p.exited;
    clearTimeout(timer);
    if (p.signalCode === "SIGKILL") return noAnswer(ms);
    if (code === 0) return undefined;
    // A child it left running can hold stderr open: wait for the rest only briefly.
    const err = await Promise.race([stderr, Bun.sleep(500).then(() => "")]);
    return err.trim().split("\n").at(-1) || `exit ${code}`;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/**
 * The whisper-server to run: MOCKINGBIRD_WHISPER_SERVER, the pinned one once
 * it's pulled, or whichever is on the PATH.
 */
export function findWhisperServer(
  env = process.env,
  home = mockingbirdHome(env),
  which = (name: string) => Bun.which(name),
  system = `${process.platform}-${process.arch}`,
): string | undefined {
  if (env.MOCKINGBIRD_WHISPER_SERVER) return env.MOCKINGBIRD_WHISPER_SERVER;
  const program = pinnedWhisper(home, system)?.program;
  if (program && existsSync(program)) return program;
  return which("whisper-server") ?? undefined;
}

/**
 * Checks the models, loads VAD and starts a whisper-server on `asrPort`;
 * with `dtw`, one that places each word with DTW too (slower, for word times
 * that cuts are made on).
 */
export async function startEngines(
  log: (message: string) => void,
  asrPort = freePort(),
  env = process.env,
  { dtw = false } = {},
): Promise<Engines> {
  const models = join(mockingbirdHome(env), "models");
  const { whisperModel, language } = asrChoice(log, env);
  const vadModel = requireFile(join(models, "silero_vad.onnx"), "Silero VAD model", SETUP_HINT);
  const vad = await SileroVad.load(vadModel);
  // A cancelled call stops its whisper-server, its requests and its VAD scan (#787).
  const signal = callSignal();
  try {
    const whisper = await startWhisperServer({
      binary: findWhisperServer(env) ?? "whisper-server",
      modelPath: whisperModel,
      port: asrPort,
      language,
      readyTimeoutMs: 60_000,
      dtw,
      signal,
    });
    return {
      model: whisperModel,
      detectSpeech: (audio) => detectSpeech(vad, audio, { signal }),
      asr: whisper.engine,
      close: async () => {
        await whisper.stop();
        await vad.close();
      },
    };
  } catch (error) {
    await vad.close();
    throw error;
  }
}

/**
 * Removes older pinned builds of this computer's kind from `bin` (#1359), but
 * for the newest that has its program: a mockingbird started before the update,
 * and still running, transcribes with that one. What a stopped pull left half
 * unpacked goes after two days. One that won't go is no reason to fail a pull.
 */
export async function clearOldBuilds(bin: string, system = `${process.platform}-${process.arch}`) {
  await clearStale(bin, (name) => {
    if (/^whisper-cpp-b\d+-.+\.(part|old)$/.test(name)) return 2 * DAY;
  });
  const real = (path: string) => {
    try {
      return realpathSync.native(path);
    } catch {
      return ""; // not set, or nothing there
    }
  };
  const used = real(process.env.MOCKINGBIRD_WHISPER_SERVER ?? "");
  const older = (existsSync(bin) ? readdirSync(bin) : [])
    .flatMap((name) => {
      const [, build, of] = /^whisper-cpp-b(\d+)-(.+)$/.exec(name) ?? [];
      // Never another system's (a home can be shared), or a newer one.
      const old = of === system && Number(build) < Number(WHISPER_BUILD.slice(1));
      return old ? [{ dir: join(bin, name), build: Number(build) }] : [];
    })
    .sort((a, b) => b.build - a.build);
  let kept = false;
  for (const { dir } of older) {
    try {
      if (!lstatSync(dir).isDirectory()) continue; // a link isn't one mockingbird made
      const whole = readdirSync(dir).some((f) => existsSync(join(dir, f, programOf(system))));
      if (whole && !kept) kept = true;
      else if (!used.startsWith(real(dir) + sep)) rmSync(dir, { recursive: true, force: true });
    } catch {
      // Windows won't remove a program that's running.
    }
  }
}

/**
 * `mockingbird models pull` on Linux and Windows also downloads whisper-server
 * and unpacks it into `~/.mockingbird/bin`. Returns 0 where there's no pin
 * (macOS: Homebrew's).
 */
export async function pullWhisper(
  deps: PullDeps & { force?: boolean; starts?: typeof wontStart } = {},
): Promise<number> {
  const log = deps.log ?? ((m: string) => console.error(m));
  const home = deps.home ?? mockingbirdHome();
  const pin = pinnedWhisper(home);
  if (!pin) return 0;
  // A plain `models pull` keeps one that's there; `models pull whisper-server`
  // unpacks it again, to repair a damaged one.
  if (existsSync(pin.program) && !deps.force) {
    await clearOldBuilds(join(home, "bin"));
    log(`whisper-server ${WHISPER_BUILD} is downloaded`);
    return 0;
  }
  // The override always wins, so the pin would never run: where whisper.cpp's
  // build can't (glibc 2.28-2.33), every pull would fetch it again for nothing.
  const override = process.env.MOCKINGBIRD_WHISPER_SERVER;
  if (override && !deps.force) {
    log(`whisper-server: using ${override} (MOCKINGBIRD_WHISPER_SERVER), not downloading one`);
    return 0;
  }
  const bin = join(home, "bin");
  mkdirSync(bin, { recursive: true });
  // One pull at a time: two would share the download and the unpacking folder.
  const lock = join(bin, ".whisper-pull.lock");
  const holder = takeLock(lock);
  if (holder) {
    log(`Another \`mockingbird models pull\` (pid ${holder}) is running; wait for it.`);
    return 1;
  }
  try {
    await pullFiles([pin.archive], bin, deps);
    const archive = join(bin, pin.archive.file);
    // Unpacked beside the target and renamed into place, so a half-unpacked one
    // is never found.
    const unpacking = `${pin.dir}.part`;
    rmSync(unpacking, { recursive: true, force: true });
    mkdirSync(unpacking, { recursive: true });
    unpack(archive, unpacking);
    rmSync(archive, { force: true });
    // whisper.cpp's Ubuntu build needs a newer glibc than Bun does: on glibc
    // 2.28-2.33 it unpacks but can't load (#223). It's tried where it was
    // unpacked, so one that can't run is never where transcribe looks, and a
    // working one there before (or on the PATH) stays the one used.
    const starts = deps.starts ?? wontStart;
    const why = await starts(join(unpacking, relative(pin.dir, pin.program)));
    if (why) {
      rmSync(unpacking, { recursive: true, force: true });
      // Out of time isn't known to be broken (#857).
      const slow = why === noAnswer(WHISPER_HELP_MS);
      const failed = slow ? "didn't answer in time" : "doesn't run";
      const other = findWhisperServer(process.env, home);
      if (other && !(await starts(other))) {
        log(
          `whisper.cpp's whisper-server ${WHISPER_BUILD} ${failed} here (${why}); using ${other}.`,
        );
        return 0;
      }
      log(
        `whisper.cpp's whisper-server ${WHISPER_BUILD} ${failed} on this computer: ${why}\n` +
          (slow
            ? "It may only be slow to start: run this again. If it still doesn't answer, i"
            : "I") +
          "nstall one built for it (`brew install whisper-cpp`, or build whisper.cpp from source) " +
          "and put it on your PATH, or set MOCKINGBIRD_WHISPER_SERVER to it, then run this again.",
      );
      return 1;
    }
    // The one there stays until the new one is in place.
    const old = `${pin.dir}.old`;
    rmSync(old, { recursive: true, force: true });
    if (existsSync(pin.dir)) renameSync(pin.dir, old);
    try {
      renameSync(unpacking, pin.dir);
    } catch (error) {
      if (existsSync(old)) renameSync(old, pin.dir);
      throw error;
    }
    rmSync(old, { recursive: true, force: true });
    await clearOldBuilds(bin);
  } finally {
    rmSync(lock, { force: true });
  }
  log(`whisper-server ${WHISPER_BUILD} is downloaded.`);
  return 0;
}
