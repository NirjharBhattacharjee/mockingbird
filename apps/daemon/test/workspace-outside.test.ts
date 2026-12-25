import { afterEach, expect, test } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { scripted } from "@mockingbird/agents";
import { edit, load } from "@mockingbird/timeline";
import { saveVersion } from "@mockingbird/versions";
import type { ThreadVideo } from "@mockingbird/wire";
import { mcpTools } from "../src/mcp/tools.ts";
import { workspaceDb } from "../src/workspace/projects.ts";
import { type Running, startServer } from "../src/workspace/server.ts";
import { NO_PICTURE } from "./workspace-setup.ts";

/**
 * Footage that isn't in the thread's folder (#559): a file attached to a
 * message and cut from where it is, and a path an agent wrote through a
 * thread's folder. The owner's first real edit showed no picture in Review
 * for either.
 */

const dirs: string[] = [];
const servers: Running[] = [];
const temp = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-outside-")));
  dirs.push(d);
  return d;
};
afterEach(async () => {
  delete process.env.MOCKINGBIRD_THREAD;
  for (const s of servers.splice(0)) await s.stop();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const video = (file: string) => {
  const made = Bun.spawnSync(
    [
      ...["ffmpeg", "-nostdin", "-loglevel", "error", "-f", "lavfi"],
      ...["-i", "testsrc=duration=2:size=320x240:rate=25", "-pix_fmt", "yuv420p", file],
    ],
    { stdin: "ignore" },
  );
  expect(made.exitCode).toBe(0);
};

/** A project with `footage/a.mp4` and two threads of it. `footage` writes each source file. */
async function setup(footage: (file: string) => void = (f) => writeFileSync(f, "not a video")) {
  const home = temp();
  process.env.MOCKINGBIRD_PROJECTS = temp();
  const r = await startServer({ home, port: 0, agents: [scripted()] });
  servers.push(r);
  const base = `http://127.0.0.1:${r.port}`;
  const auth = { authorization: `Bearer ${r.token}` };
  const get = (path: string) => fetch(base + path, { headers: auth });
  const call = async (path: string, body: unknown) => {
    const res = await fetch(base + path, {
      method: "POST",
      headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  };
  const folder = join(temp(), "Film");
  mkdirSync(join(folder, "footage"), { recursive: true });
  footage(join(folder, "footage", "a.mp4"));
  const file = join(folder, "videos", "Film", "project.json");
  edit(file, [{ op: "add", type: "clip", path: "../../footage/a.mp4", from: 0, to: 1 }]);
  const project = (await call("/api/projects", { folder })).json.project as string;
  const db = workspaceDb(home);
  const thread = async () => {
    const id = (await call(`/api/projects/${project}/threads`, {})).json.thread as string;
    const dir = db.thread(id)?.dir ?? "";
    const seen = async () => (await (await get(`/api/threads/${id}/video`)).json()) as ThreadVideo;
    return { id, dir, mine: join(dir, "videos", "Film", "project.json"), seen };
  };
  const one = await thread();
  const two = await thread();
  db.close();
  // A file the user attached to a message: on their disk, in no project.
  const loose = join(temp(), "from the desktop.mp4");
  footage(loose);
  return { get, call, folder, file, one, two, loose };
}

const editTool = () => {
  const tool = mcpTools(
    async () => ({}),
    () => {},
  ).find((t) => t.name === "edit");
  if (!tool) throw new Error("no edit tool");
  return tool;
};

test("a clip cut from a file outside the thread has a still, and only by the server's own address", async () => {
  const { get, one, two, loose } = await setup();
  edit(one.mine, [{ op: "add", type: "clip", path: loose, from: 1, to: 2 }]);
  saveVersion(one.dir);
  const v = await one.seen();
  const still = v.timelines[0]?.clips[1]?.still ?? "";
  expect(still).toContain(`file=${encodeURIComponent(loose)}&t=1&k=`);
  expect(v.versions[0]?.changes[0]?.after).toBe(still);
  // The fake footage has no frame: that says the route took the address and ffmpeg found nothing.
  expect((await get(still)).status).toBe(NO_PICTURE);

  // The page can't ask for a file by itself: no signature, another file's, or another thread's.
  const bare = still.replace(/&k=.*/, "");
  expect((await get(bare)).status).toBe(400);
  const other = join(loose, "..", "other.mp4");
  writeFileSync(other, "someone else's");
  expect(
    (await get(still.replace(encodeURIComponent(loose), encodeURIComponent(other)))).status,
  ).toBe(400);
  expect((await get(`${bare}&k=${"0".repeat(64)}`)).status).toBe(400);
  expect((await get(still.replace(one.id, two.id))).status).toBe(400);
});

test.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  "the still of a file outside the thread is a picture",
  async () => {
    const { get, one, loose } = await setup(video);
    edit(one.mine, [{ op: "add", type: "clip", path: loose, from: 1, to: 2 }]);
    saveVersion(one.dir);
    const still = (await one.seen()).versions[0]?.changes[0]?.after ?? "";
    const res = await get(still);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
  },
  20_000,
);

test("in a thread, edit names footage from the project file, whatever path the agent gave", async () => {
  const { folder, one, loose } = await setup();
  process.env.MOCKINGBIRD_THREAD = one.dir;
  await editTool().run({
    project: one.mine,
    ops: [
      // Through the thread's own folder, and to where its link leads in the project's folder.
      { op: "add", type: "clip", path: join(one.dir, "footage", "a.mp4"), from: 0, to: 1 },
      { op: "add", type: "clip", path: join(folder, "footage", "a.mp4"), from: 1, to: 2 },
      // From the thread's folder, as the agent lists it: render reads from the project file's.
      { op: "add", type: "clip", path: "footage/a.mp4", from: 0, to: 1 },
      // A file that's in neither stays where the user has it.
      { op: "add", type: "clip", path: loose, from: 0, to: 1 },
    ],
  });
  expect(load(one.mine).project.clips.map((c) => c.path)).toEqual([
    "../../footage/a.mp4",
    "../../footage/a.mp4",
    "../../footage/a.mp4",
    "../../footage/a.mp4",
    loose,
  ]);
});

test("a path saved through another thread's folder is mended by the next edit, and has a still until then", async () => {
  const { one, two } = await setup();
  // What an older engine left: thread two's project file names footage through thread one.
  const through = join(one.dir, "footage", "a.mp4");
  edit(two.mine, [{ op: "set", id: "c1", path: through }]);
  saveVersion(two.dir);
  expect((await two.seen()).timelines[0]?.clips[0]?.still).toContain("&k=");

  process.env.MOCKINGBIRD_THREAD = two.dir;
  await editTool().run({ project: two.mine, ops: [{ op: "trim", id: "c1", to: 0.5 }] });
  expect(load(two.mine).project.clips[0]).toMatchObject({ path: "../../footage/a.mp4", to: 0.5 });
  expect((await two.seen()).timelines[0]?.clips[0]?.still).toBe(
    `/api/threads/${two.id}/still?file=footage%2Fa.mp4&t=0`,
  );
});

test("another thread's own file of the same name keeps its path, and a folder that can't be read costs only its still", async () => {
  const { one, two } = await setup();
  // Each thread made its own title.mp4: the same name, two different files.
  for (const [t, said] of [
    [one, "one's title"],
    [two, "two's title"],
  ] as const) {
    writeFileSync(join(t.dir, "videos", "Film", "title.mp4"), said);
    // And each has its own copy of one file, as a file the versions hold is in every thread.
    writeFileSync(join(t.dir, "videos", "Film", "card.png"), "the same card");
  }
  const theirs = join(one.dir, "videos", "Film", "title.mp4");
  process.env.MOCKINGBIRD_THREAD = two.dir;
  await editTool().run({
    project: two.mine,
    ops: [
      { op: "add", type: "clip", path: theirs, from: 0, to: 1 },
      { op: "add", type: "clip", path: join(theirs, "..", "card.png"), from: 0, to: 1 },
    ],
  });
  expect(
    load(two.mine)
      .project.clips.slice(1)
      .map((c) => c.path),
  ).toEqual([theirs, "card.png"]);

  if (process.platform === "win32" || process.getuid?.() === 0) return;
  // The folder that file is in is closed to mockingbird: the video still comes, without its still.
  saveVersion(two.dir);
  chmodSync(join(one.dir, "videos", "Film"), 0o000);
  try {
    const seen = await two.seen();
    expect(seen.timelines[0]?.clips.map((c) => !!c.still)).toEqual([true, false, true]);
  } finally {
    chmodSync(join(one.dir, "videos", "Film"), 0o755);
  }
});

test("a project file named through a link gets a short path, and a source with fixed words too, its fixes with it (#608)", async () => {
  const { one, two } = await setup();
  process.env.MOCKINGBIRD_THREAD = one.dir;
  // The same project file by another spelling: a link to the folder the thread is in.
  const link = join(temp(), "by a link");
  symlinkSync(join(one.dir, ".."), link, "junction");
  const spelled = join(link, basename(one.dir), "videos", "Film", "project.json");
  await editTool().run({
    project: spelled,
    ops: [{ op: "add", type: "clip", path: join(one.dir, "footage", "a.mp4"), from: 0, to: 1 }],
  });
  expect(load(one.mine).project.clips[1]?.path).toBe("../../footage/a.mp4");

  // An older project: a source named through thread one, with a word fixed on that path.
  const through = join(one.dir, "footage", "a.mp4");
  edit(two.mine, [{ op: "set", id: "c1", path: through }]);
  const was = JSON.parse(readFileSync(two.mine, "utf8"));
  writeFileSync(
    two.mine,
    JSON.stringify({ ...was, words: [{ path: through, at: 0.2, word: "Gemini" }] }),
  );
  process.env.MOCKINGBIRD_THREAD = two.dir;
  await editTool().run({ project: two.mine, ops: [{ op: "trim", id: "c1", to: 0.5 }] });
  const now = load(two.mine).project;
  expect(now.clips[0]).toMatchObject({ path: "../../footage/a.mp4", to: 0.5 });
  expect(now.words).toEqual([{ path: "../../footage/a.mp4", at: 0.2, word: "Gemini" }]);
});
