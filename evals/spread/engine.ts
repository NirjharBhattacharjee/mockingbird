/** The engine a version names: its commit's files, with its own dependencies, under `--out`. */
import { existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { NEST, NESTED } from "../shots/box.ts";

function run(command: string[], cwd: string): string {
  const p = Bun.spawnSync(command, { cwd });
  if (p.exitCode === 0) return p.stdout.toString().trim();
  throw new Error(`${command.slice(0, 2).join(" ")}: ${p.stderr.toString().trim().slice(-400)}`);
}

/**
 * The commit `ref` names in the checkout `repo`. One the box couldn't run is
 * refused now, not after the user has said yes.
 */
export function commitOf(repo: string, ref: string): string {
  const said = ["git", "rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`];
  const sha = run(said, repo);
  if (!run(["git", "show", `${sha}:${NESTED}`], repo).includes(NEST)) {
    throw new Error(`${ref} can't run in the box: its ${NESTED} is another one.`);
  }
  return sha;
}

/** `sha`'s files in `out`, made once. `install` gets its dependencies, from Bun's cache or the network. */
export function engineAt(
  repo: string,
  sha: string,
  out: string,
  install = (dir: string) => void run([process.execPath, "install", "--frozen-lockfile"], dir),
): string {
  const dir = join(out, "engines", sha);
  if (existsSync(dir)) return dir;
  const part = `${dir}.part`;
  rmSync(part, { recursive: true, force: true });
  mkdirSync(part, { recursive: true });
  const tar = `${dir}.tar`;
  run(["git", "archive", "--output", tar, sha], repo);
  run(["tar", "-xf", tar, "-C", part], repo);
  rmSync(tar);
  install(part);
  renameSync(part, dir);
  return dir;
}
