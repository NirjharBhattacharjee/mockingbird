/**
 * What does the workspace make of a 3D shot, beside the same agent on the
 * command line? (#1025, evals/README.md)
 *
 * `bun run eval:shots --row before|after|after-bar --clips <folder> --tools <folder> --out <folder>
 *  [--engine <checkout>] [--shots s04,s05] [--model claude-opus-5-6] [--effort high] [--changed]`
 *
 * It uses your own Claude sign-in and plan, for hours. It says how much and
 * asks first, and goes on from where it was after a stop. macOS only.
 */
import { dlopen, FFIType } from "bun:ffi";
import { existsSync, mkdirSync, readdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import { workspaceCommand } from "../conversation.ts";
import { box, boxEnv, clearOnStop, closeRoot, ENGINE, engineIn, openRoot } from "./box.ts";
import { checkFirst } from "./check.ts";
import { pinned } from "./draw.ts";
import { claudeJudge } from "./judge.ts";
import { frames } from "./pictures.ts";
import { agreed, price, run, todo } from "./run.ts";
import { ROWS, type Row, SHOTS } from "./shots.ts";
import { hide, plain, type Settings, store } from "./store.ts";
import { saveReport } from "./table.ts";

const MINUTES = 60;

const said = (command: string[], cwd: string) =>
  Bun.spawnSync(command, { cwd, stderr: "ignore" }).stdout.toString().trim();

/** The one clip in `folder` whose name starts with the shot's id. */
export function clipIn(folder: string, shot: string): string {
  const found = readdirSync(folder).filter(
    (n) => n.startsWith(shot) && /\.(mp4|mov|webm)$/.test(n),
  );
  if (found.length === 1) return join(folder, found[0] as string);
  throw new Error(
    `${folder} has ${found.length} clips whose names start with ${shot}; it needs one.`,
  );
}

/** Whether `path` is the folder `own` or in it, through links too; not one whose name only starts alike. */
export function isIn(path: string, own: string): boolean {
  if (!existsSync(own)) return false;
  const from = relative(realpathSync.native(own), realpathSync.native(path));
  return !isAbsolute(from) && from.split(sep)[0] !== "..";
}

/** Forgets what was typed before the question, which would answer it. */
function forgetTyped(): void {
  const { symbols } = dlopen("/usr/lib/libSystem.B.dylib", {
    tcflush: { args: [FFIType.i32, FFIType.i32], returns: FFIType.i32 },
  });
  const TCIFLUSH = 1;
  symbols.tcflush(0, TCIFLUSH);
}

/** Whether the box lets a program with Metal in it be built and run: a few seconds now, not an hour in. */
function tryTools(sdk: string): void {
  const root = openRoot();
  try {
    const code = 'import Metal; print(MTLCreateSystemDefaultDevice() == nil ? "none" : "ready")';
    const shell = `echo '${code}' > a.swift && swiftc a.swift -o a && ./a`;
    const p = Bun.spawnSync([...box(root), "/bin/sh", "-c", shell], {
      ...{ cwd: root, env: { ...boxEnv(root), SDKROOT: sdk } },
    });
    if (p.stdout.toString().trim() === "ready") return;
    throw new Error(
      `A small Metal program can't be built or run with SDKROOT=${sdk}. Set SDKROOT to another of the SDKs beside it.\n${p.stderr.toString().trim().slice(-400)}`,
    );
  } finally {
    closeRoot(root);
  }
}

async function main(): Promise<void> {
  const { values: v } = parseArgs({
    options: {
      ...{ row: { type: "string" }, clips: { type: "string" }, tools: { type: "string" } },
      ...{ out: { type: "string" }, engine: { type: "string" }, shots: { type: "string" } },
      ...{
        model: { type: "string", default: "claude-opus-5-6" },
        effort: { type: "string" },
        changed: { type: "boolean" },
      },
    },
  });
  if (process.platform !== "darwin") throw new Error("eval:shots runs on a Mac only.");
  const row = ROWS.find((r) => r === v.row) as Row | undefined;
  if (!row) throw new Error(`--row is one of ${ROWS.join(", ")}.`);
  if (!v.clips || !v.tools || !v.out) throw new Error("It needs --clips, --tools and --out.");
  if (row === "before" && !v.engine)
    throw new Error("The before row needs --engine, an older checkout.");
  const [clips, tools, out] = [resolve(v.clips), resolve(v.tools), resolve(v.out)];
  const shots = [...new Set(v.shots?.split(",") ?? Object.keys(SHOTS))];
  const wrong = shots.filter((shot) => !SHOTS[shot]);
  if (wrong.length) throw new Error(`Not among the ten shots: ${wrong.join(", ")}.`);
  if (!existsSync(join(tools, "bin"))) throw new Error(`${tools} has no bin/ with Chrome in it.`);
  const own = join(homedir(), ".mockingbird");
  if (isIn(tools, own)) {
    throw new Error(
      "--tools can't be your own ~/.mockingbird: a run doesn't read it. The README says how to make one.",
    );
  }
  const pin = pinned(v.model);
  const testClip = (shot: string) => clipIn(clips, shot);
  for (const shot of shots) {
    if (!(await frames(testClip(shot))).count) throw new Error(`${testClip(shot)} can't be read.`);
  }

  const engine = realpathSync(v.engine ?? join(import.meta.dir, "../.."));
  if (!existsSync(join(engine, "node_modules"))) throw new Error(`Run bun install in ${engine}.`);
  // Of what's copied for the run, new files too.
  const changed = said(["git", "status", "--porcelain", "--", ...ENGINE], engine);
  if (changed && !v.changed) {
    throw new Error(
      `${engine} has changes that aren't committed, so the table couldn't say what was tested. Commit them, or add --changed: the table then says "with changes".`,
    );
  }
  const settings: Settings = {
    engine: said(["git", "rev-parse", "HEAD"], engine) + (changed && ", with changes"),
    ...{ model: v.model, effort: v.effort ?? "default" },
    sdk: process.env.SDKROOT ?? said(["xcrun", "--show-sdk-path"], engine),
  };
  const s = store(out);
  s.check(row, settings);
  const left = todo(s, row, shots);
  if (!left.draw.length && !left.judgings) {
    console.log(`Nothing left to do.\n\n${saveReport(s)}`);
    return;
  }

  console.log(price(left));
  console.log(
    "Every permission question gets a yes. The agent keeps to a temporary folder; the network is open.",
  );
  if (!process.stdin.isTTY) throw new Error("It asks before it starts, so it needs a terminal.");
  await checkFirst();
  forgetTyped();
  if (!agreed(prompt("Start? Type yes:"))) {
    console.log("Nothing was started.");
    return;
  }
  const claude = Bun.which("claude");
  if (!claude) throw new Error("Claude isn't installed.");
  const token = process.env.CLAUDE_CODE_OAUTH_TOKEN;
  if (!token) {
    throw new Error(
      "Run `claude setup-token` and put what it gives in CLAUDE_CODE_OAUTH_TOKEN: the box doesn't let in the Keychain, where your usual sign-in is.",
    );
  }
  hide(token);
  const setup = {
    ...{
      command: (root: string) => workspaceCommand(engineIn(root, engine)),
      agent: "claude",
      minutes: MINUTES,
      tools,
    },
    ...{ model: pin.model, effort: v.effort, sdk: settings.sdk, settings },
    // A program reads its own file.
    reads: [dirname(process.execPath), dirname(realpathSync(claude))],
    ...{
      env: { ...pin.env, CLAUDE_CODE_OAUTH_TOKEN: token },
      claude: /\d+\.\d+\.\d+/.exec(realpathSync(claude))?.[0],
    },
  };
  const ask = claudeJudge(claude, token);
  clearOnStop();
  tryTools(settings.sdk);
  mkdirSync(out, { recursive: true });
  await run({
    ...{ store: s, row, shots, testClip, setup, ask },
    log: (line) => console.log(plain(line)),
  });
}

if (import.meta.main) {
  try {
    await main();
  } catch (e) {
    console.error(plain((e as Error).message));
    process.exit(1);
  }
}
