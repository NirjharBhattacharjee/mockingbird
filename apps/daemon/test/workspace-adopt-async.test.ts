import { afterEach, expect, spyOn, test } from "bun:test";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { scripted } from "@mockingbird/agents";
import { edit, load } from "@mockingbird/timeline";
import { versions } from "@mockingbird/versions";
import type { State } from "@mockingbird/wire";
import { adoptProject, adoptProjectAsync } from "../src/workspace/adopt.ts";
import { createProject, workspaceDb } from "../src/workspace/projects.ts";
import { type Running, startServer } from "../src/workspace/server.ts";
import { until } from "./workspace-setup.ts";

/** Open a folder's git runs don't hold the workspace server's one thread (#638). */

const dirs: string[] = [];
const temp = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-adopt-")));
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

/** A folder with an edit in it: a video whose clip is outside it, a page, and footage. */
function picked(parent: string, name = "Old Edit"): string {
  const folder = join(parent, name);
  mkdirSync(join(folder, "pages"), { recursive: true });
  cpSync(
    join(import.meta.dir, "..", "..", "..", "bench", "fixtures", "clip.mp4"),
    join(parent, "outside.mp4"),
  );
  edit(join(folder, "short.json"), [
    { op: "add", type: "clip", path: "../outside.mp4", from: 0, to: 2 },
  ]);
  writeFileSync(join(folder, "pages", "title.html"), "<h1>Title</h1>\n");
  writeFileSync(join(folder, "take.mp4"), "footage");
  return folder;
}

/** Every file under `dir` but in `.git`, and what it holds. */
const files = (dir: string) =>
  Object.fromEntries(
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => join(e.parentPath, e.name))
      .filter((f) => !relative(dir, f).startsWith(".git"))
      .map((f) => [relative(dir, f), readFileSync(f, "utf8")])
      .sort(),
  );

/** What a project saved: its versions, the files in its latest and anything left unsaved. */
const saved = (dir: string) =>
  [
    ["log", "--format=%s%n%b"],
    ["ls-tree", "-r", "HEAD"],
    ["status", "--porcelain"],
  ].map((args) => Bun.spawnSync(["git", "-C", dir, ...args]).stdout.toString());

test("a request made during Open a folder is answered before the folder is added", async () => {
  const folder = picked(temp());
  // Each git run in the folder waits for `go`, so Open a folder is still going when it's asked.
  let go = () => {};
  const held = new Promise<void>((ok) => {
    go = ok;
  });
  let started = false;
  const spawn = Bun.spawn;
  const spy = spyOn(Bun, "spawn").mockImplementation(((cmd: string[], o: object) => {
    const p = spawn(cmd, o);
    if (cmd[0] !== "git" || !cmd[2]?.startsWith(folder)) return p;
    started = true;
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
    const added = call("/api/projects", { folder });
    // On the server's thread, git ran with spawnSync and this never came true.
    await until(() => started);
    const state = (await (await call("/api/state")).json()) as State;
    expect(state.projects).toEqual([]);
    go();
    expect((await added).status).toBe(200);
    const after = (await (await call("/api/state")).json()) as State;
    expect(after.projects.map((p) => p.dir)).toEqual([folder]);
  } finally {
    go();
    spy.mockRestore();
  }
});

test("Open a folder from the server saves what the command line's does", async () => {
  const ws = db();
  const parent = temp();
  const a = adoptProject(ws, picked(parent, "A"));
  const b = await adoptProjectAsync(ws, picked(parent, "B"));
  expect(saved(b.dir)).toEqual(saved(a.dir));
  expect(files(b.dir)).toEqual(files(a.dir));
  expect(saved(b.dir)[0]).toContain("Added to mockingbird");
  // The clip outside the folder was made absolute in both, and saved so.
  expect(load(join(b.dir, "short.json")).project.clips[0]?.path).toBe(join(parent, "outside.mp4"));
});

test("two Open a folders of one folder at once add it once, with one version", async () => {
  const ws = db();
  const folder = picked(temp());
  // Spelled another way where the file system doesn't tell case apart: still one queue.
  const again = process.platform === "linux" ? folder : folder.toUpperCase();
  const [a, b] = await Promise.all([adoptProjectAsync(ws, folder), adoptProjectAsync(ws, again)]);
  expect(b.id).toBe(a.id);
  expect(ws.projects().map((p) => p.dir)).toEqual([folder]);
  expect(versions(folder).map((v) => v.title)).toEqual(["Added to mockingbird"]);
});

test("a project and a folder inside it, opened at once, are one project in one queue", async () => {
  // A project no list knows yet (made with another database), so both opens would save it.
  const made = createProject(db(), "Trip", temp());
  writeFileSync(join(made.dir, "videos", "Trip", "title.html"), "<h1>Trip</h1>\n"); // not saved yet
  const ws = db();
  const [top, inner] = await Promise.all([
    adoptProjectAsync(ws, join(made.dir, "videos")),
    adoptProjectAsync(ws, made.dir),
  ]);
  expect(inner.id).toBe(top.id);
  expect(ws.projects().map((p) => p.dir)).toEqual([made.dir]);
  expect(versions(made.dir).map((v) => v.title)).toEqual([
    "Added to mockingbird",
    "Video Trip added",
  ]);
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
  for (const [path, adopt] of [
    ["the command line", async (...a: Parameters<typeof adoptProject>) => adoptProject(...a)],
    ["the server", adoptProjectAsync],
  ] as const) {
    test(`from ${path}, a commit that ${how} leaves the folder as it was, and lists nothing`, async () => {
      const ws = db();
      const folder = picked(temp());
      const before = files(folder);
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
        await expect(adopt(ws, folder)).rejects.toThrow(said);
      } finally {
        for (const s of spies) s.mockRestore();
      }
      // The project file `anchor` rewrote is back as it was, and the `.git` made is gone.
      expect(files(folder)).toEqual(before);
      expect(existsSync(join(folder, ".git"))).toBe(false);
      expect(ws.projects()).toEqual([]);
      expect((await adopt(ws, folder)).dir).toBe(folder);
    });
  }
}
