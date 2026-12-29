import { afterEach, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scripted } from "@mockingbird/agents";
import { edit, load } from "@mockingbird/timeline";
import { saveVersion } from "@mockingbird/versions";
import type { Stays, ThreadVideo } from "@mockingbird/wire";
import { workspaceDb } from "../src/workspace/projects.ts";
import { type Running, startServer } from "../src/workspace/server.ts";

/** What the page is told keeping would change, with two threads each making a video (#987). */

const dirs: string[] = [];
const servers: Running[] = [];
const temp = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-keep-")));
  dirs.push(d);
  return d;
};
afterEach(async () => {
  for (const s of servers.splice(0)) await s.stop();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const film = (dir: string, name: string) => join(dir, "videos", name, "project.json");
const clip = { op: "add", type: "clip", path: "../../footage/a.mp4", from: 0, to: 2 };

const graphic = (root: string, file: string) => join(root, "videos", "One", file);

/** A project with a video, Film, on a server, and two threads that have each made one of their own, One and Two. */
async function shots() {
  const home = temp();
  process.env.MOCKINGBIRD_PROJECTS = temp();
  const r = await startServer({ home, port: 0, agents: [scripted()] });
  servers.push(r);
  const headers = { authorization: `Bearer ${r.token}`, "content-type": "application/json" };
  const at = (path: string) => `http://127.0.0.1:${r.port}${path}`;
  const post = async (path: string, body: object) => {
    const res = await fetch(at(path), { method: "POST", headers, body: JSON.stringify(body) });
    expect([res.status, res.ok ? "" : await res.text()]).toEqual([200, ""]);
    return (await res.json()) as Record<string, string>;
  };
  const folder = join(temp(), "Shots");
  mkdirSync(join(folder, "footage"), { recursive: true });
  writeFileSync(join(folder, "footage", "a.mp4"), "not really a video");
  edit(film(folder, "Film"), [clip]);
  const { project } = await post("/api/projects", { folder });
  const make = async (name: string) => {
    const { thread = "" } = await post(`/api/projects/${project}/threads`, {});
    const db = workspaceDb(home);
    const dir = db.thread(thread)?.dir ?? "";
    db.close();
    return { id: thread, dir, name };
  };
  const threads = [await make("One"), await make("Two")] as const;
  for (const t of threads) {
    edit(film(t.dir, t.name), [clip]);
  }
  // A graphic made by a program of the agent's own, its source beside it (#986, #988).
  writeFileSync(graphic(threads[0].dir, "planet.mov"), "not really a video either");
  writeFileSync(graphic(threads[0].dir, "planet.cpp"), "int main() {}");
  const insert = { op: "add", type: "insert", path: "planet.mov", from: 0, to: 1 };
  edit(film(threads[0].dir, "One"), [insert]);
  for (const t of threads) saveVersion(t.dir);
  const video = async (id: string) =>
    (await (await fetch(at(`/api/threads/${id}/video`), { headers })).json()) as ThreadVideo;
  const [one, two] = threads;
  return { at, headers, post, video, folder, make, one, two };
}

test("the second thread's keep lists its own video alone, and the project gets both", async () => {
  const { at, headers, post, video, folder, one, two } = await shots();
  await post(`/api/threads/${one.id}/keep`, {});
  const v = await video(two.id);
  expect(v.canKeep).toBe(true);
  expect(v.replaces).toBeUndefined(); // nothing of the first thread's goes
  expect(v.against?.map((c) => c.text)).toEqual([
    "In Two: Clip 1 added at 0:00.0 (a.mp4, 0s to 2s)",
  ]);
  await post(`/api/threads/${two.id}/keep`, {});
  for (const name of ["Film", "One", "Two"]) {
    expect(load(film(folder, name)).project.clips.length).toBe(1);
  }
  expect((await video(one.id)).current).toBe(true);
  expect((await video(two.id)).current).toBe(true);
  for (const file of ["planet.mov", "planet.cpp"]) {
    expect(existsSync(graphic(folder, file))).toBe(true);
  }

  // The project's folder of a video becomes a link: both refusals say why, in the same words.
  edit(film(one.dir, "One"), [clip]);
  saveVersion(one.dir);
  const away = join(temp(), "One");
  renameSync(join(folder, "videos", "One"), away);
  symlinkSync(away, join(folder, "videos", "One"), "junction");
  const { canKeep, current, against, refused } = await video(one.id);
  expect([canKeep, current, against]).toEqual([false, undefined, undefined]);
  expect(refused).toContain('the folder "videos/One" in the project is a link to another folder');
  const no = await fetch(at(`/api/threads/${one.id}/keep`), {
    method: "POST",
    headers,
    body: "{}",
  });
  expect([no.status, await no.json()]).toEqual([409, { error: refused }]);
  // Put right on disk, where git has nothing new to say: the page is told at once.
  rmSync(join(folder, "videos", "One"));
  expect((await video(one.id)).canKeep).toBe(true);
}, 20_000);

test("the page is told what stays in a thread", async () => {
  const { at, headers, post, one } = await shots();
  await post(`/api/threads/${one.id}/keep`, {});

  // A big file made in a thread is named before a keep and a delete, a few of them at most (#1070).
  const stays = async (what: string) =>
    (await (
      await fetch(at(`/api/threads/${one.id}/stays?for=${what}`), { headers })
    ).json()) as Stays;
  expect(await stays("keep")).toEqual({ files: [] });
  const big = (n: number) => join(one.dir, "videos", "One", `scene ${n}.blend`);
  for (let n = 1; n <= 40; n++) {
    writeFileSync(big(n), "");
    truncateSync(big(n), (5 << 20) + n);
  }
  for (const what of ["keep", "delete"]) {
    const { files, more } = await stays(what);
    expect(files.length).toBe(5);
    expect(files[0]).toEqual({ name: "videos/One/scene 40.blend", bytes: (5 << 20) + 40 });
    expect(more).toBe(35);
  }
}, 20_000);

test("the page is told what a keep leaves, and which clip was made again", async () => {
  const { post, video, one, two } = await shots();
  await post(`/api/threads/${two.id}/keep`, {});

  // The second thread's video, changed by a third, stays when the second keeps another (#1048).
  edit(film(one.dir, "Two"), [clip, clip]);
  saveVersion(one.dir);
  await post(`/api/threads/${one.id}/keep`, {});
  edit(film(two.dir, "Film"), [clip]);
  saveVersion(two.dir);
  const left = await video(two.id);
  expect([left.canKeep, left.left, left.replaces]).toEqual([true, ["Two"], undefined]);
  expect(left.against?.map((c) => c.text).join()).not.toContain("In Two");

  // A clip made again under its name is all that changed, which git doesn't say: the page is told.
  const title = join(two.dir, "videos", "Film", "title.mp4");
  writeFileSync(title, "first");
  edit(film(two.dir, "Film"), [{ op: "add", type: "insert", path: "title.mp4", from: 0, to: 1 }]);
  saveVersion(two.dir);
  await post(`/api/threads/${two.id}/keep`, {});
  expect((await video(two.id)).current).toBe(true);
  writeFileSync(title, "second");
  const made = await video(two.id);
  expect([made.canKeep, made.current]).toEqual([true, undefined]);
  expect(made.against).toEqual([{ text: '"videos/Film/title.mp4" made again', kind: "changed" }]);
  await post(`/api/threads/${two.id}/keep`, {});
  expect((await video(two.id)).current).toBe(true);
  // 9 to 14 s on GitHub's Windows, and more on a slow one.
}, 60_000);

test("the page is told when a clip made again replaces another thread's (#1168)", async () => {
  const { post, video, folder, make } = await shots();
  // The project's edit names a clip nobody has made.
  edit(film(folder, "Film"), [{ op: "add", type: "insert", path: "title.mp4", from: 0, to: 1 }]);
  saveVersion(folder);
  const [three, four] = [await make("Three"), await make("Four")];
  for (const t of [three, four]) writeFileSync(join(t.dir, "videos", "Film", "title.mp4"), t.name);
  expect((await video(four.id)).against).toEqual([]);
  await post(`/api/threads/${three.id}/keep`, {});
  const text = '"videos/Film/title.mp4" made again';
  const { canKeep, against } = await video(four.id);
  expect([canKeep, against]).toEqual([
    true,
    [{ text: `${text}, in place of the one the project has now`, kind: "changed" }],
  ]);
  writeFileSync(join(three.dir, "videos", "Film", "title.mp4"), "Three's second");
  expect((await video(three.id)).against).toEqual([{ text, kind: "changed" }]);
}, 20_000);

test("a long clip is copied while the server answers, and a thread taken up meanwhile isn't kept (#1077)", async () => {
  const { at, headers, post, video, folder, one } = await shots();
  const clip = graphic(one.dir, "planet.mov");
  writeFileSync(clip, Buffer.alloc(3 << 20, "a"));
  // A disk that can't share the space.
  const { copyFileSync, read } = fs;
  const share = spyOn(fs, "copyFileSync").mockImplementation((from, to, mode) => {
    if (from === clip) throw new Error("ENOTSUP");
    copyFileSync(from, to, mode);
  });
  // The first read of the clip waits until the rest here is done.
  const [reached, go] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  const slow = spyOn(fs, "read").mockImplementation(((...a: Parameters<typeof read>) => {
    reached.resolve();
    void go.promise.then(() => read(...a));
  }) as never);
  const keep = () =>
    fetch(at(`/api/threads/${one.id}/keep`), { method: "POST", headers, body: "{}" });
  try {
    const kept = keep();
    await reached.promise;
    expect((await video(one.id)).canKeep).toBe(true);
    await post(`/api/threads/${one.id}/delete`, {});
    go.resolve();
    expect((await kept).status).not.toBe(200);
    expect(existsSync(graphic(folder, "planet.mov"))).toBe(false);
  } finally {
    go.resolve();
    slow.mockRestore();
    share.mockRestore();
  }
}, 20_000);

test("two keeps of a thread at once make one version (#1077)", async () => {
  const { at, headers, folder, one } = await shots();
  writeFileSync(graphic(one.dir, "planet.mov"), Buffer.alloc(3 << 20, "a"));
  const keep = () =>
    fetch(at(`/api/threads/${one.id}/keep`), { method: "POST", headers, body: "{}" });
  const both = await Promise.all([keep(), keep()]);
  expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(statSync(graphic(folder, "planet.mov")).size).toBe(3 << 20);
}, 20_000);
