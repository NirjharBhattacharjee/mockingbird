import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { newThread } from "@mockingbird/versions";
import { createProject, threadsHome, workspaceDb } from "../src/workspace/projects.ts";

/** Starting a project and its first threads, as the QA pass of #559 found them broken. */

const dirs: string[] = [];
const temp = () => {
  // The native one: on Windows it expands a short (8.3) temp path, as git does.
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-start-")));
  dirs.push(d);
  return d;
};
/** Every database a test opened: closed even when a check failed, so Windows can remove its folder. */
const open: { close(): void }[] = [];
const db = (home: string) => {
  const ws = workspaceDb(home);
  open.push(ws);
  return ws;
};
afterEach(() => {
  for (const ws of open.splice(0)) ws.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

// Windows keeps a whole path to 260 characters, so a name this long isn't a folder there at all.
test.skipIf(process.platform === "win32")(
  "a project with the longest name a folder takes can start threads",
  () => {
    const home = temp();
    // The threads' folder is the project's name and its id: 9 bytes more than the name.
    const p = createProject(db(home), `Q${"w".repeat(254)}`, temp());
    const dir = newThread(p.dir, "t-1", threadsHome(home));
    expect(existsSync(join(dir, "videos", p.name, "project.json"))).toBe(true);
  },
);
