import "@mockingbird/privacy";
import { join } from "node:path";
import { bakeInto } from "@mockingbird/grade/bake";
import { cancellable } from "@mockingbird/motion/children";
import { main as colorNotesMain } from "./colour/notes/command.ts";
import { pullChrome } from "./install/chrome.ts";
import { MODNET_FILE, pullModels } from "./install/download.ts";
import { MODELS_USAGE, modelsCommand, type SaveSetting } from "./install/models-command.ts";
import { pullOne, pullWithProgress } from "./install/pull.ts";
import { installStatus, printStatus } from "./install/status.ts";
import { pullWhisper } from "./install/whisper.ts";
import { serve } from "./mcp/server.ts";
import { main as recordMain } from "./record.ts";
import { mockingbirdHome } from "./runtime.ts";
import { doctor, setup } from "./setup.ts";
import { main as transcribeMain, UsageError } from "./transcribe.ts";
import { main as dictionaryMain, readDictionary, withStore } from "./transcript/dictionary.ts";
import { uninstallCommand } from "./uninstall.ts";
import { main as projectsMain } from "./workspace/command.ts";
import { main as workspaceMain } from "./workspace/serve.ts";

/** The commands, for `--help`. */
export const COMMANDS: { name: string; summary: string }[] = [
  { name: "transcribe", summary: "an audio or video file's speech, with timestamps" },
  { name: "record", summary: "record the microphone into a file, for a voiceover" },
  { name: "dictionary", summary: "list, add and remove words it should spell right" },
  {
    name: "color-notes",
    summary: "list, add and forget what you've told agents about colour",
  },
  { name: "models", summary: "list the transcription models, or `models use <file>` one" },
  {
    name: "models pull",
    summary:
      "download the speech models, and whisper-server on Linux and\nWindows; `models pull <name or URL>` any Whisper model;\n`models pull chrome` the Chrome motion renders HTML in;\n`models pull modnet` the model subject masks run (26 MB)\n(these and `setup` are the only commands that use the network)",
  },
  {
    name: "setup",
    summary: "install what's missing and add it to your coding agents\n(asks first; --yes doesn't)",
  },
  { name: "doctor", summary: "check every part, and say how to fix what's broken" },
  { name: "status", summary: "whether the models and tools it needs are installed" },
  { name: "mcp", summary: "serve the editing tools to an AI agent over MCP" },
  { name: "projects", summary: "list, make and add projects, and import footage and assets" },
  { name: "workspace", summary: "open the workspace: projects and threads with an agent" },
  {
    name: "uninstall",
    summary: "remove mockingbird and what it installed\n(asks first; --yes doesn't)",
  },
];

const USAGE = `Usage: mockingbird <command> [options]

The video editor you talk to. Your AI agent transcribes, cuts, captions,
grades, animates and renders real footage with it, on this computer.

Commands:
${[...COMMANDS, { name: "-h, --help", summary: "show this help" }]
  .map(
    ({ name, summary }) => `  ${name.padEnd(13)}${summary.replaceAll("\n", `\n${" ".repeat(15)}`)}`,
  )
  .join("\n")}

Run a command with --help for its own options, e.g. \`mockingbird transcribe --help\`.`;

const log = (message: string) => console.error(message);

type StatusArgs = Parameters<typeof installStatus> extends [unknown, unknown?, ...infer R] ? R : [];

/** The install report with the dictionary's word count, which only this file can join to it. */
export const engineStatus = (home = mockingbirdHome(), ...rest: StatusArgs) =>
  installStatus((dir) => readDictionary(dir).length, home, ...rest);

/** `models use` saves its choice through this: only this file may open the store for install/. */
export const saveSetting: SaveSetting = (key, value, home, log) =>
  withStore((store) => store.setSetting(key, value), home, log);

/** Commands whose own parser prints their help. Any other gets its lines from COMMANDS. */
const OWN_HELP = "transcribe record dictionary color-notes setup doctor projects workspace".split(
  " ",
);

export async function main(argv: string[] = Bun.argv.slice(2)): Promise<number> {
  const [command, ...given] = argv;
  let rest = given;
  // Asked for before anything runs: nothing is removed, downloaded or served (#935).
  const end = given.indexOf("--");
  if (given.slice(0, end < 0 ? given.length : end).some((a) => a === "-h" || a === "--help")) {
    const lines = COMMANDS.filter((c) => c.name.split(" ")[0] === command);
    if (command && OWN_HELP.includes(command)) rest = ["--help"];
    else if (lines.length) {
      // `models` has flags its summaries don't name.
      if (command === "models") console.log(MODELS_USAGE);
      else console.log(`Usage: mockingbird ${command}\n${lines[0]?.summary}`);
      return 0;
    }
  }
  switch (command) {
    case undefined:
    case "-h":
    case "--help":
    case "help":
      console.log(USAGE);
      return 0;
    case "status":
      return printStatus(await engineStatus());
    case "doctor":
      return doctor(rest);
    case "setup":
      return setup(rest, {
        ask: (question, fallback) => {
          const answer = prompt(question);
          // No input at all (closed, or not a terminal) is a no, never the default.
          if (answer === null) return false;
          return answer.trim() ? /^y/i.test(answer.trim()) : fallback;
        },
        pull: pullWithProgress,
        pullChrome: () => pullWithProgress(pullChrome),
      });
    case "models":
      if (rest.length === 1 && rest[0] === "pull") return pullWithProgress();
      if (rest.length === 2 && rest[0] === "pull" && rest[1] === "chrome") {
        return pullWithProgress(pullChrome);
      }
      if (rest.length === 2 && rest[0] === "pull" && rest[1] === "modnet") {
        return pullWithProgress(pullModels, [MODNET_FILE]);
      }
      if (rest.length === 2 && rest[0] === "pull" && rest[1] === "whisper-server") {
        return pullWithProgress((deps) => pullWhisper({ ...deps, force: true }));
      }
      if (rest[0] === "pull") return pullOne(rest.slice(1));
      return modelsCommand(rest, { saveSetting });
    case "dictionary":
      return dictionaryMain(rest);
    case "color-notes":
      return colorNotesMain(rest);
    case "transcribe": {
      // A signal gives whisper-server and ffmpeg a watcher, so they end with
      // this command however it's ended (#881). The three signals it can catch
      // abort it too, in case the watcher didn't start, then end it as before.
      const stop = new AbortController();
      for (const name of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
        process.once(name, () => {
          stop.abort();
          process.kill(process.pid, name);
        });
      }
      return cancellable(stop.signal, () => transcribeMain(rest));
    }
    case "record":
      return recordMain(rest);
    case "uninstall":
      return uninstallCommand(rest);
    case "projects":
      return projectsMain(rest);
    case "workspace":
      return workspaceMain(rest);
    case "mcp":
      return serve(async () => engineStatus(), log);
    default:
      throw new UsageError(`unknown command "${command}"`);
  }
}

if (import.meta.main) {
  bakeInto(join(mockingbirdHome(), "cache", "grades"));
  main().then(
    (code) => process.exit(code),
    (error) => {
      if (error instanceof UsageError) {
        log(`error: ${error.message}\n\n${USAGE}`);
        process.exit(2);
      }
      log(`error: ${error instanceof Error ? error.message : String(error)}`);
      process.exit(1);
    },
  );
}
