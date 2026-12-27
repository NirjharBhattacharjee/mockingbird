/**
 * How varied and how fitting are the videos an agent makes with two versions
 * of the playbooks? A report, not a gate (#963, evals/README.md).
 *
 * `bun run eval:spread --base <ref> --head <ref> --tools <folder> --out <folder>
 *  [--runs 3] [--model claude-opus-5-6] [--effort high]`
 *
 * It uses your own Claude sign-in and plan. It says how much and asks first,
 * and goes on from where it was after a stop. macOS only.
 */
import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { workspaceCommand } from "../conversation.ts";
import { clearOnStop, engineIn } from "../shots/box.ts";
import { checkFirst } from "../shots/check.ts";
import { inBox, pinned, type Setup } from "../shots/draw.ts";
import { isIn } from "../shots/index.ts";
import { claudeJudge } from "../shots/judge.ts";
import { agreed } from "../shots/run.ts";
import { hide, plain } from "../shots/store.ts";
import { commitOf, engineAt } from "./engine.ts";
import { price, run, todo } from "./run.ts";
import { type Settings, store } from "./store.ts";
import { saveTable } from "./table.ts";

/** A run that's still going is stopped, and counts as no video. */
const MINUTES = 20;

async function main(): Promise<void> {
  const { values: v } = parseArgs({
    options: {
      ...{ base: { type: "string" }, head: { type: "string" }, tools: { type: "string" } },
      ...{ out: { type: "string" }, effort: { type: "string" } },
      ...{
        runs: { type: "string", default: "3" },
        model: { type: "string", default: "claude-opus-5-6" },
      },
    },
  });
  if (process.platform !== "darwin") throw new Error("eval:spread runs on a Mac only.");
  if (!v.base || !v.head || !v.tools || !v.out) {
    throw new Error("It needs --base, --head, --tools and --out.");
  }
  const runs = Number(v.runs);
  if (!Number.isInteger(runs) || runs < 1 || runs > 10) {
    throw new Error("--runs is a number from 1 to 10.");
  }
  const [tools, out] = [resolve(v.tools), resolve(v.out)];
  if (!existsSync(join(tools, "bin"))) throw new Error(`${tools} has no bin/ with Chrome in it.`);
  if (isIn(tools, join(homedir(), ".mockingbird"))) {
    throw new Error("--tools can't be your own ~/.mockingbird. The README says how to make one.");
  }
  const repo = join(import.meta.dir, "../..");
  // The folder may not be there yet, so it's asked of the nearest one that is.
  let there = out;
  while (!existsSync(there)) there = dirname(there);
  if (isIn(there, repo)) throw new Error("--out has to be outside this checkout.");
  const pin = pinned(v.model);
  const settings: Settings = {
    ...{ base: commitOf(repo, v.base), head: commitOf(repo, v.head) },
    ...{ model: v.model, effort: v.effort ?? "default" },
    sdk:
      process.env.SDKROOT ?? Bun.spawnSync(["xcrun", "--show-sdk-path"]).stdout.toString().trim(),
  };
  const s = store(out);
  s.settle(settings);
  const left = todo(s, runs);
  if (!left.draw.length && !left.judgings) {
    console.log(`Nothing left to do.\n\n${saveTable(s, settings, runs)}`);
    return;
  }

  console.log(price(left));
  console.log(
    "Every permission question gets a yes. The agent keeps to a temporary folder; the network is open.",
  );
  if (!process.stdin.isTTY) throw new Error("It asks before it starts, so it needs a terminal.");
  await checkFirst();
  if (!agreed(prompt("Start? Type yes:"))) {
    console.log("Nothing was started.");
    return;
  }
  const claude = Bun.which("claude");
  if (!claude) throw new Error("Claude isn't installed.");
  const token = process.env.CLAUDE_CODE_OAUTH_TOKEN;
  if (!token) {
    throw new Error("Run `claude setup-token` and put what it gives in CLAUDE_CODE_OAUTH_TOKEN.");
  }
  hide(token);
  const engines = {
    base: engineAt(repo, settings.base, out),
    head: engineAt(repo, settings.head, out),
  };
  const setup: Omit<Setup, "command"> = {
    ...{ agent: "claude", minutes: MINUTES, tools, model: pin.model, effort: v.effort },
    sdk: settings.sdk,
    // A program reads its own file.
    reads: [dirname(process.execPath), dirname(realpathSync(claude))],
    env: { ...pin.env, CLAUDE_CODE_OAUTH_TOKEN: token },
  };
  const ask = claudeJudge(claude, token);
  clearOnStop();
  mkdirSync(out, { recursive: true });
  await run({
    ...{ store: s, settings, runs, ask },
    draw: (version, text) =>
      inBox(text, {
        ...setup,
        command: (root) => workspaceCommand(engineIn(root, engines[version])),
      }),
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
