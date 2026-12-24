/** The checks `mockingbird doctor` prints and `mockingbird setup` fixes from, each part probed once. */
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { playbooks } from "./guide.ts";
import { findChrome } from "./install/chrome.ts";
import { MODEL_FILES } from "./install/download.ts";
import { ffmpegTooOld } from "./install/ffmpeg-version.ts";
import { missingFonts } from "./install/fonts.ts";
import { FFMPEG_NEEDS, ffmpegMissing } from "./install/probes.ts";
import { findWhisperServer, pinnedWhisper, WHISPER_HELP_MS } from "./install/whisper.ts";
import { ASR_MODEL_SETTING, findAsrModel, mockingbirdHome, savedSetting } from "./runtime.ts";
import { OLD_PLUGIN_FIX, oldPlugin, tesseractCheck, why } from "./setup-tools.ts";
import { readDictionary } from "./transcript/dictionary.ts";

export type Check = {
  name: string;
  ok: boolean;
  detail: string;
  fix?: string;
  needed: boolean;
  /** What setup can do about it by itself: `models pull` it, or `brew install` it. */
  install?: "pull" | "brew";
};

export type SetupDeps = {
  home?: string;
  mbHome?: string;
  which?: (name: string) => string | null;
  run?: (argv: string[], timeout?: number) => { code: number; out: string; timedOut?: boolean };
  log?: (line: string) => void;
  ask?: (question: string, fallback: boolean) => boolean;
  /** `models pull`, with its progress shown. */
  pull?: () => Promise<number>;
  /** `models pull chrome`, with its progress shown. */
  pullChrome?: () => Promise<number>;
  env?: Record<string, string | undefined>;
  /** Stand-ins for process.platform and process.arch. */
  platform?: string;
  arch?: string;
};

/** Runs a command; a probe passes `timeout`, so a hung program can't hold up doctor. */
export const runIt = (argv: string[], timeout?: number) => {
  try {
    const r = Bun.spawnSync(argv, { stderr: "pipe", timeout, killSignal: "SIGKILL" });
    const timedOut = r.exitedDueToTimeout;
    return { code: r.exitCode ?? 1, out: `${r.stdout}${r.stderr}`, timedOut };
  } catch (error) {
    return { code: 127, out: error instanceof Error ? error.message : String(error) };
  }
};

/** Whether a pinned model is there and whole: the small VAD file is checked against its sha256. */
export function modelThere(mb: string, file: string): boolean {
  const path = join(mb, "models", file);
  if (!existsSync(path)) return false;
  const pinned = MODEL_FILES.find((m) => m.file === file);
  if (!pinned) return true;
  // A big model by its size (hashing 1 GB on every doctor run is slow), the VAD by its sha256.
  if ((pinned.bytes ?? 0) > 50e6) return !pinned.bytes || statSync(path).size === pinned.bytes;
  try {
    return (
      new Bun.CryptoHasher("sha256").update(readFileSync(path)).digest("hex") === pinned.sha256
    );
  } catch {
    // Unreadable is as good as damaged: doctor reports it, setup fetches it again.
    return false;
  }
}

/**
 * git, which only the workspace needs: it keeps projects' versions (#910). A Mac always has
 * /usr/bin/git, and without Apple's command line tools running it opens their install window.
 * `xcode-select -p` never does, so that git runs only once the tools behind it are found.
 */
function gitCheck(
  which: (name: string) => string | null,
  run: NonNullable<SetupDeps["run"]>,
  platform: string,
): Check {
  const git = which("git");
  let broken: string | undefined;
  let fix =
    platform === "darwin"
      ? "`xcode-select --install`"
      : platform === "win32"
        ? "`winget install Git.Git`, then open a new terminal"
        : "install git with your system's package manager, for example `sudo apt install git`";
  if (git === "/usr/bin/git" && platform === "darwin") {
    const tools = run(["xcode-select", "-p"], 10_000);
    const at = tools.out.trim();
    // DEVELOPER_DIR may name Xcode.app itself, which `-p` prints as it is.
    const there = ["usr/bin/git", "Contents/Developer/usr/bin/git"].some((p) =>
      existsSync(join(at, p)),
    );
    if (tools.code !== 0 || !at) broken = "Apple's command line tools aren't installed";
    else if (!there) {
      broken = `Apple's command line tools aren't at ${at}`;
      fix += ", then `sudo xcode-select --reset`";
    }
  }
  if (git && !broken) {
    const r = run([git, "--version"], 10_000);
    if (r.code !== 0) broken = why(r);
    // Xcode's git won't run until its licence is accepted, and installing again doesn't do that.
    if (broken && platform === "darwin" && /license/i.test(r.out)) {
      fix = "`sudo xcodebuild -license`";
    }
  }
  const without = "the workspace can't make projects or keep versions; everything else works";
  return {
    name: "git",
    needed: false,
    ok: !!git && !broken,
    detail: !git
      ? `missing: ${without}`
      : broken
        ? `${git} won't run (${broken}): ${without}`
        : git,
    fix,
  };
}

/** Every check, in the order `doctor` prints them. `needed` ones decide its exit code. */
export function checks(deps: SetupDeps = {}): Check[] {
  const which = deps.which ?? ((name: string) => Bun.which(name));
  // Probes only: setup's own `brew install` takes minutes, and runs without one.
  const run = deps.run ?? runIt;
  const mb = deps.mbHome ?? mockingbirdHome();
  const brew = which("brew") ? "`brew install" : "install";
  const list: Check[] = [];

  const ffmpeg = which("ffmpeg");
  // Every encoder and filter the engine uses, as `status` checks them.
  // A listing from an ffmpeg that failed isn't trusted: it says why instead.
  let broken: string | undefined;
  const lacks = ffmpeg
    ? ffmpegMissing((what) => {
        const r = run(["ffmpeg", "-hide_banner", what], 10_000);
        if (r.code !== 0) broken ??= why(r);
        return r.out;
      })
    : [];
  // Homebrew's ffmpeg has them all; another one earlier on the PATH can hide it.
  const brewed = "/opt/homebrew/bin/ffmpeg";
  const hidden = !!ffmpeg && ffmpeg !== brewed && existsSync(brewed);
  // Without an encoder render can't write a file, so that's needed. A missing
  // filter only takes the tool that uses it (scdet: scenes), so it's reported
  // and doesn't stop setup: a dependency dying degrades, it never breaks every tool.
  const encoders = lacks.filter((n) => FFMPEG_NEEDS.encoders.includes(n));
  const filters = lacks.filter((n) => !encoders.includes(n));
  const fix = hidden
    ? `put /opt/homebrew/bin before ${ffmpeg?.replace(/\/ffmpeg$/, "")} on your PATH, so Homebrew's ffmpeg is used`
    : `${brew} ffmpeg${brew.startsWith("`") ? "`" : ""}`;
  list.push({
    name: "ffmpeg",
    needed: true,
    ok: !!ffmpeg && !broken && !encoders.length,
    detail: !ffmpeg
      ? "missing"
      : broken
        ? `${ffmpeg} won't run: ${broken}`
        : !encoders.length
          ? ffmpeg
          : `${ffmpeg} is built without ${encoders.join(", ")}, which render encodes with`,
    fix,
  });
  const old =
    ffmpeg && !broken
      ? ffmpegTooOld(
          run(["ffmpeg", "-hide_banner", "-version"], 10_000).out,
          (deps.platform ?? process.platform) as NodeJS.Platform,
          ffmpeg,
        )
      : null;
  if (old) {
    // Not needed: what works with it today keeps working.
    list.push({
      name: "ffmpeg version",
      needed: false,
      ok: false,
      // The remedy is in it, the same one `status` gives.
      detail: old,
    });
  }
  if (ffmpeg && !broken && filters.length) {
    list.push({
      name: "ffmpeg filters",
      needed: false,
      ok: false,
      detail: `${ffmpeg} is built without ${filters.join(", ")}; the tools that use them won't work`,
      fix,
    });
  }
  // The one transcribe runs: the override, the pinned download, or the PATH's.
  const env = deps.env ?? process.env;
  const system = `${deps.platform ?? process.platform}-${deps.arch ?? process.arch}`;
  const whisper = findWhisperServer(env, mb, which, system);
  const pinned = pinnedWhisper(mb, system);
  const there = !!whisper && (existsSync(whisper) || !!which(whisper));
  // There isn't enough: a build for a newer glibc is there but can't load (#223).
  const help = there && whisper ? run([whisper, "--help"], WHISPER_HELP_MS) : undefined;
  const serverOverride = env.MOCKINGBIRD_WHISPER_SERVER;
  list.push({
    name: "whisper-server",
    needed: true,
    ok: !!help && help.code === 0,
    detail: !there
      ? serverOverride
        ? `${serverOverride} (MOCKINGBIRD_WHISPER_SERVER) isn't there`
        : "missing"
      : help?.timedOut
        ? `${whisper} took too long to answer --help (over ${WHISPER_HELP_MS / 1000} s)`
        : help && help.code !== 0
          ? `${whisper} won't start: ${why(help)}`
          : (whisper as string),
    // The override always wins, so downloading another wouldn't help. A slow one
    // may be fine, so it isn't told to install another.
    fix: help?.timedOut
      ? `run \`${whisper} --help\` once and let it finish, then run \`mockingbird doctor\` again`
      : serverOverride
        ? "point MOCKINGBIRD_WHISPER_SERVER at a whisper-server that runs, or unset it"
        : there
          ? "install a whisper-server built for this computer (`brew install whisper-cpp`, or build whisper.cpp) and set MOCKINGBIRD_WHISPER_SERVER to it"
          : pinned
            ? "`mockingbird models pull` (downloads whisper.cpp's build)"
            : `${brew} whisper-cpp${brew.startsWith("`") ? "`" : ""}`,
    // Only a missing one with no override; one that won't start needs the person.
    install: serverOverride || there ? undefined : pinned ? "pull" : "brew",
  });
  // The model transcribe would load: MOCKINGBIRD_ASR_MODEL, the saved
  // choice, or the default, as findAsrModel picks it.
  let speech: string;
  let speechOk = true;
  try {
    speech = basename(
      findAsrModel(
        join(mb, "models"),
        env.MOCKINGBIRD_ASR_MODEL,
        () => {},
        savedSetting(ASR_MODEL_SETTING, mb),
      ),
    );
    // A pinned model cut short (an empty file, a download stopped halfway) won't load.
    // A path (either separator) is outside models/; a bare name is in it.
    const inModels = !/[\\/]/.test(env.MOCKINGBIRD_ASR_MODEL ?? "");
    if (inModels && !modelThere(mb, speech)) throw new Error(`${speech} is damaged or incomplete`);
  } catch (error) {
    speechOk = false;
    speech = error instanceof Error ? (error.message.split("\n")[0] ?? "missing") : "missing";
  }
  list.push({
    name: "speech model",
    needed: true,
    ok: speechOk,
    detail: speech,
    fix: "`mockingbird models pull`, or set MOCKINGBIRD_ASR_MODEL to a model that's there",
  });
  const vad = modelThere(mb, "silero_vad.onnx");
  list.push({
    name: "speech detection model",
    needed: true,
    ok: vad,
    detail: vad ? "silero_vad.onnx" : "missing or damaged",
    fix: "`mockingbird models pull`",
  });
  let words: string;
  let readable = true;
  try {
    words = `${readDictionary(mb).length} words`;
  } catch (error) {
    readable = false;
    words = `data.db can't be read: ${error instanceof Error ? error.message : error}`;
  }
  list.push({
    name: "dictionary",
    needed: false,
    ok: readable,
    detail: words,
    fix: `move ${join(mb, "data.db")} aside; names are then spelled as heard`,
  });
  // Captions, `motion` and `music` all draw in the pinned Chrome (#145, #155, #170).
  const chrome = findChrome(deps.env ?? process.env, mb);
  // A MOCKINGBIRD_CHROME that can't run wins over the pinned one, so a download wouldn't fix it.
  const override = (deps.env ?? process.env).MOCKINGBIRD_CHROME;
  list.push({
    name: "chrome",
    needed: false,
    ok: !!chrome,
    detail:
      chrome ??
      (override
        ? `MOCKINGBIRD_CHROME is ${override}, which isn't a program that can run`
        : "missing: captions become plain subtitles, and motion and music can't run"),
    fix: override
      ? "point MOCKINGBIRD_CHROME at a Chrome that runs, or unset it"
      : "`mockingbird models pull chrome`",
  });
  // The styles' fonts come with Chrome; an install from before #276 lacks the newer ones.
  const fonts = missingFonts(mb);
  list.push({
    name: "fonts",
    needed: false,
    ok: fonts.length === 0,
    detail: fonts.length ? `missing ${fonts.join(", ")}: styles draw in a fallback` : "all pinned",
    fix: "`mockingbird models pull chrome`",
  });
  const books = playbooks().length;
  list.push({
    name: "playbooks",
    needed: false,
    ok: books > 0,
    detail: books ? `${books}, for \`guide\`` : "the plugin/ folder is missing",
    fix: "reinstall mockingbird",
  });
  if (oldPlugin(deps.env ?? process.env, deps.home ?? homedir())) {
    list.push({
      name: "old plugin",
      needed: false,
      ok: false,
      detail:
        "Claude Code has the old mockingbird-studio plugin, whose playbooks don't match this engine",
      fix: OLD_PLUGIN_FIX,
    });
  }
  list.push(gitCheck(which, run, deps.platform ?? process.platform));
  list.push(tesseractCheck(which));
  return list;
}
