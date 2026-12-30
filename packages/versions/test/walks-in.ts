import { spyOn } from "bun:test";
import { cpSync, readlinkSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { basename, join } from "node:path";
import { linkedFolders } from "../src/holds.ts";

/**
 * Runs `run` with a git that walks into linked folders, as Git for Windows does into a junction:
 * for each git run, a copy of what a link leads to stands in the link's place. On Windows it's
 * git as it is.
 */
export function walkedInto<T>(run: () => T): T {
  if (process.platform === "win32") return run();
  const { spawnSync } = Bun;
  const spy = spyOn(Bun, "spawnSync").mockImplementation(((cmd: string[], o: object) => {
    const at = cmd[cmd.indexOf("-C") + 1] ?? "";
    const links = basename(cmd[0] ?? "") === "git" && cmd.includes("-C") ? linkedFolders(at) : [];
    const paths = links.map((name) => join(at, name));
    const lead = paths.map((path) => readlinkSync(path));
    paths.forEach((path, i) => {
      rmSync(path);
      cpSync(lead[i] ?? "", path, { recursive: true, preserveTimestamps: true });
    });
    try {
      return spawnSync(cmd, o);
    } finally {
      // Written through the link, as git would have.
      paths.forEach((path, i) => {
        const to = lead[i] ?? "";
        rmSync(to, { recursive: true });
        renameSync(path, to);
        symlinkSync(to, path);
      });
    }
  }) as never);
  try {
    return run();
  } finally {
    spy.mockRestore();
  }
}
