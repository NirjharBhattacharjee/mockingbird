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
import { join } from "node:path";

/** What of a mockingbird checkout its engine needs. */
const ENGINE = ["apps", "packages", "plugin", "node_modules", "package.json", "tsconfig.json"];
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

/** A name in `root` that the box refuses to read. */
const markOf = (root: string) => join(realpathSync(root), ".box");

/**
 * What goes in front of a command to run it in the box. `root` is the one
 * folder it may write to. `reads` are the places it needs that it otherwise
 * can't read, such as those in the home folder.
 */
export function box(root: string, reads: string[] = []): string[] {
  if (process.platform !== "darwin") throw new Error("eval:shots runs on a Mac only.");
  const real = realpathSync(root);
  mkdirSync(join(real, "tmp"), { recursive: true });
  const found = reads
    .filter((path) => existsSync(path))
    .flatMap((path) => [path, realpathSync(path)]);
  const lets = [...new Set(found)].map((path) => `(subpath ${JSON.stringify(path)})`);
  const rules = readFileSync(join(import.meta.dir, "box.sb"), "utf8");
  const file = join(real, "box.sb");
  const allow = lets.length ? `(allow file-read-data\n  ${lets.join("\n  ")})` : "";
  writeFileSync(
    file,
    rules.replace(";READ", () => allow),
  );
  const cache = Bun.spawnSync(["getconf", "DARWIN_USER_CACHE_DIR"]).stdout.toString().trim();
  return [
    ...["/usr/bin/sandbox-exec", "-D", `ROOT=${real}`, "-D", `CACHE=${realpathSync(cache)}`],
    ...["-D", `MARK=${markOf(root)}`, "-f", file],
  ];
}

/** The parts of the environment that a boxed program starts with: its home and temp folder are in `root`. */
export function boxEnv(root: string): Record<string, string> {
  const real = realpathSync(root);
  const [home, tmp] = [join(real, "user"), join(real, "tmp")];
  for (const dir of [home, tmp]) mkdirSync(dir, { recursive: true });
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

type Refuses = (pid: number, operation: string, path: string) => boolean;
let refuses: Refuses | undefined;

/** Asks macOS whether a program's sandbox refuses `operation` on `path`. */
function refusing(): Refuses {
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
  const PATH = 1;
  refuses = (pid, operation, path) =>
    call(pid, text(operation), PATH, ...Array(pads).fill(0), text(path)) === 1;
  return refuses;
}

/** The programs running in `root`'s box now, however they were started: a sandbox can't be left. */
export function boxed(root: string): number[] {
  const [no, mark] = [refusing(), markOf(root)];
  const own = `${mark}-own`;
  // macOS answers for files that exist only.
  for (const file of [mark, own]) writeFileSync(file, "");
  const all = Bun.spawnSync(["/bin/ps", "-xo", "pid="]).stdout.toString().split("\n").map(Number);
  // Another program's sandbox may refuse both; no sandbox refuses neither.
  return all.filter(
    (pid) => pid > 0 && no(pid, "file-read-data", mark) && !no(pid, "file-write-data", own),
  );
}

/** Ends everything in `root`'s box, by PID, and doesn't come back before it's gone. */
export function endBox(root: string): void {
  for (let tries = 0; tries < 100; tries++) {
    const left = boxed(root);
    if (!left.length) return;
    for (const pid of left) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // It ended by itself.
      }
    }
    Bun.sleepSync(50);
  }
  throw new Error(`These programs of the run wouldn't end: ${boxed(root).join(", ")}`);
}

/** The folders in use now, so Ctrl+C can clear them. */
const open = new Set<string>();

/** A new folder for one shot or one judging. */
export function openRoot(): string {
  const root = realpathSync(mkdtempSync(`/private/tmp/mb-shots-${process.pid}-`));
  open.add(root);
  return root;
}

/** Ends what still runs in `root`'s box and removes the folder. */
export function closeRoot(root: string): void {
  endBox(root);
  rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  open.delete(root);
}

/** On Ctrl+C, a closed terminal or a `kill`, nothing is left behind: no program and no folder. */
export function clearOnStop(): void {
  for (const [signal, code] of [
    ["SIGINT", 130],
    ["SIGTERM", 143],
    ["SIGHUP", 129],
  ] as const) {
    process.on(signal, () => {
      for (const root of open) closeRoot(root);
      console.error("\nStopped. What's done is kept: the same command goes on from here.");
      process.exit(code);
    });
  }
}
