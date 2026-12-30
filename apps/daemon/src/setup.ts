/**
 * `mockingbird doctor` checks every part and says how to fix what's broken;
 * `mockingbird setup` fixes it, asking first, then adds mockingbird to the
 * coding agents on this computer (#141). Both work from the same checks.
 */
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { type Agent, agents } from "./agents.ts";
import { findChrome, pinnedChrome } from "./install/chrome.ts";
import { MODEL_FILES } from "./install/download.ts";
import { missingFonts } from "./install/fonts.ts";
import { gb } from "./install/models-command.ts";
import { tilde } from "./install/tilde.ts";
import { pinnedWhisper } from "./install/whisper.ts";
import { mockingbirdHome } from "./runtime.ts";
import { type Check, checks, modelThere, runIt, type SetupDeps } from "./setup-checks.ts";
import { offerTesseract, why } from "./setup-tools.ts";
import { UsageError } from "./transcribe.ts";

export const SETUP_USAGE = `usage: mockingbird setup [--yes]

Installs what's missing (ffmpeg and whisper-cpp with Homebrew, the speech
models, the headless Chrome that captions and motion draw in, on a Mac
Apple's command line tools for the workspace's versions, and tesseract for
screen_privacy), then adds
mockingbird to the coding agents on this computer. It asks before each step;
--yes answers yes to all of them but Apple's tools, which open a window.`;

export const DOCTOR_USAGE = `usage: mockingbird doctor [--json]

Checks every part mockingbird needs and says how to fix what's broken, then
lists the coding agents on this computer and whether each has mockingbird.
Exits 1 if something transcribe or render needs is missing.`;

/** Throws a UsageError for anything but \`allowed\`; true when help was asked for and printed. */
function helped(
  args: string[],
  allowed: string,
  usage: string,
  log: (line: string) => void,
): boolean {
  if (args.some((a) => a === "-h" || a === "--help")) {
    log(usage);
    return true;
  }
  const other = args.find((a) => a !== allowed);
  if (other) throw new UsageError(`unknown option "${other}"\n\n${usage}`);
  return false;
}

/** The full path an agent's config should run: the `mockingbird` command the installer or Homebrew put in place. */
export function commandPath(deps: SetupDeps = {}): string | undefined {
  const which = deps.which ?? ((name: string) => Bun.which(name));
  const home = deps.home ?? homedir();
  // install.ps1's shim is on the user PATH, which a shell opened before the install doesn't see.
  const known = [
    join(home, ".local", "bin", "mockingbird"),
    join(deps.mbHome ?? mockingbirdHome(), "bin", "mockingbird.cmd"),
    "/opt/homebrew/bin/mockingbird",
  ];
  // Undefined when there's none: an agent's own PATH may not have a bare `mockingbird`.
  return which("mockingbird") ?? known.find((p) => existsSync(p));
}

/** `mockingbird doctor`: each check, then each agent, then 0 if everything needed is there. */
export function doctor(
  args: string[],
  deps: SetupDeps = {},
  /** What setup already read, when it has installed nothing since: probing again would learn the same. */
  known?: { checks: Check[]; agents: Agent[] },
): number {
  const log = deps.log ?? ((line: string) => console.log(line));
  if (helped(args, "--json", DOCTOR_USAGE, log)) return 0;
  const all = known?.checks ?? checks(deps);
  const command = commandPath(deps);
  // Each agent's state comes from its own config, so they're listed either way.
  const found = known?.agents ?? agents(command ?? "mockingbird", deps);
  if (args.includes("--json")) {
    const agentList = found.map(({ name, where, registered, stopsLongCalls }) => ({
      name,
      where,
      registered,
      stopsLongCalls,
    }));
    log(JSON.stringify({ checks: all, agents: agentList }, null, 2));
  } else {
    // The JSON above is for a program, which needs the paths whole.
    const print = (line: string) => log(tilde(line, deps.home));
    const width =
      Math.max(...all.map((c) => c.name.length), ...found.map((a) => a.name.length)) + 2;
    for (const c of all) {
      print(`${c.ok ? "✓" : c.needed ? "✗" : "!"} ${c.name.padEnd(width)}${c.detail}`);
      if (!c.ok && c.fix) print(`  ${"".padEnd(width)}fix: ${c.fix}`);
    }
    for (const a of found) {
      const has = a.stopsLongCalls
        ? "has mockingbird, but stops it before a long video is done: `mockingbird setup`"
        : a.registered
          ? "has mockingbird"
          : "doesn't have mockingbird yet: `mockingbird setup`";
      print(`${a.registered && !a.stopsLongCalls ? "✓" : "!"} ${a.name.padEnd(width)}${has}`);
    }
    if (!command) {
      print(
        `! ${"agents".padEnd(width)}the \`mockingbird\` command isn't on the PATH, so no agent can run it`,
      );
    } else if (!found.length) {
      print(`! ${"agents".padEnd(width)}none found; see docs/MCP.md to add mockingbird to yours`);
    }
  }
  return all.every((c) => c.ok || !c.needed) ? 0 : 1;
}

/** `mockingbird setup [--yes]`: installs what's missing, after asking, and adds mockingbird to each agent. */
export async function setup(args: string[], deps: SetupDeps = {}): Promise<number> {
  const log = deps.log ?? ((line: string) => console.log(line));
  if (helped(args, "--yes", SETUP_USAGE, log)) return 0;
  const yes = args.includes("--yes");
  const ask = (question: string, fallback = true) =>
    yes || (deps.ask ?? (() => fallback))(question, fallback);
  const which = deps.which ?? ((name: string) => Bun.which(name));
  // Whether anything below changes what `checks` or `agents` would say.
  let changed = false;
  const run = (argv: string[]) => {
    changed = true;
    return (deps.run ?? runIt)(argv);
  };

  const first = checks(deps);
  const broken = first.filter((c) => !c.ok && c.needed);
  const ffmpeg = broken.find((c) => c.name === "ffmpeg");
  // Homebrew's copy is there but hidden: installing it again changes nothing.
  if (ffmpeg?.fix?.startsWith("put ")) {
    log(
      `ffmpeg: ${ffmpeg.detail}. To fix it, ${ffmpeg.fix}, then run \`mockingbird setup\` again.`,
    );
    return 1;
  }
  const mb = deps.mbHome ?? mockingbirdHome();
  const system = `${deps.platform ?? process.platform}-${deps.arch ?? process.arch}`;
  // Linux and Windows download whisper.cpp's own build with the models, no Homebrew needed.
  const pinned = pinnedWhisper(mb, system);
  const server = broken.find((c) => c.name === "whisper-server");
  // Only a missing one is installed here; an override or a build that won't start needs the person.
  const noServer = server?.install !== undefined;
  if (server && !noServer) log(`whisper-server: ${server.detail}. To fix it, ${server.fix}.`);
  const formulas = [...(ffmpeg ? ["ffmpeg"] : []), ...(noServer && !pinned ? ["whisper-cpp"] : [])];
  if (formulas.length) {
    if (!which("brew")) {
      log(
        `mockingbird needs ${formulas.join(" and ")}. Install them, then run \`mockingbird setup\` again.`,
      );
      return 1;
    }
    if (!ask(`Install ${formulas.join(" and ")} with Homebrew? [Y/n]`)) return 1;
    const r = run(["brew", "install", ...formulas]);
    if (r.code !== 0) {
      log(`brew install ${formulas.join(" ")} failed:\n${r.out.trim()}`);
      return 1;
    }
  }
  const absent = MODEL_FILES.filter((m) => !modelThere(mb, m.file));
  const needModels = broken.some((c) => c.name.endsWith("model")) && absent.length > 0;
  if (needModels || (noServer && pinned)) {
    // `models pull` checks every pinned file and fetches any that's missing or
    // fails its sha256, so the most it can download is all of them, then
    // whisper-server where it's pinned.
    const size = MODEL_FILES.reduce((sum, m) => sum + (m.bytes ?? 0), 0);
    const hosts = [...MODEL_FILES.map((m) => m.url), ...(pinned ? [pinned.archive.url] : [])];
    const from = [...new Set(hosts.map((u) => new URL(u).host))].join(" and ");
    const what = pinned ? "the speech models and whisper-server" : "the speech models";
    if (ask(`Download ${what} (up to ${gb(size)}) from ${from}? [Y/n]`)) {
      changed = true;
      const code = await (deps.pull ?? (() => Promise.resolve(1)))();
      if (code !== 0) return code;
    } else {
      // Agents can still be added: the tools that don't transcribe work without the models.
      log(`Skipped ${what}: transcribe and captions need them (\`mockingbird models pull\`).`);
    }
  }

  // Not needed to transcribe or cut, so a no or a failed download carries on.
  const override = (deps.env ?? process.env).MOCKINGBIRD_CHROME;
  const chromePin = pinnedChrome(mb, system);
  if (override && !findChrome(deps.env ?? process.env, mb)) {
    log(
      `MOCKINGBIRD_CHROME is ${override}, which isn't a program that can run: point it at a Chrome that runs, or unset it.`,
    );
  } else if (missingFonts(mb).length || (chromePin && !findChrome(deps.env ?? process.env, mb))) {
    const what = chromePin
      ? "the headless Chrome that captions and motion graphics draw in, and its fonts (about 150 MB), from storage.googleapis.com and raw.githubusercontent.com"
      : "the fonts that captions and motion graphics use (about 60 MB), from raw.githubusercontent.com";
    if (ask(`Download ${what}? [Y/n]`)) {
      changed = true;
      // A pull that throws (an unpack that fails) counts as a failed download, not the end of setup.
      const code = await (deps.pullChrome ?? (() => Promise.resolve(1)))().catch((error) => {
        log(`Chrome: ${error instanceof Error ? error.message : error}`);
        return 1;
      });
      // With no pin the pull exits 1 even when the fonts arrived, and says why itself.
      if (chromePin ? code !== 0 : missingFonts(mb).length) {
        log(
          `${chromePin ? "Chrome" : "The fonts"} didn't download: run \`mockingbird models pull chrome\` to try again.`,
        );
      }
    } else {
      log(
        chromePin
          ? "Skipped Chrome: captions become plain subtitles, and motion and music can't run (`mockingbird models pull chrome`)."
          : "Skipped the fonts: styles draw in a fallback (`mockingbird models pull chrome`).",
      );
    }
  }

  const git = first.find((c) => c.name === "git");
  if (git?.install === "apple") {
    // Only the workspace needs them, so a no or a failure carries on. Anywhere else git's `fix:` below is the command.
    log(git.detail);
    // Not for `--yes`: an agent runs that once the person has agreed to something else.
    const question = "Install Apple's command line tools? A window of Apple's opens. [y/N]";
    if (!yes && ask(question, false)) {
      const r = run(["xcode-select", "--install"]);
      log(
        r.code === 0
          ? "Apple's window is open. When it's done, run `mockingbird setup` again."
          : `Apple's installer didn't open: ${why(r)}`,
      );
    } else log("Skipped Apple's command line tools (`xcode-select --install`).");
  }
  offerTesseract({ which, run, ask, log });
  const command = commandPath(deps);
  if (!command) {
    log(
      "The `mockingbird` command isn't on the PATH, so no agent could run it. Reinstall, then run setup again.",
    );
    return 1;
  }
  const listed = agents(command, deps);
  const missing: Agent[] = listed.filter((a) => !a.registered);
  let failed = false;
  const register = (a: Agent, done: string) => {
    try {
      changed = true;
      const note = a.register();
      log(done);
      if (note) log(`${a.name}: ${note}`);
      return true;
    } catch (error) {
      log(`${a.name}: ${error instanceof Error ? error.message : error}`);
      return false;
    }
  };
  if (missing.length && ask(`Add mockingbird to ${missing.map((a) => a.name).join(", ")}? [Y/n]`)) {
    for (const a of missing) {
      const done = `added mockingbird to ${a.name} (${a.where}); restart it to load the tools`;
      if (!register(a, done)) failed = true;
    }
  }
  for (const a of listed.filter((a) => a.stopsLongCalls)) {
    const file = tilde(a.where, deps.home);
    const question = `${a.name} stops a tool within minutes, too soon for a long video. Give mockingbird a day in its settings (${file})? [Y/n]`;
    // mockingbird works there without it, so one that can't be written doesn't fail setup.
    if (ask(question)) register(a, `${a.name} gives mockingbird a day now (${file}); restart it`);
  }
  log("");
  const checked = doctor([], deps, changed ? undefined : { checks: first, agents: listed });
  return failed ? 1 : checked;
}
