import { existsSync, linkSync, mkdirSync, statSync, symlinkSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { git, must, projectOf } from "./git.ts";

/**
 * A project's threads (#370). A thread is its own copy of the edit, a git
 * worktree on its own branch, so several agents can work on one project at
 * once. Threads live under mockingbird's home, never inside `.git`: an agent
 * refuses to edit files there.
 */

export type Thread = { name: string; dir: string };

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,60}$/;

function checkName(name: string): string {
  if (!NAME.test(name) || name.includes("..") || name.endsWith(".lock")) {
    throw new Error(`${JSON.stringify(name)} isn't a thread name: letters, digits, . _ -`);
  }
  return name;
}

/** The project's threads. The first is the project folder itself. */
export function threads(dir: string): Thread[] {
  return must(dir, ["worktree", "list", "--porcelain"])
    .split("\n\n")
    .map((block) => ({
      dir: /^worktree (.+)$/m.exec(block)?.[1] ?? "",
      name: /^branch refs\/heads\/(.+)$/m.exec(block)?.[1] ?? "",
    }))
    .filter((t) => t.dir && t.name);
}

/** The folder of the thread called `name`; "" is the project folder itself. */
export function threadDir(dir: string, name: string): string {
  const all = threads(dir);
  const t = name ? all.find((x) => x.name === name) : all[0];
  if (!t) throw new Error(`No thread called ${JSON.stringify(name)}.`);
  return t.dir;
}

/** Each thread keeps its own renders; everything else that isn't versioned is the project's. */
const OWN = new Set(["renders", ".DS_Store"]);

/**
 * Links what the project folder holds but doesn't version (footage, assets,
 * a source file beside the project) into `thread`, so a clip's relative path
 * finds its file there too. `footage/` and `assets/` are linked as folders:
 * a file added to them later is in every thread at once. Safe to run again,
 * which picks up a file added at the top of the project since.
 */
export function linkLibrary(dir: string, thread: string): void {
  const main = threadDir(dir, "");
  const kept = must(main, ["ls-files", "-z", "-o", "-i", "--exclude-standard", "--directory"]);
  for (const entry of kept.split("\0").filter(Boolean)) {
    const name = entry.replace(/\/$/, "");
    // Only the top of the folder: what's deeper is a render beside its project file.
    if (name.includes("/") || OWN.has(name) || existsSync(join(thread, name))) continue;
    const from = join(main, name);
    try {
      // A junction needs no rights on Windows, where a symlink does.
      symlinkSync(from, join(thread, name), statSync(from).isDirectory() ? "junction" : "file");
    } catch {
      try {
        linkSync(from, join(thread, name)); // Windows without the right to symlink a file
      } catch {
        // The thread still opens; a clip that needs this file says it's missing.
      }
    }
  }
}

/** The folder name a project's threads are kept under: its own name and its id. */
function slot(main: string): string {
  const id = git(main, ["config", "--get", "mockingbird.id"]).out.trim() || "0";
  return `${basename(main).replace(/[^A-Za-z0-9._-]+/g, "-")}-${id}`;
}

/**
 * A new thread starting from `from`'s current version (the project folder
 * unless given), in `<home>/<project>/<name>`. `home` is where mockingbird
 * keeps threads, `~/.mockingbird/threads`.
 */
export function newThread(dir: string, name: string, home: string, from?: string): string {
  const main = threadDir(dir, "");
  if (!projectOf(main)) throw new Error(`${dir} isn't a project.`);
  const path = join(home, slot(main), checkName(name));
  if (existsSync(path)) throw new Error(`There's already a thread called ${JSON.stringify(name)}.`);
  mkdirSync(dirname(path), { recursive: true });
  must(from ?? main, ["worktree", "add", "-q", "-b", name, path]);
  linkLibrary(main, path);
  return path;
}
