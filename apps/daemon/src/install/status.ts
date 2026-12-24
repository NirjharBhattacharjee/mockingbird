import { existsSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { findAsrModel, mockingbirdHome, savedModelFor, spokenLanguage } from "../runtime.ts";
import { OLD_PLUGIN_FIX, oldPlugin } from "../setup-tools.ts";
import { findChrome } from "./chrome.ts";
import { ffmpegTooOldAsync } from "./ffmpeg-version.ts";
import { missingFonts } from "./fonts.ts";
import { ffmpegMissingAsync, keptProbe } from "./probes.ts";
import { tilde } from "./tilde.ts";
import { findWhisperServer, noAnswer, pinnedWhisper, wontStart } from "./whisper.ts";

/**
 * The Whisper model transcription would load, as a name in models/ or the path
 * it's at; or, when there's none, the error transcribe would give, which says
 * which file it looked for and what to run.
 */
function activeModel(
  home: string,
  env: Record<string, string | undefined>,
): { model: string | null; error: string | null } {
  const models = join(home, "models");
  try {
    const saved = savedModelFor(spokenLanguage(env), home);
    const file = findAsrModel(models, env.MOCKINGBIRD_ASR_MODEL, () => {}, saved);
    // MOCKINGBIRD_ASR_MODEL can name a file anywhere, which listModels can't see.
    // resolve, so a path written with / on Windows still counts as in models/.
    return {
      model: resolve(dirname(file)) === resolve(models) ? basename(file) : file,
      error: null,
    };
  } catch (e) {
    return { model: null, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * How long `status` waits for `whisper-server --help`: an MCP client gives up on a
 * call after 60 s, so `doctor`, `setup` and `models pull` wait that long instead.
 */
const HELP_MS = 10_000;

/**
 * What `status` and the MCP `status` tool report. The dictionary is counted by
 * the caller: install can't import transcript, which imports install.
 */
export async function installStatus(
  countWords: (home: string) => number,
  home = mockingbirdHome(),
  which = (name: string) => Bun.which(name),
  env = process.env,
  missing: (ffmpeg: string) => string[] | Promise<string[]> = ffmpegMissingAsync,
  starts = (program: string) => wontStart(program, HELP_MS),
) {
  const server = findWhisperServer(env, home, which);
  const serverPath = server === undefined ? null : existsSync(server) ? server : which(server);
  // One that's there but can't run (no execute bit, a missing loader) says why,
  // not "missing": installing another wouldn't fix an override. Only an answer
  // that it starts is kept: a failure may be fixed without touching the file.
  const serverError = serverPath
    ? await keptProbe(serverPath, async () => {
        const error = (await starts(serverPath)) ?? null;
        return { value: error, kept: error === null };
      })
    : null;
  const slow = serverError === noAnswer(HELP_MS);
  let words = 0;
  try {
    words = countWords(home);
  } catch {
    // An unreadable data.db shows as an empty dictionary here; transcribe says why.
  }
  const ffmpeg = which("ffmpeg");
  // Asked together with the listings, so status waits no longer for it.
  const [ffmpegMissing, ffmpegTooOld] = ffmpeg
    ? await Promise.all([missing(ffmpeg), ffmpegTooOldAsync(ffmpeg)])
    : [[], null];
  const asr = activeModel(home, env);
  // Chrome and every pinned font: without one, a style draws in a fallback (#276).
  const chromeMissing = [
    ...(findChrome(env, home) === undefined ? ["Chrome"] : []),
    // A family is listed once, though its weights are separate files.
    ...new Set(missingFonts(home)),
  ];
  return {
    transcriptionModel: asr.model,
    /** Why there's no transcription model: the file looked for and what to run. */
    transcriptionModelError: asr.error,
    vadModel: existsSync(join(home, "models", "silero_vad.onnx")),
    ffmpeg: ffmpeg !== null,
    /** What the system's ffmpeg was built without, of what the engine uses. */
    ffmpegMissing,
    /** Set when the ffmpeg found is older than mockingbird needs: its version and how to get a newer one. */
    ffmpegTooOld,
    whisperServer: serverPath !== null && serverError === null,
    /** Why the whisper-server found won't start, if it won't. */
    whisperServerError: slow ? null : serverError,
    /** Set when the whisper-server found didn't answer in time: it isn't known to be broken. */
    whisperServerPending: slow
      ? `hasn't answered --help in ${HELP_MS / 1000} s yet, and a first start can take longer: \`mockingbird doctor\` waits longer for it`
      : null,
    chrome: chromeMissing.length === 0,
    /** What `chrome` is missing: "Chrome" and each pinned font not downloaded. */
    chromeMissing,
    dictionaryWords: words,
    /** The mockingbird-studio plugin from before v0.4.2 is installed: tell the user to switch (#256). */
    oldPlugin: oldPlugin(env) ? OLD_PLUGIN_FIX : null,
  };
}

/** `mockingbird status`: prints the report; 0 only when transcription can run. */
export function printStatus(
  s: Awaited<ReturnType<typeof installStatus>>,
  log = (line: string) => console.log(line),
  home?: string,
): number {
  const print = (line: string) => log(tilde(line, home));
  const yes = (ok: boolean, missing: string) => (ok ? "installed" : `missing: ${missing}`);
  // The error names the file it looked for and what to run, e.g. a MOCKINGBIRD_ASR_MODEL that isn't there.
  const asrLine =
    s.transcriptionModel ?? `missing: ${s.transcriptionModelError?.replace(/\n/g, " ")}`;
  print(`transcription model: ${asrLine}`);
  print(`speech detection:    ${yes(s.vadModel, "`mockingbird models pull`")}`);
  const getFfmpeg =
    process.platform === "win32"
      ? "`winget install Gyan.FFmpeg`"
      : process.platform === "linux"
        ? "your package manager's ffmpeg, e.g. `sudo apt install ffmpeg`"
        : "`brew install ffmpeg`";
  const ffmpegLine = s.ffmpegMissing.length
    ? `installed, but built without ${s.ffmpegMissing.join(", ")}: install a full build (${getFfmpeg})`
    : yes(s.ffmpeg, getFfmpeg);
  print(`ffmpeg:              ${ffmpegLine}`);
  // A warning only: the exit code doesn't change.
  if (s.ffmpegTooOld) print(`ffmpeg version:      ${s.ffmpegTooOld}`);
  const getWhisper = pinnedWhisper() ? "`mockingbird models pull`" : "`brew install whisper-cpp`";
  const whisperLine = s.whisperServerPending
    ? `installed, but ${s.whisperServerPending}`
    : s.whisperServerError
      ? `installed, but it won't start (${s.whisperServerError}): \`mockingbird doctor\` says how to fix it`
      : yes(s.whisperServer, getWhisper);
  print(`whisper-server:      ${whisperLine}`);
  print(
    `chrome:              ${yes(s.chrome, `${s.chromeMissing.join(", ")}: \`mockingbird models pull chrome\``)}`,
  );
  print(`dictionary:          ${s.dictionaryWords} words`);
  if (s.oldPlugin) print(`old plugin:          mockingbird-studio is installed: ${s.oldPlugin}`);
  return s.transcriptionModel &&
    s.vadModel &&
    s.ffmpeg &&
    !s.ffmpegMissing.length &&
    s.whisperServer
    ? 0
    : 1;
}
