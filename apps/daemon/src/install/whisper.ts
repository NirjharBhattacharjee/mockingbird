import { existsSync } from "node:fs";
import { basename, join } from "node:path";
import { type AsrEngine, startWhisperServer } from "@mockingbird/asr";
import type { PcmAudio } from "@mockingbird/audio";
import { detectSpeech, SileroVad, type SpeechSegment } from "@mockingbird/vad";
import { asrChoice, englishOnly, mockingbirdHome, requireFile, SETUP_HINT } from "../runtime.ts";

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
  const program = join(
    dir,
    build.folder,
    system.startsWith("win32") ? "whisper-server.exe" : "whisper-server",
  );
  return { archive, dir, program };
}

/**
 * Why a whisper-server won't start, or undefined when `--help` runs: a build
 * for a newer glibc than this Linux has is there but can't load (#223). Async,
 * so the MCP server answers other calls meanwhile, and killed with SIGKILL at
 * `ms`, which a wrapper can't ignore.
 */
export async function wontStart(program: string, ms = 10_000): Promise<string | undefined> {
  try {
    const p = Bun.spawn([program, "--help"], { stdout: "ignore", stderr: "pipe" });
    // Read as it comes: whisper-server prints its usage to stderr, and a full
    // pipe would stall it until the deadline.
    const stderr = new Response(p.stderr).text();
    const timer = setTimeout(() => p.kill("SIGKILL"), ms);
    const code = await p.exited;
    clearTimeout(timer);
    if (p.signalCode === "SIGKILL") return `no answer to --help in ${ms / 1000} s`;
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
  if (language !== "en" && englishOnly(whisperModel)) {
    log(
      `warning: ${basename(whisperModel)} only knows English, and MOCKINGBIRD_LANGUAGE is ${language}. ` +
        "Pick another with `mockingbird models use`.",
    );
  }
  const vad = await SileroVad.load(vadModel);
  try {
    const whisper = await startWhisperServer({
      binary: findWhisperServer(env) ?? "whisper-server",
      modelPath: whisperModel,
      port: asrPort,
      language,
      readyTimeoutMs: 60_000,
      dtw,
    });
    return {
      model: whisperModel,
      detectSpeech: (audio) => detectSpeech(vad, audio),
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
