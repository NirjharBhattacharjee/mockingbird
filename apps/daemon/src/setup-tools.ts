import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Check } from "./setup-checks.ts";

/** What setup and doctor do about the programs only some tools use (#319). */

/** The last line a failed command printed, or its exit code. */
export const why = (r: { code: number; out: string }) =>
  r.out.trim().split("\n").at(-1) || `exit ${r.code}`;

/** doctor's line for tesseract: optional, since only `screen_privacy` reads text on screen with it. */
export function tesseractCheck(which: (name: string) => string | null): Check {
  const found = which("tesseract");
  return {
    name: "tesseract",
    needed: false,
    ok: !!found,
    detail:
      found ?? "missing: screen_privacy can't read text on screen; the other screen tools work",
    fix: which("brew")
      ? "`brew install tesseract`, or `mockingbird setup`"
      : "install tesseract with your system's package manager",
  };
}

type Offer = {
  which: (name: string) => string | null;
  run: (argv: string[]) => { code: number; out: string };
  /** Setup's own question: `--yes` says yes to it, and with nobody to ask, `fallback` is the answer. */
  ask: (question: string, fallback: boolean) => boolean;
  log: (line: string) => void;
};

/**
 * Installs tesseract with Homebrew if it's missing, but only on a yes: it's
 * optional, so a no, a failed install or no Homebrew never fails setup.
 */
export function offerTesseract({ which, run, ask, log }: Offer): void {
  if (which("tesseract")) return;
  if (!which("brew")) {
    log(
      "tesseract (optional, for screen_privacy) isn't installed: install it with your system's package manager.",
    );
    return;
  }
  if (
    !ask("Install tesseract with Homebrew, so screen_privacy can read text on screen? [y/N]", false)
  ) {
    log("Skipped tesseract: screen_privacy can't run without it (`brew install tesseract`).");
    return;
  }
  const r = run(["brew", "install", "tesseract"]);
  if (r.code !== 0) {
    log(
      `brew install tesseract failed: ${why(r)}\nscreen_privacy can't run without it; setup carries on.`,
    );
  }
}

/** Whether Claude Code still has the mockingbird-studio plugin from before v0.4.2, whose playbooks no longer match the engine (#256). */
export function oldPlugin(
  env: Record<string, string | undefined> = process.env,
  home = homedir(),
): boolean {
  const dir = env.CLAUDE_CONFIG_DIR || join(home, ".claude");
  try {
    const file = JSON.parse(readFileSync(join(dir, "plugins", "installed_plugins.json"), "utf8"));
    return Object.keys(file.plugins ?? {}).some((k) => k.startsWith("mockingbird-studio@"));
  } catch {
    return false;
  }
}

export const OLD_PLUGIN_FIX =
  "in Claude Code, `/plugin uninstall mockingbird-studio`, then `/plugin marketplace add NirjharBhattacharjee/mockingbird` and `/plugin install mockingbird@mockingbird`";
