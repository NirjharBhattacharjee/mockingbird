/** The box a run's programs work in (macOS only): the agent keeps to the run's folder. `box.sb` has the rules. */
import { dlopen, FFIType } from "bun:ffi";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

/** What of a mockingbird checkout its engine needs. */
export const ENGINE = [
  "apps",
  "packages",
  "plugin",
  "node_modules",
  "package.json",
  "tsconfig.json",
];
/** Where the engine starts a page's Chrome in a sandbox without network, and that line. */
export const NESTED = "packages/motion/src/sandbox.ts";
export const NEST = 'if (platform === "darwin") return [SANDBOX, "-p", NO_NETWORK];';

/**
 * A copy of the checkout `engine` in `root`, for the box to run. macOS can't
 * start a sandbox inside another, so in the copy the engine doesn't start its
 * own around a page's Chrome, which still refuses the network by itself.
 */
export function engineIn(root: string, engine: string): string {
  const to = join(root, "engine");
  mkdirSync(to);
  // Clones: they take no space, and what the run writes in one stays in it.
  const from = ENGINE.map((name) => join(engine, name));
  const { exitCode, stderr } = Bun.spawnSync(["/bin/cp", "-Rc", ...from, to]);
  if (exitCode) throw new Error(`The engine couldn't be copied. ${stderr.toString().slice(-300)}`);
  const file = join(to, NESTED);
  const code = readFileSync(file, "utf8");
  if (!code.includes(NEST)) throw new Error(`${NESTED} has changed: look at engineIn in box.ts.`);
  writeFileSync(file, code.replace(NEST, ""));
  return to;
}

/**
 * The runner's own files for a run: beside `root`, where the box can't write. The box may read
 * `ours` and not `mark`, which is true of no other program on the Mac.
 */
const kept = (root: string) => {
  const at = (name: string) => join(dirname(root), name);
  return { rules: at("box.sb"), mark: at("mark"), ours: at("ours"), start: at("start") };
};
/** Where the runner may put a program that starts something in `root`'s box. */
export const startOf = (root: string) => kept(root).start;

/**
 * Starts a command in a session of its own, so no terminal is its own: the box's programs can't
 * type in the one the run was started from. macOS has no `setsid` command.
 */
const ALONE = `use POSIX (); POSIX::setsid(); die "It still has a terminal.\\n" if open(my $t, "<", "/dev/tty"); exec { $ARGV[0] } @ARGV or die "$ARGV[0]: $!\\n";`;

/**
 * What goes in front of a command to run it in the box. `root`, from `openRoot`, is the one
 * folder it may write to. `reads` are the places it needs that it otherwise
 * can't read, such as those in the home folder. `rules` are `box.sb`'s.
 */
export function box(
  root: string,
  reads: string[] = [],
  rules = readFileSync(join(import.meta.dir, "box.sb"), "utf8"),
): string[] {
  if (process.platform !== "darwin") throw new Error("eval:shots runs on a Mac only.");
  const found = reads
    .filter((path) => existsSync(path))
    .flatMap((path) => [path, realpathSync(path)]);
  const lets = [...new Set(found)].map((path) => `(subpath ${JSON.stringify(path)})`);
  const files = kept(root);
  const allow = lets.length ? `(allow file-read-data\n  ${lets.join("\n  ")})` : "";
  writeFileSync(
    files.rules,
    rules.replace(";READ", () => allow),
  );
  const cache = realpathSync(
    Bun.spawnSync(["getconf", "DARWIN_USER_CACHE_DIR"]).stdout.toString().trim(),
  );
  const names = {
    ...{ ROOT: root, MARK: files.mark, OURS: files.ours },
    ...{ METAL: join(cache, "com.apple.metal"), METALFE: join(cache, "com.apple.metalfe") },
    CLANG: join(cache, "clang"),
  };
  return [
    ...["/usr/bin/perl", "-e", ALONE, "/usr/bin/sandbox-exec"],
    ...Object.entries(names).flatMap(([name, path]) => ["-D", `${name}=${path}`]),
    ...["-f", files.rules],
  ];
}

/** The parts of the environment that a boxed program starts with: its home and temp folder are in `root`. */
export function boxEnv(root: string): Record<string, string> {
  const [home, tmp] = [join(root, "user"), join(root, "tmp")];
  const { PATH = "", USER = "", LANG = "en_US.UTF-8" } = process.env;
  // zsh writes its here-documents to TMPPREFIX, whatever TMPDIR says.
  return {
    PATH,
    USER,
    LANG,
    SHELL: "/bin/zsh",
    HOME: home,
    TMPDIR: tmp,
    TMPPREFIX: join(tmp, "zsh"),
  };
}

type Refuses = (pid: number, operation: string, name?: string, kind?: number) => boolean;
let refuses: Refuses | undefined;

/** What a name given to `refusing` is: a path, or a service's. */
const PATH = 1;
export const SERVICE = 2;

/**
 * Asks macOS whether a program's sandbox refuses `operation`, on `name` when there's one. It only
 * asks: nothing is done, or noted in the log.
 */
export function refusing(): Refuses {
  if (refuses) return refuses;
  // `int sandbox_check(pid_t, const char *operation, int filter, ...)`: on Apple silicon what
  // comes after the dots goes on the stack, so five unused arguments fill the registers first.
  const pads = process.arch === "arm64" ? 5 : 0;
  const { i32, i64 } = FFIType;
  const { symbols } = dlopen("/usr/lib/libSystem.B.dylib", {
    sandbox_check: {
      args: [i32, FFIType.ptr, i32, ...Array(pads).fill(i64), FFIType.ptr],
      returns: i32,
    },
  });
  const text = (s: string) => Buffer.from(`${s}\0`);
  const call = symbols.sandbox_check as unknown as (...args: unknown[]) => number;
  const QUIET = 0x40000000;
  refuses = (pid, operation, name, kind = name ? PATH : 0) =>
    call(
      ...[pid, text(operation), kind | QUIET, ...Array(pads).fill(0)],
      name ? text(name) : null,
    ) === 1;
  return refuses;
}

/** The programs running in `root`'s box now, however they were started: a sandbox can't be left. */
export function boxed(root: string): number[] {
  const [no, { mark, ours }] = [refusing(), kept(root)];
  const all = Bun.spawnSync(["/bin/ps", "-xo", "pid="]).stdout.toString().split("\n").map(Number);
  // Another program's sandbox refuses both, and a program without one neither.
  const reads = (pid: number, file: string) => !no(pid, "file-read-data", file);
  return all.filter((pid) => pid > 0 && !reads(pid, mark) && reads(pid, ours));
}

/** Ends everything in `root`'s box, by PID, and doesn't come back before it's gone. */
export function endBox(root: string): void {
  // Quickly again and again: one can start another while the first is being ended.
  for (const from = performance.now(); performance.now() - from < 10_000; ) {
    const left = boxed(root);
    if (!left.length) return;
    for (const pid of left) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // It ended by itself.
      }
    }
    Bun.sleepSync(5);
  }
  throw new Error(
    `These programs of the run wouldn't end: ${boxed(root).join(", ")}. Its folder is still there: ${dirname(root)}`,
  );
}

/** The folders in use now, so Ctrl+C can clear them. */
const open = new Set<string>();

/** A new folder for one shot or one judging, inside one with the runner's own files. */
export function openRoot(): string {
  const root = join(mkdtempSync(`/private/tmp/mb-shots-${process.pid}-`), "run");
  open.add(root);
  // All made before anything runs in the box: after that the runner writes nothing in `root`.
  for (const dir of ["user", "tmp"]) mkdirSync(join(root, dir), { recursive: true });
  // They stay, since macOS answers for files that exist only.
  for (const file of [kept(root).mark, kept(root).ours]) writeFileSync(file, "");
  return root;
}

/** Ends what still runs in `root`'s box and removes the folder. */
export function closeRoot(root: string): void {
  endBox(root);
  // A file can be locked, or a folder closed to its owner. None of these goes through a link.
  if (existsSync(root)) {
    for (const how of [
      ["chflags", "-RP", "0"],
      ["chmod", "-RPN"],
      ["chmod", "-RP", "u+rwX"],
    ]) {
      Bun.spawnSync([...how, root], { stderr: "ignore" });
    }
  }
  rmSync(dirname(root), { recursive: true, force: true, maxRetries: 5 });
  open.delete(root);
}

/**
 * On Ctrl+C, a closed terminal or a `kill`, nothing is left behind: no program and no folder.
 * Gives a way to stop listening.
 */
export function clearOnStop(): () => void {
  const undo: (() => void)[] = [];
  for (const [signal, code] of [
    ["SIGINT", 130],
    ["SIGTERM", 143],
    ["SIGHUP", 129],
  ] as const) {
    const stop = () => {
      for (const root of open) closeRoot(root);
      console.error("\nStopped. What's done is kept: the same command goes on from here.");
      process.exit(code);
    };
    process.on(signal, stop);
    undo.push(() => process.off(signal, stop));
  }
  return () => {
    for (const off of undo) off();
  };
}
