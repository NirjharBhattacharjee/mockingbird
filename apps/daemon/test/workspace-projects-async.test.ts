import { afterEach, expect, spyOn, test } from "bun:test";
import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scripted } from "@mockingbird/agents";
import type { State } from "@mockingbird/wire";
import { createProject, createProjectAsync, workspaceDb } from "../src/workspace/projects.ts";
import { type Running, startServer } from "../src/workspace/server.ts";
import { until } from "./workspace-setup.ts";

/** New project's git runs don't hold the workspace server's one thread (#629). */

const dirs: string[] = [];
const temp = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-async-")));
  dirs.push(d);
  return d;
};
const open: { close(): void }[] = [];
const servers: Running[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) await s.stop();
  for (const ws of open.splice(0)) ws.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const db = () => {
  const ws = workspaceDb(temp());
  open.push(ws);
  return ws;
};

/** What a project saved: its versions, the files in its latest and anything left unsaved. */
const saved = (dir: string) =>
  [
    ["log", "--format=%s%n%b"],
    ["ls-tree", "-r", "HEAD"],
    ["status", "--porcelain"],
  ].map((args) => Bun.spawnSync(["git", "-C", dir, ...args]).stdout.toString());

test("a request made during New project is answered before the project is made", async () => {
  const projects = temp();
  process.env.MOCKINGBIRD_PROJECTS = projects;
  // Each git run in the new project waits for `go`, so New project is still going when it's asked.
  let go = () => {};
  const held = new Promise<void>((ok) => {
    go = ok;
  });
  const spawn = Bun.spawn;
  const spy = spyOn(Bun, "spawn").mockImplementation(((cmd: string[], o: object) => {
    const p = spawn(cmd, o);
    if (!/\bgit(\.exe)?$/.test(cmd[0] ?? "") || !cmd[2]?.startsWith(join(projects, "Film")))
      return p;
    return { stdout: p.stdout, stderr: p.stderr, exited: held.then(() => p.exited) };
  }) as unknown as typeof Bun.spawn);
  try {
    const r = await startServer({ home: temp(), port: 0, agents: [scripted()] });
    servers.push(r);
    const call = (path: string, body?: unknown) =>
      fetch(`http://127.0.0.1:${r.port}${path}`, {
        method: body === undefined ? "GET" : "POST",
        headers: { authorization: `Bearer ${r.token}`, "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    const made = call("/api/projects", { name: "Film" });
    // The folder is made before the first git run.
    await until(() => existsSync(join(projects, "Film")));
    const state = (await (await call("/api/state")).json()) as State;
    expect(state.projects).toEqual([]);
    go();
    expect((await made).status).toBe(200);
    const after = (await (await call("/api/state")).json()) as State;
    expect(after.projects.map((p) => p.dir)).toEqual([join(projects, "Film")]);
  } finally {
    go();
    spy.mockRestore();
    delete process.env.MOCKINGBIRD_PROJECTS;
  }
});

test("New project from the server saves what the command line's does", async () => {
  const ws = db();
  const a = createProject(ws, "Film", temp());
  const b = await createProjectAsync(ws, "Film", temp());
  expect(saved(b.dir)).toEqual(saved(a.dir));
  expect(saved(b.dir)[0]).toContain("Video Film added");
});

test("two New projects at once: each its own versions, and one name only once", async () => {
  const ws = db();
  const parent = temp();
  const [a, b, again] = await Promise.allSettled([
    createProjectAsync(ws, "A", parent),
    createProjectAsync(ws, "B", parent),
    createProjectAsync(ws, "A", parent),
  ]);
  // Either A can be first to make the folder: the other is told the name is taken.
  const [won, lost] = a?.status === "fulfilled" ? [a, again] : [again, a];
  expect(lost).toMatchObject({ status: "rejected" });
  expect(String((lost as PromiseRejectedResult).reason)).toContain("already a folder called A");
  const one = createProject(db(), "A", temp());
  for (const p of [won, b]) {
    if (p.status !== "fulfilled") throw p.reason;
    // Each has only its own first version, the same as one made alone.
    expect(saved(p.value.dir)).toEqual(saved(one.dir).map((s) => s.replaceAll("A", p.value.name)));
  }
  expect(
    ws
      .projects()
      .map((p) => p.name)
      .sort(),
  ).toEqual(["A", "B"]);
});

/** The two ways a git run fails: it can't be started (too many processes or files), or it says no. */
const failures = [
  [
    "can't be started",
    "EAGAIN",
    (): string[] => {
      throw new Error("EAGAIN: resource temporarily unavailable, posix_spawn 'git'");
    },
  ],
  [
    "exits non-zero",
    "couldn't keep versions",
    (cmd: string[]) => cmd.map((a) => (a === "commit" ? "no-such-command" : a)),
  ],
] as const;

for (const [how, said, broken] of failures) {
  for (const [path, create] of [
    ["the command line", async (...a: Parameters<typeof createProject>) => createProject(...a)],
    ["the server", createProjectAsync],
  ] as const) {
    test(`from ${path}, a commit that ${how} leaves no folder, and the name free`, async () => {
      const ws = db();
      const parent = temp();
      const { spawn, spawnSync } = Bun;
      const wrap = (real: unknown) =>
        ((cmd: string[], o: object) =>
          (real as (c: string[], o: object) => unknown)(
            cmd.includes("commit") ? broken(cmd) : cmd,
            o,
          )) as never;
      const spies = [
        spyOn(Bun, "spawn").mockImplementation(wrap(spawn)),
        spyOn(Bun, "spawnSync").mockImplementation(wrap(spawnSync)),
      ];
      try {
        await expect(create(ws, "Film", parent)).rejects.toThrow(said);
      } finally {
        for (const s of spies) s.mockRestore();
      }
      expect(existsSync(join(parent, "Film"))).toBe(false);
      expect(ws.projects()).toEqual([]);
      expect((await create(ws, "Film", parent)).name).toBe("Film");
    });
  }
}
