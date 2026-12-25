import { Database } from "bun:sqlite";
import { afterEach, expect, spyOn, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { type Agent, type Script, scripted } from "@mockingbird/agents";
import { edit } from "@mockingbird/timeline";
import { initProject, saveVersion, Told, versions, walk } from "@mockingbird/versions";
import type { Item, State } from "@mockingbird/wire";
import { adoptProject } from "../src/workspace/adopt.ts";
import { workspaceDb } from "../src/workspace/projects.ts";
import { Refuse, runs, sentence } from "../src/workspace/runs.ts";
import { cleanup, setup, until } from "./workspace-setup.ts";

/** Changes the workspace refused wrongly, or should have refused (#913, #922, #923, #958). */

const dirs: string[] = [];
const temp = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-refuse-")));
  dirs.push(d);
  return d;
};
afterEach(async () => {
  await cleanup();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const git = (dir: string, args: string[], stdin?: string) => {
  const r = Bun.spawnSync(["git", "-C", dir, ...args], {
    ...(stdin !== undefined && { stdin: Buffer.from(stdin) }),
  });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
  return r.stdout.toString().trim();
};

const ASKS: Script = () => [{ type: "question", id: "q", title: "Go on?", tool: "x", input: {} }];
const WORKS: Script = () =>
  Array.from({ length: 1000 }, (_, i) => ({ type: "text" as const, id: "t", delta: `${i} ` }));

/** The server's state, and a thread's row in it. */
async function live(o: { agents: Agent[] }) {
  const s = await setup(o);
  const headers = { authorization: `Bearer ${s.r.token}` };
  const state = async () =>
    (await (await fetch(`${s.base}/api/state`, { headers })).json()) as State;
  const row = async (id: string) =>
    (await state()).projects.flatMap((p) => p.threads).find((t) => t.id === id);
  const project = (await state()).projects[0]?.id ?? "";
  return { ...s, state, row, project };
}

for (const [what, agent] of [
  ["waits on a question", () => scripted(ASKS)],
  ["is working", () => scripted(WORKS, { delay: 10 })],
] as const) {
  test(`a thread whose agent ${what} isn't settled, nor its project archived (#913)`, async () => {
    const { call, thread, row, state, project } = await live({ agents: [agent()] });
    // A side chat holds its project as a thread in the list does.
    const chat = (await call(`/api/projects/${project}/threads`, { side: true })).json
      .thread as string;
    for (const id of [thread, chat]) {
      await call(`/api/threads/${id}/send`, { text: "go" });
      const busy = what === "is working" ? "running" : "waiting";
      await until(async () => (await row(id))?.[busy] === true);
      expect(await call(`/api/threads/${id}`, { title: "Other", archived: true })).toEqual({
        status: 409,
        json: { error: "Stop the agent before settling this thread." },
      });
      // Refused before anything changed, the title sent with it included.
      expect(await row(id)).toMatchObject({ title: "go", archived: false });
      expect(await call(`/api/projects/${project}`, { name: "Other", archived: true })).toEqual({
        status: 409,
        json: { error: "Stop the agent before archiving this project." },
      });
      expect((await state()).projects[0]).toMatchObject({ name: "Film", archived: false });
      // Stopped, it's settled like any other.
      await call(`/api/threads/${id}/stop`, {});
      await until(async () => (await row(id))?.running === false);
      expect((await call(`/api/threads/${id}`, { archived: true })).status).toBe(200);
    }
    expect((await call(`/api/projects/${project}`, { archived: true })).status).toBe(200);
  });
}

for (const what of ["thread", "project"] as const) {
  test(`a message waiting for a preview to stop isn't sent once its ${what} is put away (#913)`, async () => {
    const { call, thread, row, state, project, hand, engine } = await live({
      agents: [scripted()],
    });
    expect((await hand([{ op: "trim", id: "c1", to: 3 }])).status).toBe(200);
    await until(() => engine.asked.length === 1);
    const [draft] = engine.asked;
    if (!draft) throw new Error("no preview");
    let free = () => {};
    draft.gone = new Promise((r) => {
      free = r;
    });
    const sent = call(`/api/threads/${thread}/send`, { text: "go" });
    await until(() => draft.stopped);
    const at = what === "thread" ? `/api/threads/${thread}` : `/api/projects/${project}`;
    const put = call(at, { archived: true });
    await until(async () => {
      const [p] = (await state()).projects;
      return !!p?.archived || !!p?.threads.find((t) => t.id === thread)?.archived;
    });
    free();
    expect((await put).status).toBe(200);
    const no = await sent;
    expect(no.status).toBe(409);
    expect(no.json.error).toEndWith(`Bring the ${what} back first.`);
    expect(await row(thread)).toMatchObject({ running: false, title: "New thread 1" });
    // Brought back, it takes the message.
    expect((await call(at, { archived: false })).status).toBe(200);
    expect((await call(`/api/threads/${thread}/send`, { text: "go" })).status).toBe(200);
  });
}

test("a version older than the latest 200 can be gone back to, and one of another project can't (#922)", async () => {
  const { call, thread, dir, file } = await setup();
  edit(file, [{ op: "trim", id: "c1", to: 3 }]);
  saveVersion(dir);
  const old = versions(dir).at(-1)?.id;
  // 210 more versions of the same edit, made in one go: a save each would take a minute.
  const [tree, head, ref] = [
    git(dir, ["rev-parse", "HEAD^{tree}"]),
    git(dir, ["rev-parse", "HEAD"]),
    git(dir, ["symbolic-ref", "HEAD"]),
  ];
  let stream = "";
  for (let i = 0; i < 210; i++) {
    stream += `commit ${ref}\ncommitter mockingbird <mockingbird@localhost> ${1_800_000_000 + i} +0000\ndata 1\nx\n${i ? "" : `from ${head}\n`}M 040000 ${tree} \n\n`;
  }
  git(dir, ["fast-import", "--quiet"], stream);
  expect(versions(dir).some((v) => v.id === old)).toBe(false);
  expect(walk(dir).some((v) => v.id === old)).toBe(true);
  expect(await call(`/api/threads/${thread}/back`, { version: old })).toEqual({
    status: 200,
    json: {},
  });

  const other = temp();
  initProject(other);
  writeFileSync(join(other, "a.json"), "{}");
  saveVersion(other);
  expect((await call(`/api/threads/${thread}/back`, { version: walk(other)[0]?.id })).status).toBe(
    400,
  );
});

test("going back to where the project is, but for a file too big for a version, says so (#867)", async () => {
  const { call, thread, dir, video } = await setup();
  const at = (name: string) => join(dir, "videos", "Film", name);
  writeFileSync(at("title.html"), '<img src="logo.png">');
  writeFileSync(at("logo.png"), "1");
  edit(at("project.json"), [{ op: "add", type: "insert", path: "title.html", from: 0, to: 1 }]);
  saveVersion(dir);
  const old = walk(dir)[0]?.id;
  const six = Buffer.alloc(6 << 20, 1);
  writeFileSync(at("logo.png"), six);
  const back = await call(`/api/threads/${thread}/back`, { version: old });
  expect(back).toEqual({
    status: 400,
    json: { error: 'Already at that version, with "logo.png" as it is now.' },
  });
  expect(readFileSync(at("logo.png")).equals(six)).toBe(true);
  const [newest] = (await video()).versions;
  expect(newest?.title).toBe("A picture of video Film grew too big for a version");
  expect(newest?.changes.map((c) => [c.text, c.kind])).toEqual([
    ["A picture of video Film grew too big for a version", "changed"],
  ]);
});

test("a message that can't be saved leaves the thread free, and the next one is sent (#923)", async () => {
  const home = temp();
  const ws = workspaceDb(home);
  ws.addThread({
    id: "t",
    projectId: "p",
    name: "t",
    dir: home,
    title: "New thread 1",
    agent: "scripted",
  });
  const r = runs({
    ws,
    agents: [scripted()],
    servers: {},
    publish: () => {},
    changed: () => {},
    tell: () => {},
    heard: () => {},
  });
  const row = ws.thread("t");
  if (!row) throw new Error("no thread");
  const failing = (write: "changeThread" | "touchThread" | "putItem") =>
    spyOn(ws, write).mockImplementation(() => {
      throw Object.assign(new Error("database or disk is full"), { code: "SQLITE_FULL" });
    });
  // Each of the writes a send needs, failing as SQLite does on a full disk.
  for (const write of ["touchThread", "putItem"] as const) {
    const full = failing(write);
    expect(() => r.send(row, { text: "go" })).toThrow("full");
    full.mockRestore();
    expect(r.running("t")).toBe(false);
    expect(ws.items("t")).toEqual([]);
    // Nor does a message that wasn't sent name the thread.
    expect(ws.thread("t")?.title).toBe("New thread 1");
  }
  // A name that can't be saved doesn't hold up a message that was.
  const [full, logged] = [
    failing("changeThread"),
    spyOn(console, "error").mockImplementation(() => {}),
  ];
  r.send(row, { text: "go" });
  full.mockRestore();
  logged.mockRestore();
  // Two at the same moment still can't both start.
  expect(() => r.send(row, { text: "again" })).toThrow("still working");
  while (r.running("t")) await Bun.sleep(5);
  expect((ws.items("t") as Item[]).filter((i) => i.kind === "user").length).toBe(1);
  ws.close();
});

test("a locked workspace.db is said in plain words, and the next message is sent (#923)", async () => {
  const { call, home, thread } = await setup();
  const db = new Database(join(home, "workspace.db"));
  db.run("BEGIN IMMEDIATE");
  const logged = spyOn(console, "error").mockImplementation(() => {});
  const no = await call(`/api/threads/${thread}/send`, { text: "go" });
  logged.mockRestore();
  db.run("ROLLBACK");
  db.close();
  expect(no.status).toBe(400);
  expect(no.json.error).toStartWith("Something went wrong on this computer");
  expect((await call(`/api/threads/${thread}/send`, { text: "go" })).status).toBe(200);
}, 20_000);

test("a refusal is said whole, whatever name it quotes (#958)", async () => {
  const { call } = await setup();
  for (const name of ["Git course", "Merge", "Film two"]) {
    expect((await call("/api/projects", { name })).status).toBe(200);
    expect(await call("/api/projects", { name })).toEqual({
      status: 400,
      json: {
        error: `There's already a folder called ${name}. Pick another name, or open that folder.`,
      },
    });
  }
  const folder = join(temp(), "git branch");
  const add = async () => (await call("/api/projects", { folder })).json.error;
  expect(await add()).toBe(`${folder} isn't a folder.`);
  // A project inside it that isn't in the list: the versions package finds that one.
  mkdirSync(join(folder, "inner"), { recursive: true });
  initProject(join(folder, "inner"));
  const holds = `${folder} already has projects in it. Open one of them instead.`;
  expect(await add()).toBe(holds);
  // And one that is.
  expect((await call("/api/projects", { folder: join(folder, "inner") })).status).toBe(200);
  expect(await add()).toBe(holds);
});

test("the home folder is refused as a sentence for the user (#958)", () => {
  const ws = workspaceDb(temp());
  let error: unknown;
  try {
    adoptProject(ws, homedir());
  } catch (e) {
    error = e;
  }
  ws.close();
  expect(error).toBeInstanceOf(Refuse);
  expect(sentence(error)).toContain("holds more than one thing");
});

test("a going back refused for a linked folder names it, whatever it's called (#958)", async () => {
  const { call, thread, dir, file } = await setup();
  const video = join(dir, "videos", "git merge");
  edit(join(video, "project.json"), []);
  saveVersion(dir);
  const [had] = versions(dir);
  rmSync(video, { recursive: true });
  const outside = temp();
  symlinkSync(outside, video, "junction");
  edit(file, [{ op: "trim", id: "c1", to: 3 }]);
  saveVersion(dir);
  edit(file, [{ op: "trim", id: "c1", to: 4 }]);
  saveVersion(dir);
  const back = await call(`/api/threads/${thread}/back`, { version: had?.id });
  expect(back.status).toBe(400);
  expect(back.json.error).toStartWith(`That version can't be brought back: "videos/git merge" is`);
});

test("only what was written for the user is said as it is, and the rest is logged (#958)", () => {
  const logged = spyOn(console, "error").mockImplementation(() => {});
  try {
    expect(sentence(new Refuse(400, "git basics.mp4 is used."))).toBe("git basics.mp4 is used.");
    expect(logged).not.toHaveBeenCalled();
    expect(sentence(new Told("This edit couldn't be kept."))).toBe("This edit couldn't be kept.");
    const git = Object.assign(new Error('Executable not found in $PATH: "git"'), {
      code: "ENOENT",
    });
    expect(sentence(git)).toContain("mockingbird doctor");
    for (const error of [
      Object.assign(new Error("ENOSPC: no space left, write '/Users/me/a'"), { code: "ENOSPC" }),
      Object.assign(new Error("database is locked"), { code: "SQLITE_BUSY" }),
      new Error("ffprobe couldn't read /Users/me/a.mp4: moov atom not found"),
      new Error("fatal: not a git repository: /Users/me/x"),
      "a string",
    ]) {
      logged.mockClear();
      expect(sentence(error)).toStartWith("Something went wrong on this computer");
      expect(String(logged.mock.calls[0]?.[0])).toContain(
        error instanceof Error ? error.message : error,
      );
    }
  } finally {
    logged.mockRestore();
  }
});

test("an address that can't be read is refused in a plain sentence (#958)", async () => {
  const { call } = await setup();
  const logged = spyOn(console, "error").mockImplementation(() => {});
  const no = await call("/api/threads/%E0%A4%A/send", { text: "go" });
  logged.mockRestore();
  expect(no).toEqual({ status: 400, json: { error: "There's nothing at that address." } });
});

test("a grade whose LUT is gone is refused with no path (#958)", async () => {
  const { base, r } = await setup();
  const grade = encodeURIComponent(JSON.stringify({ lut: "nowhere" }));
  const logged = spyOn(console, "error").mockImplementation(() => {});
  const res = await fetch(`${base}/api/lut?grade=${grade}`, {
    headers: { authorization: `Bearer ${r.token}` },
  });
  logged.mockRestore();
  expect(res.status).toBe(422);
  const { error } = (await res.json()) as { error: string };
  expect(error).toBe(
    'The LUT "nowhere" isn\'t in your library. Ask the agent to import it again, or choose another.',
  );
});
