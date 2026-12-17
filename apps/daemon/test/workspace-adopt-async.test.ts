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

/** A promise and the function that keeps it. */
function deferred() {
  let go = () => {};
  const done = new Promise<void>((ok) => {
    go = ok;
  });
  return { done, go };
}

/** What `Bun.spawn` gives, for a git run that doesn't start until `go` resolves. */
function later(spawn: typeof Bun.spawn, go: Promise<unknown>, cmd: string[], o: object) {
  const p = go.then(() => spawn(cmd, o as Parameters<typeof Bun.spawn>[1]));
  const out = (k: "stdout" | "stderr") =>
    new ReadableStream<Uint8Array>({
      async start(c) {
        for await (const b of (await p)[k] as ReadableStream<Uint8Array>) c.enqueue(b);
        c.close();
      },
    });
  return { stdout: out("stdout"), stderr: out("stderr"), exited: p.then((x) => x.exited) };
}

/** Stands in for `Bun.spawn` until the test is over. */
const spawning = (fake: (spawn: typeof Bun.spawn, cmd: string[], o: object) => unknown) => {
  const { spawn } = Bun;
  return spyOn(Bun, "spawn").mockImplementation(((cmd: string[], o: object) =>
    fake(spawn, cmd, o)) as unknown as typeof Bun.spawn);
};

test("a project and a folder inside it, opened at once, are one project in one queue", async () => {
  // A project no list knows yet (made with another database), so both opens would save it.
  const made = createProject(db(), "Trip", temp());
  writeFileSync(join(made.dir, "videos", "Trip", "title.html"), "<h1>Trip</h1>\n"); // not saved yet
  const ws = db();
  const inner = join(made.dir, "videos");
  // The project's open is held before its commit has started, while the inner one is opened.
  const gate = deferred();
  const asked = deferred();
  let commits = 0;
  const spy = spawning((spawn, cmd, o) => {
    if (cmd.includes("commit")) {
      commits++;
      return later(spawn, gate.done, cmd, o);
    }
    const p = spawn(cmd, o as Parameters<typeof Bun.spawn>[1]);
    if (cmd[2] === inner && cmd.includes("rev-parse")) void p.exited.then(asked.go);
    return p;
  });
  try {
    const top = adoptProjectAsync(ws, made.dir);
    await until(() => commits === 1);
    const second = adoptProjectAsync(ws, inner);
    await asked.done;
    // In the project's queue, the inner open waits for the first; outside it, it'd save too.
    await Bun.sleep(300);
    expect(commits).toBe(1);
    gate.go();
    const [a, b] = await Promise.all([top, second]);
    expect(b.id).toBe(a.id);
  } finally {
    gate.go();
    spy.mockRestore();
  }
  expect(ws.projects().map((p) => p.dir)).toEqual([made.dir]);
  expect(versions(made.dir).map((v) => v.title)).toEqual([
    "Added to mockingbird",
    "Video Trip added",
  ]);
  expect(saved(made.dir)[2]).toBe("");
});

test("a folder opened while its parent's open fails is left without versions too", async () => {
  const ws = db();
  const parent = picked(temp());
  const sub = join(parent, "sub");
  mkdirSync(sub);
  writeFileSync(join(sub, "title.html"), "<h1>Sub</h1>\n");
  // Every commit fails. The folder inside is asked for its repository once the parent's
  // `git init` has run, and the parent's commit waits until it has been.
  const parentInit = deferred();
  const subAsked = deferred();
  const spy = spawning((spawn, cmd, o) => {
    const run = cmd.map((a) => (a === "commit" ? "no-such-command" : a));
    if (cmd[2] === sub && cmd.includes("rev-parse")) {
      const p = later(spawn, parentInit.done, run, o);
      void p.exited.then(subAsked.go);
      return p;
    }
    if (cmd[2] === parent && cmd.includes("commit")) return later(spawn, subAsked.done, run, o);
    const p = spawn(run, o as Parameters<typeof Bun.spawn>[1]);
    if (cmd[2] === parent && cmd.includes("init")) void p.exited.then(parentInit.go);
    return p;
  });
  let results: PromiseSettledResult<unknown>[];
  try {
    results = await Promise.allSettled([adoptProjectAsync(ws, parent), adoptProjectAsync(ws, sub)]);
  } finally {
    parentInit.go();
    subAsked.go();
    spy.mockRestore();
  }
  expect(results.map((r) => r.status)).toEqual(["rejected", "rejected"]);
  // The sub folder's second pass ran `git init` in it, after the parent's `.git` was taken away.
  expect(existsSync(join(sub, ".git"))).toBe(false);
  expect(existsSync(join(parent, ".git"))).toBe(false);
  expect(ws.projects()).toEqual([]);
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

test("a project file that isn't all UTF-8 is put back byte for byte", async () => {
  const ws = db();
  const folder = picked(temp());
  const file = join(folder, "short.json");
  // A byte UTF-8 can't read, in the clip's id: reading the file as text would change it.
  const [head, tail] = readFileSync(file, "utf8").split('"c1"');
  writeFileSync(
    file,
    Buffer.concat([Buffer.from(`${head}"c1-`), Buffer.from([0xff]), Buffer.from(`"${tail}`)]),
  );
  const before = readFileSync(file);
  const spy = spawning((spawn, cmd, o) =>
    spawn(
      cmd.map((a) => (a === "commit" ? "no-such-command" : a)),
      o as Parameters<typeof Bun.spawn>[1],
    ),
  );
  try {
    await expect(adoptProjectAsync(ws, folder)).rejects.toThrow("couldn't keep versions");
  } finally {
    spy.mockRestore();
  }
  expect(readFileSync(file).equals(before)).toBe(true);
});
