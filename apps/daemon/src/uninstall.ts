import { existsSync, lstatSync, readFileSync, readlinkSync, realpathSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, sep } from "node:path";
import { gitAny } from "@mockingbird/versions";
import { readNotes } from "./colour/notes/notes.ts";
import { noteLine } from "./colour/notes/words.ts";
import { retireDictation } from "./retire.ts";
import { mockingbirdHome } from "./runtime.ts";
import { UsageError } from "./transcribe.ts";
import { formatEntry, readDictionary } from "./transcript/dictionary.ts";
import { clonePristine, type Git, isHomebrew } from "./uninstall-clone.ts";
import {
  byHand,
  homeFolders,
  type Kept,
  removeEmpty,
  saveCopy,
  sizeOf,
  sortHome,
  tooBig,
  workspace,
  workspaceOpen,
} from "./uninstall-home.ts";
import { AGENTS, toolsLeft } from "./uninstall-left.ts";
import { hasLines, removeFromPath, takeLines } from "./uninstall-path.ts";

/** The first line the installer writes into ~/.local/bin/mockingbird. */
const SHIM_MARK = "# Written by scripts/install.sh";

export type UninstallDeps = {
  home?: string;
  /** ~/.mockingbird, or MOCKINGBIRD_HOME. */
  mockingbirdHome: string;
  /** The folder the engine runs from: a clone, or Homebrew's. */
  root: string;
  platform: NodeJS.Platform;
  /** Asks a yes/no question; what the user typed, or null with no terminal. */
  ask: (question: string) => string | null;
  log: (message: string) => void;
  /** Removes what dictation left (retire.ts): its agent, runner app and Fn setting. */
  retire: () => string[];
  git: Git;
  /** Takes a folder, however it's spelled, out of the user's PATH on Windows, and nothing else; whether it was there. */
  unpath: (spellings: string[]) => boolean;
  /** Whether a model is one the engine downloads by itself, by what's in it. */
  fetched?: (path: string) => boolean;
  /** Where zsh keeps .zshrc: ZDOTDIR as zsh sees it, or the home folder. */
  zdotdir?: string;
};

/**
 * `~/.mockingbird`, when that's the folder `mb` is, by any name: mockingbird's alone. Any other
 * home can be a drive or a folder with the user's own files in it (#875), and so can what
 * `~/.mockingbird` links to, so both are left whole.
 */
function usualHome(mb: string, home: string): string | undefined {
  const usual = join(home, ".mockingbird");
  try {
    const same = realpathSync.native(mb) === realpathSync.native(usual);
    return same && !isLink(usual) ? usual : undefined;
  } catch {
    return undefined;
  }
}

const isLink = (path: string) => lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink();

const why = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * `mockingbird uninstall` (#55): what an install put on this computer, after
 * one question. In `~/.mockingbird` only what the engine can fetch or make
 * again goes (uninstall-home.ts); the user's work is named and kept, unless
 * they answer no to keeping it (#855). The dictionary is copied out first,
 * and a home of the user's own is left whole. Anything that can lose the
 * user's data stops it before anything is deleted; after that each removal is
 * tried on its own, and while one has failed the command and what runs it
 * stay, so it can be run again. They go last.
 */
export async function uninstall(args: string[], deps: UninstallDeps): Promise<number> {
  const yes = args.includes("--yes");
  const home = deps.home ?? homedir();
  const { log, root } = deps;
  const windows = deps.platform === "win32";
  // Only a plain yes or no counts; Enter, no terminal or anything else is `fallback`.
  const ask = (question: string, fallback: boolean) => {
    const answer = yes ? "" : (deps.ask(question) ?? "").trim();
    return /^y(es)?$/i.test(answer) || (!/^no?$/i.test(answer) && fallback);
  };

  const open = () => {
    if (!workspaceOpen(deps.mockingbirdHome)) return false;
    log(
      "mockingbird's workspace is open, so nothing was removed. Quit the mockingbird app, or press " +
        "Ctrl+C where `mockingbird workspace` is running, then run this again.",
    );
    return true;
  };
  if (open()) return 1;

  const usual = usualHome(deps.mockingbirdHome, home);
  const mb = usual ?? deps.mockingbirdHome;

  // Read the user's words first: if they can't be read, nothing is touched.
  let words: string[];
  let notes: string[];
  // Reading also moves a dictionary.txt not yet imported into data.db.
  try {
    // A home that stays keeps its words, and reading could rewrite a dictionary.txt there.
    words = usual ? readDictionary(mb).map(formatEntry) : [];
    // Still there means its import failed, and its words aren't in `words`.
    if (usual && existsSync(join(mb, "dictionary.txt")))
      throw new Error("dictionary.txt couldn't be imported");
    notes = usual ? readNotes(mb).map(noteLine) : [];
  } catch (error) {
    log(
      `Couldn't read your dictionary and colour notes in ${mb}, so nothing was removed: ${error}`,
    );
    return 1;
  }

  const installerClone = process.env.MOCKINGBIRD_DIR ?? join(home, "mockingbird");
  const shim = join(home, ".local", "bin", "mockingbird");
  let ownShim: boolean;
  let profiles: string[];
  let sorted: ReturnType<typeof sortHome>;
  try {
    ownShim = existsSync(shim) && readFileSync(shim, "utf8").includes(SHIM_MARK);
    profiles = [
      join(deps.zdotdir ?? home, ".zshrc"),
      ...[".bash_profile", ".bash_login", ".profile"].map((name) => join(home, name)),
    ].filter(hasLines);
    sorted = usual ? sortHome(mb, deps.fetched) : { ours: [], theirs: [], other: [] };
  } catch (error) {
    log(
      `Something couldn't be read, so nothing was removed: ${why(error)}. Give yourself ` +
        "permission to read it, or move it away, then run this again.",
    );
    return 1;
  }
  const real = (p: string) => {
    try {
      return realpathSync(p);
    } catch {
      return p; // Not there, or not the user's to look at.
    }
  };
  const ownClone =
    !isHomebrew(root) && real(root) === real(installerClone) && clonePristine(root, deps.git);
  // Windows can't delete a running program: Bun in <home>\bin, and the command in the clone (#878).
  const removeCode = ownClone && !windows;
  const bin = join(mb, "bin");
  // Read now: the list can go with the user's own work. One inside the home is named with that.
  const projects = (usual ? workspace(join(mb, "workspace.db")).projects : []).filter(
    (dir) => !dir.startsWith(realpathSync.native(mb) + sep),
  );

  const { ours: found, theirs } = sorted;
  // The clone can be in there too, and it's listed as the code.
  const other = sorted.other.filter((k) => !ownClone || real(k.paths[0]) !== real(root));
  const inBin = found.filter((p) => dirname(p) === bin);
  // The Bun that may be running this goes with the code, not before it.
  const runs = windows ? inBin : inBin.filter((p) => basename(p).startsWith("bun-"));
  const ours = found.filter((p) => !runs.includes(p));

  const line = ({ what, paths, unread }: Kept) =>
    `${what}: ${paths[0]}${isLink(paths[0]) ? ` -> ${readlinkSync(paths[0])}` : ""}` +
    (unread ? "" : ` (${sizeOf(...paths)})`);
  if (theirs.length) log("Your own work, kept where it is unless you say otherwise:");
  for (const kept of theirs) log(`  ${line(kept)}`);
  if (other.length) log("Not touched:");
  for (const kept of other) log(`  ${line(kept)}`);
  log("This removes:");
  const going = windows ? ours : found;
  if (going.length) {
    log(`  what mockingbird downloaded or can make again, in ${mb} (${sizeOf(...going)})`);
  }
  if (removeCode) log(`  the code: ${root} (${sizeOf(root)})`);
  if (ownShim) log(`  the mockingbird command: ${shim}`);
  for (const p of profiles) log(`  the PATH line the installer added: ${p}`);
  if (windows) log(`  ${bin} in your PATH, if it's there`);
  if (!yes && !ask("Remove all of this? [y/N]", false)) {
    log("Nothing was removed.");
    return 0;
  }
  const deleted =
    theirs.length && !ask("Keep your own work, listed above? No deletes it for good. [Y/n]", true)
      ? theirs
      : [];

  // Before anything is deleted, so a full disk or a folder that can't be written to loses nothing.
  if (
    words.length > 0 &&
    ask(`Keep a copy of your ${words.length} dictionary words? [Y/n]`, true)
  ) {
    try {
      const copy = saveCopy(join(home, "mockingbird-dictionary.txt"), `${words.join("\n")}\n`);
      log(
        `Your words are in ${copy}. To use them after a reinstall, move it to ` +
          "~/.mockingbird/dictionary.txt.",
      );
    } catch (error) {
      log(`Your dictionary couldn't be copied out, so nothing was removed: ${why(error)}`);
      return 1;
    }
  }

  if (notes.length > 0 && ask(`Keep a copy of your ${notes.length} colour notes? [Y/n]`, true)) {
    try {
      const copy = saveCopy(join(home, "mockingbird-color-notes.txt"), `${notes.join("\n")}\n`);
      log(
        `Your colour notes are in ${copy}. After a reinstall, ` +
          '`mockingbird color-notes add "<words>"` keeps a fact again.',
      );
    } catch (error) {
      log(`Your colour notes couldn't be copied out, so nothing was removed: ${why(error)}`);
      return 1;
    }
  }

  const failed: string[] = [];
  const attempt = (what: string, remove: () => void): void => {
    try {
      remove();
    } catch (error) {
      failed.push(`${what}: ${why(error)}`);
    }
  };
  const remove = (path: string) =>
    attempt(path, () => rmSync(path, { recursive: true, force: true }));

  // It can have been opened while a question waited, and what follows would go from under it.
  if (open()) return 1;

  // Fn's backup is in the folder about to go, so this runs first.
  try {
    for (const did of deps.retire()) log(did);
  } catch (error) {
    log(
      `Dictation's background agent couldn't be removed, so nothing else was: ` +
        `${why(error)}. Fix that, then run this again.`,
    );
    return 1;
  }
  const fnBackup = join(mb, "fn-key.json");
  if (existsSync(fnBackup)) {
    log(
      `Fn couldn't be given back, so nothing else was removed. Set Fn in System Settings → ` +
        `Keyboard, delete ${fnBackup}, and run this again.`,
    );
    return 1;
  }

  for (const path of [...deleted.flatMap((k) => k.paths), ...ours]) remove(path);
  if (!failed.length) {
    for (const p of profiles) {
      attempt(p, () => takeLines(p));
    }
  }
  // The installer wrote it as MOCKINGBIRD_HOME was spelled, which can be through a junction.
  const spelled = [mb, deps.mockingbirdHome, real(mb)].map((dir) => join(dir, "bin"));
  let unpathed = false;
  if (!failed.length && windows) {
    attempt(`${bin} in your PATH`, () => {
      unpathed = deps.unpath([...new Set(spelled)]);
    });
  }
  // While anything of it is left, keep the command and the code that runs it,
  // so this can be run again.
  const finish = !failed.length;
  if (finish && !windows) {
    // Stopped here, the command couldn't run again to finish, so Ctrl-C waits. Every module is loaded.
    const wait = () => {};
    const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
    for (const s of signals) process.on(s, wait);
    for (const path of [...(removeCode ? [root] : []), ...runs]) remove(path);
    if (ownShim) remove(shim);
    for (const s of signals) process.off(s, wait);
  }
  if (usual) for (const folder of homeFolders(mb)) removeEmpty(folder);

  const left = [...theirs.filter((k) => !deleted.includes(k)), ...other].map((k) =>
    k.model || k.unread ? `${line(k)}\n    Delete it by hand if you don't want it.` : line(k),
  );
  if (left.length) left.push("Installing mockingbird again finds all of that where it was.");
  if (projects.length) {
    left.push(
      [
        "Your projects, each with its footage and finished videos. Delete by hand any you don't want:",
      ]
        .concat(projects)
        .join("\n    "),
    );
  }
  if (!usual && existsSync(mb)) {
    const at = realpathSync(mb);
    const size = tooBig(at, home) ? "" : ` (${sizeOf(at)})`;
    left.push(
      `${mb}${isLink(mb) ? `, a link to ${at},` : ""}${size} was left as it is; ` +
        "the models and caches in it can be deleted by hand.",
    );
  } else if (usual && isLink(deps.mockingbirdHome)) {
    left.push(`${deps.mockingbirdHome}, your link to ${mb}.`);
  }
  if (isHomebrew(root)) {
    left.push("The code and the command came from Homebrew: `brew uninstall mockingbird`.");
  } else if (!finish) {
    left.push(`The code at ${root} and the command were kept, so you can run this again.`);
  } else if (!ownClone) {
    left.push(
      `The code at ${root} was left alone: it isn't the installer's clone, or it may ` +
        "hold work of yours (changes, ignored files, a stash, a worktree or unpushed commits).",
    );
  }
  if (finish && windows) {
    const rest = [...byHand(mb, !!usual), ...(ownClone ? [root] : [])];
    if (rest.length) {
      left.push(
        "Windows can't delete a program while it runs, so delete by hand once this has finished: " +
          new Intl.ListFormat("en").format(rest),
      );
    }
    if (!unpathed)
      left.push(
        `${bin} wasn't in your PATH. If another spelling of it is, take that out in Settings → ` +
          "System → About → Advanced system settings.",
      );
  }
  left.push(AGENTS, ...toolsLeft(deps.platform));

  log(`\nmockingbird is ${failed.length ? "partly " : ""}uninstalled. Left on this computer:`);
  for (const what of left) log(`  - ${what}`);
  if (failed.length) {
    log("These couldn't be removed:");
    for (const what of failed) log(`  - ${what}`);
    log(
      finish
        ? "Delete them by hand."
        : "If a program is using one, an agent or a render say, close it. If you don't have " +
            "permission to delete one, change that first. Then run this again.",
    );
  }
  return failed.length ? 1 : 0;
}

/** `uninstall` with the real git and du behind it. */
export function uninstallCommand(args: string[]): Promise<number> {
  if (args.some((a) => a !== "--yes")) {
    throw new UsageError("`mockingbird uninstall` takes only --yes");
  }
  // Undefined for a program that isn't here too: spawnSync throws then, and Linux and Windows have no zsh (#877).
  // Without the shell's GIT_DIR and the like, which would have git look at another clone.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")),
  );
  const out = (argv: string[]) => {
    try {
      const r = Bun.spawnSync(argv, { env, stderr: "ignore" });
      return r.exitCode === 0 ? r.stdout.toString().trim() : undefined;
    } catch {
      return undefined;
    }
  };
  // Looked for once, when it's first asked: an old one still says whether the clone holds work.
  let git: string | undefined;
  return uninstall(args, {
    mockingbirdHome: mockingbirdHome(),
    root:
      process.env.MOCKINGBIRD_ROOT ??
      realpathSync(join(dirname(Bun.fileURLToPath(import.meta.url)), "..", "..", "..")),
    platform: process.platform,
    ask: (question) => prompt(question),
    log: (message) => console.error(message),
    retire: () => retireDictation(),
    git: (args) => {
      git ??= gitAny() ?? "";
      return git ? out([git, ...args]) : undefined;
    },
    unpath: removeFromPath,
    // biome-ignore lint/suspicious/noTemplateCurlyInString: zsh expands it, not JS.
    zdotdir: out(["zsh", "-c", 'printf %s "${ZDOTDIR:-$HOME}"']),
  });
}
