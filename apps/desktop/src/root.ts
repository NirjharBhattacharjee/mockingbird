import { statSync } from "node:fs";
import { dirname, join } from "node:path";

/** The engine's command, relative to the checkout (`engineCLI` in apps/cli/main.go). */
export const ENGINE_CLI = join("apps", "daemon", "src", "cli.ts");

const isFile = (path: string) => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

/**
 * The checkout holding the engine, found as apps/cli does (ARCHITECTURE.md §11): MOCKINGBIRD_ROOT
 * itself, else the nearest folder above the executable (or the AppImage file) that has it. Never the working directory.
 */
export function findRoot(
  env: string | undefined,
  exe: string,
  appImage?: string,
): string | undefined {
  // An AppImage runs from a temporary mount; the walk starts at the file the person opened.
  const from = dirname(appImage || exe);
  if (env) return isFile(join(env, ENGINE_CLI)) ? env : undefined;
  for (let dir = from; ; dir = dirname(dir)) {
    if (isFile(join(dir, ENGINE_CLI))) return dir;
    if (dirname(dir) === dir) return undefined;
  }
}
