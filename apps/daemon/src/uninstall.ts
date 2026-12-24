import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { FONT_FILES } from "./install/fonts.ts";
import { retireDictation } from "./retire.ts";
import { mockingbirdHome } from "./runtime.ts";
import { UsageError } from "./transcribe.ts";
import { formatEntry, readDictionary } from "./transcript/dictionary.ts";

/** The lines scripts/install.sh adds to a shell profile, exactly. */
const PROFILE_LINES =
  '\n# Added by the mockingbird installer\nexport PATH="$HOME/.local/bin:$PATH"\n';

/** The first line the installer writes into ~/.local/bin/mockingbird. */
const SHIM_MARK = "# Written by scripts/install.sh";

/**
 * What mockingbird makes in its home, by name. A home of the user's choosing can be a drive or a
 * folder with their own files in it (#875), so only these are removed there. With a test, the
 * folder is kept and only what matches inside it goes.
 */
const MADE: [name: string, inside?: (file: string) => boolean][] = [
  ["data.db"],
  ["data.db-wal"],
  ["data.db-shm"],
  ["dictionary.txt"],
  ["dictionary.txt.imported"],
  ["fn-key.json"],
  ["luts-pending"],
  [
    "bin",
    (f) => /^(bun-|chrome-headless-shell-|whisper-cpp-|mockingbird(\.(cmd|exe|app))?$)/.test(f),
  ],
  [
    "cache",
    (f) =>
      /^(captions|frames|grades|grids|masks|music|overlays|proxies|segments|segments-draft|stills|words)$/.test(
        f,
      ),
  ],
  // `fonts/user` holds the fonts the user put there.
  ["fonts", (f) => f === "licences" || FONT_FILES.some((font) => f.startsWith(font.file))],
  ["logs", (f) => /^(install-.*\.log|install-progress|agent\.log)$/.test(f)],
  ["models", (f) => /^(ggml-|silero_vad\.onnx|modnet\.onnx)/.test(f)],
  ["recordings", (f) => /\.m4a(\.part)?$/.test(f)],
];

/**
 * What a home of the user's own keeps: these can hold the user's work, an upload being perhaps the
 * only copy of its footage (#855), and on a drive the names may be the user's own folders.
 */
const KEPT = ["luts", "uploads", "threads", "workspace.db", join("fonts", "user"), "calibration"];

/** Removes what's in `MADE` from the home, and then a folder or the home only if that emptied it. */
function removeMade(mb: string) {
  const ifEmpty = (dir: string) => {
    if (existsSync(dir) && !lstatSync(dir).isSymbolicLink() && readdirSync(dir).length === 0)
      rmdirSync(dir);
  };
  const remove = (path: string) => rmSync(path, { recursive: true, force: true });
  for (const [name, inside] of MADE) {
    const path = join(mb, name);
    if (!inside) remove(path);
    else if (existsSync(path) && statSync(path).isDirectory()) {
      for (const file of readdirSync(path)) if (inside(file)) remove(join(path, file));
      ifEmpty(path);
    }
  }
  ifEmpty(mb);
}

export type UninstallDeps = {
  home?: string;
  /** ~/.mockingbird, or MOCKINGBIRD_HOME. */
  mockingbirdHome: string;
  /** The folder the engine runs from: a clone, or Homebrew's. */
  root: string;
  /** Asks a yes/no question; `fallback` is the answer for just Enter, or no terminal. */
  ask: (question: string, fallback: boolean) => boolean;
  log: (message: string) => void;
  /** Removes what dictation left (retire.ts): its agent, runner app and Fn setting. */
  retire: () => string[];
  /** Runs git; its output, or undefined when it fails. */
  git: (args: string[]) => string | undefined;
  /** Human-readable size of a path, or "" if unknown. */
  sizeOf: (path: string) => string;
  /** Where zsh keeps .zshrc: ZDOTDIR as zsh sees it, or the home folder. */
  zdotdir?: string;
};

const isHomebrew = (root: string) => /\/(Cellar|opt)\/mockingbird(\/|$)/.test(root);

/**
 * Whether deleting a clone can lose nothing of the user's: no changes, no
 * files git ignores other than what `bun install` and the Go build make, no
 * stash, and no commit that isn't on a remote branch or a tag. Anything
 * uncertain counts as not pristine, and the clone is left alone.
 */
export function clonePristine(dir: string, git: UninstallDeps["git"]): boolean {
  const status = git(["-C", dir, "status", "--porcelain", "--ignored"]);
  if (status === undefined) return false;
  const theirs = status
    .split("\n")
    .filter((l) => l && !/^!! (.*\/)?node_modules\/$/.test(l) && l !== "!! apps/cli/mockingbird");
  return (
    theirs.length === 0 &&
    !!git(["-C", dir, "for-each-ref", "--contains", "HEAD", "refs/remotes", "refs/tags"]) &&
    git(["-C", dir, "log", "--branches", "--not", "--remotes", "--tags", "--oneline"]) === "" &&
    git(["-C", dir, "stash", "list"]) === ""
  );
}

/** `path`, or the first of `stem-2.txt`, `stem-3.txt`… that doesn't exist yet. */
function freshName(path: string): string {
  let n = 1;
  let candidate = path;
  while (existsSync(candidate)) candidate = path.replace(/\.txt$/, `-${++n}.txt`);
  return candidate;
}

/**
 * `mockingbird uninstall` (#55): everything an install put on this Mac, after
 * one question. The user's dictionary gets its own question, and the Homebrew
 * tools are never removed. Anything that can lose the user's data stops it before anything is
 * deleted; after that, each removal is tried on its own and failures are
 * reported at the end. The code goes last: it's what's running this.
 */
export async function uninstall(args: string[], deps: UninstallDeps): Promise<number> {
  const yes = args.includes("--yes");
  const home = deps.home ?? homedir();
  const { log, root, mockingbirdHome: mb } = deps;
  const ask = (q: string, fallback: boolean) => (yes ? fallback : deps.ask(q, fallback));

  // Read the user's words first: if they can't be read, nothing is touched.
  let words: string[];
  // Reading also moves a dictionary.txt not yet imported into data.db.
  try {
    words = readDictionary(mb).map(formatEntry);
    // Still there means its import failed, and its words aren't in `words`.
    if (existsSync(join(mb, "dictionary.txt")))
      throw new Error("dictionary.txt couldn't be imported");
  } catch (error) {
    log(`Couldn't read your dictionary in ${mb}, so nothing was removed: ${error}`);
    return 1;
  }

  const installerClone = process.env.MOCKINGBIRD_DIR ?? join(home, "mockingbird");
  const shim = join(home, ".local", "bin", "mockingbird");
  const ownShim = existsSync(shim) && readFileSync(shim, "utf8").includes(SHIM_MARK);
  const profiles = [
    join(deps.zdotdir ?? home, ".zshrc"),
    join(home, ".bash_profile"),
    join(home, ".bash_login"),
    join(home, ".profile"),
  ].filter((p) => existsSync(p) && readFileSync(p, "utf8").includes(PROFILE_LINES));
  const real = (p: string) => (existsSync(p) ? realpathSync(p) : p);
  const removeCode =
    !isHomebrew(root) && real(root) === real(installerClone) && clonePristine(root, deps.git);

  const usual = resolve(mb) === resolve(home, ".mockingbird");
  const items: [string, string][] = [
    [usual ? "models and your dictionary" : "mockingbird's own files, and no others, in", mb],
  ];
  // Recordings (#89), from the dictation-era recorder, are kept unless the
  // user says otherwise, asked below.
  const recordings = join(mb, "recordings");
  const recorded = existsSync(recordings)
    ? readdirSync(recordings).filter((n) => /\.m4a(\.part)?$/.test(n)).length
    : 0;
  if (recorded) items.push([`${recorded} recordings, which you'll be asked about`, recordings]);
  if (removeCode) items.push(["the code", root]);
  if (ownShim) items.push(["the mockingbird command", shim]);
  for (const p of profiles) items.push(["the PATH line the installer added", p]);
  log("This removes:");
  for (const [what, path] of items) {
    // A home of the user's own can hold far more than will go.
    const size = path === mb && !usual ? "" : deps.sizeOf(path);
    log(`  ${what}: ${path}${size ? ` (${size})` : ""}`);
  }
  if (!yes && !deps.ask("Remove all of this? [y/N]", false)) {
    log("Nothing was removed.");
    return 0;
  }

  const failed: string[] = [];
  const attempt = (what: string, remove: () => void): boolean => {
    try {
      remove();
      return true;
    } catch (error) {
      failed.push(`${what}: ${error instanceof Error ? error.message : error}`);
      return false;
    }
  };

  // Fn's backup is in the folder about to go, so this runs first.
  try {
    for (const line of deps.retire()) log(line);
  } catch (error) {
    log(
      `Dictation's background agent couldn't be removed, so nothing else was: ` +
        `${error instanceof Error ? error.message : error}. Fix that, then run this again.`,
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
  let dataSafe = true;
  if (
    words.length > 0 &&
    ask(`Keep a copy of your ${words.length} dictionary words? [Y/n]`, true)
  ) {
    const copy = freshName(join(home, "mockingbird-dictionary.txt"));
    dataSafe = attempt(copy, () => writeFileSync(copy, `${words.join("\n")}\n`));
    if (dataSafe) {
      log(
        `Your words are in ${copy}. To use them after a reinstall, move it to ` +
          "~/.mockingbird/dictionary.txt.",
      );
    }
  }
  if (recorded && ask(`Keep your ${recorded} recordings? [Y/n]`, true)) {
    let kept = join(home, "mockingbird-recordings");
    for (let n = 2; existsSync(kept); n++) kept = `${join(home, "mockingbird-recordings")}-${n}`;
    dataSafe &&= attempt(kept, () => renameSync(recordings, kept));
    if (dataSafe) log(`Your recordings are in ${kept}.`);
  }
  // A copy that couldn't be written means the originals stay.
  const mbGone =
    dataSafe &&
    attempt(mb, () => (usual ? rmSync(mb, { recursive: true, force: true }) : removeMade(mb)));
  if (!dataSafe) {
    failed.push(`${mb} was kept, since your words or recordings couldn't be copied out of it`);
  }
  // While anything of it is left, keep the command and the code that runs it,
  // so this can be run again.
  if (mbGone) {
    for (const p of profiles) {
      attempt(p, () => writeFileSync(p, readFileSync(p, "utf8").replace(PROFILE_LINES, "\n")));
    }
    if (ownShim) attempt(shim, () => rmSync(shim, { force: true }));
  }

  const kept: string[] = [
    "Bun, whisper-cpp and ffmpeg are still installed, since other things use them: " +
      "`brew uninstall bun whisper-cpp ffmpeg`.",
    "If you used dictation (v0.3.2 and earlier), System Settings → Privacy & Security may " +
      "still list mockingbird under Microphone, Accessibility and Input Monitoring. Select it " +
      "in each and click −.",
  ];
  if (mbGone && existsSync(mb)) {
    const work = KEPT.filter((name) => existsSync(join(mb, name)));
    if (work.length) kept.push(`In ${mb}, since they can hold your work: ${work.join(", ")}.`);
    kept.push(`Anything else in ${mb} that isn't mockingbird's.`);
  }
  if (isHomebrew(root)) {
    kept.push("The code and the command came from Homebrew: `brew uninstall mockingbird`.");
  } else if (!removeCode || !mbGone) {
    kept.push(
      mbGone
        ? `The code at ${root} was left alone: it isn't the installer's clone, or it may ` +
            "hold work of yours (changes, ignored files, a stash or unpushed commits)."
        : `The code at ${root} and the command were kept, so you can run this again.`,
    );
  }

  // The last removal, since this is running from it, but before the report so
  // a failure shows in it. Every module is loaded by now.
  if (mbGone && removeCode) attempt(root, () => rmSync(root, { recursive: true, force: true }));

  log(`\nmockingbird is ${failed.length ? "partly " : ""}uninstalled. Left on this Mac:`);
  for (const line of kept) log(`  - ${line}`);
  if (failed.length) {
    log("These couldn't be removed:");
    for (const line of failed) log(`  - ${line}`);
  }
  return failed.length ? 1 : 0;
}

/** `uninstall` with the real git and du behind it. */
export function uninstallCommand(args: string[]): Promise<number> {
  if (args.some((a) => a !== "--yes")) {
    throw new UsageError("`mockingbird uninstall` takes only --yes");
  }
  const out = (argv: string[]) => {
    const r = Bun.spawnSync(argv, { stderr: "ignore" });
    return r.exitCode === 0 ? r.stdout.toString().trim() : undefined;
  };
  return uninstall(args, {
    mockingbirdHome: mockingbirdHome(),
    root:
      process.env.MOCKINGBIRD_ROOT ??
      realpathSync(join(dirname(Bun.fileURLToPath(import.meta.url)), "..", "..", "..")),
    ask: (question, fallback) => {
      const answer = prompt(question)?.trim();
      return answer ? /^y/i.test(answer) : fallback;
    },
    log: (message) => console.error(message),
    retire: () => retireDictation(),
    git: (args) => out(["git", ...args]),
    sizeOf: (path) => out(["du", "-sh", path])?.split("\t")[0] ?? "",
    // biome-ignore lint/suspicious/noTemplateCurlyInString: zsh expands it, not JS.
    zdotdir: out(["zsh", "-c", 'printf %s "${ZDOTDIR:-$HOME}"']),
  });
}
