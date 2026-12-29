import { afterEach, beforeEach, expect, type Mock, spyOn, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { edit } from "@mockingbird/timeline";
import { initProject, keep, newThread, saveNow, Told } from "@mockingbird/versions";
import type { Library, State, ThreadVideo } from "@mockingbird/wire";
import { adoptProject } from "../src/workspace/adopt.ts";
import { histories } from "../src/workspace/history.ts";
import { createProject, workspaceDb } from "../src/workspace/projects.ts";
import { cleanup, setup } from "./workspace-setup.ts";

/** What the workspace answers when git can't (#1355): never that there's nothing, and nothing changes. */

const dirs: string[] = [];
const open: ReturnType<typeof workspaceDb>[] = [];
let log: Mock<typeof console.error>;
beforeEach(() => {
  log = spyOn(console, "error").mockImplementation(() => {});
});
afterEach(async () => {
  log.mockRestore();
  await cleanup();
  for (const ws of open.splice(0)) ws.close(); // Windows removes no folder with an open file in it
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const temp = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-git-fails-")));
  dirs.push(d);
  return d;
};
const workspace = () => {
  const ws = workspaceDb(temp());
  open.push(ws);
  return ws;
};
/** Sets variables until the end of the block. */
function env(vars: Record<string, string>) {
  const was = Object.keys(vars).map((k) => [k, process.env[k]] as const);
  Object.assign(process.env, vars);
  return {
    [Symbol.dispose]() {
      for (const [k, v] of was) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    },
  };
}
/**
 * Every repository is another account's, to git, until the end of the block. The computer's own
 * settings are left out: GitHub's machines have one that lets git read them all the same.
 */
const anothers = () =>
  env({
    GIT_TEST_ASSUME_DIFFERENT_OWNER: "1",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: join(temp(), "none"),
  });

test("a file an older version may use isn't removed or renamed, and the library still lists", async () => {
  const s = await setup();
  const auth = { authorization: `Bearer ${s.r.token}` };
  const get = async <T>(path: string) => {
    const r = await fetch(`${s.base}${path}`, { headers: auth });
    return { status: r.status, json: (await r.json()) as T & { error?: string } };
  };
  const state = (await get<State>("/api/state")).json;
  const project = state.projects[0];
  if (!project) throw new Error("no project");
  const at = `/api/projects/${project.id}/library`;
  const from = join(temp(), "logo.png");
  writeFileSync(from, "a picture");
  await s.call(at, { files: [from] });
  const logo = join(project.dir, "assets", "pictures", "logo.png");
  const film = join(project.dir, "videos", "Old", "project.json");
  edit(film, [
    { op: "add", type: "insert", path: "../../assets/pictures/logo.png", from: 0, to: 1 },
  ]);
  saveNow(project.dir);
  rmSync(film);
  saveNow(project.dir);
  const file = { kind: "pictures", name: "logo.png" };
  const changed = async (what: string) => {
    const r = await s.call(`${at}/${what}`, { ...file, to: "other" });
    return [r.status, r.json.error];
  };
  const names = async () => (await get<Library>(at)).json.items.map((i) => i.name);
  {
    using _ = anothers();
    for (const [what, done] of [
      ["remove", "removed"],
      ["rename", "renamed"],
    ] as const) {
      expect(await changed(what)).toEqual([
        409,
        `logo.png can't be ${done} now: an older version may use it, and this project's versions can't be read. Run \`mockingbird doctor\` to see what's missing, then try again.`,
      ]);
    }
    expect(await names()).toContain("logo.png");
    expect(existsSync(logo)).toBe(true);
  }
  {
    // With none on the computer, it's what to install, as the page says it (#1361).
    const none = temp();
    using _ = env({ PATH: none, ProgramFiles: none, LOCALAPPDATA: none });
    for (const what of ["remove", "rename"]) {
      const [, said] = await changed(what);
      expect(said).toStartWith("Projects and versions need");
    }
    expect(existsSync(logo)).toBe(true);
  }
  // git is back, and says which.
  expect(await changed("remove")).toEqual([
    409,
    "logo.png can't be removed while an older version of Old uses it.",
  ]);
});

test("a thread that can't be deleted for want of git says what to install, and stays", async () => {
  const s = await setup();
  const none = temp();
  {
    using _ = env({ PATH: none, ProgramFiles: none, LOCALAPPDATA: none });
    const { status, json } = await s.call(`/api/threads/${s.thread}/delete`, {});
    expect(status).toBe(400);
    expect(json.error).toStartWith("Projects and versions need");
  }
  expect(existsSync(s.file)).toBe(true);
  expect((await s.call(`/api/threads/${s.thread}/delete`, {})).status).toBe(200);
  expect(existsSync(s.dir)).toBe(false);
});

test("a thread's versions that can't be read are said as that, not as none", async () => {
  const s = await setup();
  const state = (await (
    await fetch(`${s.base}/api/state`, { headers: { authorization: `Bearer ${s.r.token}` } })
  ).json()) as State;
  const project = state.projects[0];
  const made = (await s.call(`/api/projects/${project?.id}/threads`, { agent: "scripted" })).json;
  const video = async () => {
    const r = await fetch(`${s.base}/api/threads/${made.thread}/video`, {
      headers: { authorization: `Bearer ${s.r.token}` },
    });
    return { status: r.status, json: (await r.json()) as ThreadVideo & { error?: string } };
  };
  const had = (await video()).json.versions.length;
  expect(had).toBeGreaterThan(0);
  {
    using _ = anothers();
    const said = await video();
    expect(said.status).toBe(400);
    expect(said.json.error).toStartWith("mockingbird couldn't read the versions there.");
  }
  expect((await video()).json.versions.length).toBe(had);
});

// A git of its own on the PATH, which Windows would need a program for.
test.skipIf(process.platform === "win32")(
  "a version whose changes couldn't be read has them once they can be",
  async () => {
    const s = await setup();
    const headers = { authorization: `Bearer ${s.r.token}` };
    const state = (await (await fetch(`${s.base}/api/state`, { headers })).json()) as State;
    const project = state.projects[0];
    if (!project) throw new Error("no project");
    // A version nobody has asked of yet.
    edit(join(project.dir, "videos", "New", "project.json"), [
      { op: "add", type: "clip", path: "a.mp4", from: 0, to: 4 },
    ]);
    saveNow(project.dir);
    const made = (await s.call(`/api/projects/${project.id}/threads`, { agent: "scripted" })).json;
    const newest = async () => {
      const r = await fetch(`${s.base}/api/threads/${made.thread}/video`, { headers });
      return ((await r.json()) as ThreadVideo).versions[0]?.changes.length;
    };
    const bin = temp();
    const git = `#!/bin/sh\ncase "$*" in *diff*) kill -9 $$;; *) exec "${Bun.which("git")}" "$@";; esac\n`;
    writeFileSync(join(bin, "git"), git, { mode: 0o755 });
    const path = process.env.PATH;
    process.env.PATH = `${bin}:${path}`;
    try {
      expect(await newest()).toBe(0);
    } finally {
      process.env.PATH = path;
    }
    expect(await newest()).toBeGreaterThan(0);
  },
);

test("what keeping would do isn't said to be nothing when git can't tell, nor remembered as that", () => {
  const project = join(temp(), "Film");
  const film = (top: string) => join(top, "videos", "Film", "project.json");
  edit(film(project), [{ op: "add", type: "clip", path: "a.mp4", from: 0, to: 4 }]);
  initProject(project);
  saveNow(project);
  const thread = newThread(project, "one", temp());
  for (const to of [3, 2]) {
    if (to < 3) keep(thread, "one"); // noted, so the next keep asks what's changed since
    edit(film(thread), [{ op: "trim", id: "c1", to }]);
    saveNow(thread);
  }
  // The project has moved on in another video, so the thread's versions are compared with it.
  edit(join(project, "videos", "Other", "project.json"), [
    { op: "add", type: "clip", path: "b.mp4", from: 0, to: 4 },
  ]);
  saveNow(project);
  const history = histories(31);
  const ask = () => history("one", thread, project);
  const real = Bun.spawnSync;
  for (const what of ["merge-base", "diff-tree", "ls-tree"]) {
    for (const how of ["fails", "can't be started"]) {
      const git = spyOn(Bun, "spawnSync").mockImplementation(((cmd: string[], o: object) => {
        if (!cmd.includes(what)) return real(cmd, o);
        if (how === "fails") return real(["git", "no-such-command"], o);
        throw Object.assign(new Error("EAGAIN: posix_spawn 'git'"), { syscall: "posix_spawn" });
      }) as never);
      try {
        expect(ask).toThrow(how === "fails" ? Told : "EAGAIN");
      } finally {
        git.mockRestore();
      }
    }
  }
  expect(ask().keeping.canKeep).toBe(true);
});

test("a lost project's own folder isn't said to be another's when git won't read it", async () => {
  const s = await setup();
  const headers = { authorization: `Bearer ${s.r.token}` };
  const state = (await (await fetch(`${s.base}/api/state`, { headers })).json()) as State;
  const project = state.projects[0];
  if (!project) throw new Error("no project");
  const folder = `${project.dir} moved`;
  renameSync(project.dir, folder);
  const find = () => s.call("/api/projects", { folder, project: project.id });
  {
    using _ = anothers();
    const said = await find();
    expect(said.json.error).toStartWith("mockingbird couldn't read the versions there.");
  }
  expect((await find()).json).toEqual({ project: project.id });
});

test("opening a folder git won't read, or a new project in it, changes nothing", () => {
  const ws = workspace();
  const theirs = temp();
  Bun.spawnSync(["git", "-C", theirs, "init", "-q"]);
  const files = () =>
    ["config", "info/exclude"].map((f) => readFileSync(join(theirs, ".git", f), "utf8"));
  const was = files();
  using _ = anothers();
  const SAID = "That folder keeps versions already, and they can't be read";
  expect(() => adoptProject(ws, theirs)).toThrow(SAID);
  expect(() => createProject(ws, "Film", theirs)).toThrow(SAID);
  expect(files()).toEqual(was);
  expect(readdirSync(theirs)).toEqual([".git"]);
  expect(ws.projects()).toEqual([]);
});

test("a project whose id can't be read isn't listed under an empty one", () => {
  const ws = workspace();
  const dir = join(temp(), "Film");
  mkdirSync(dir);
  initProject(dir);
  Bun.spawnSync(["git", "-C", dir, "config", "--unset", "mockingbird.id"]);
  expect(() => adoptProject(ws, dir)).toThrow("own settings can't be read");
  expect(ws.projects()).toEqual([]);
});
