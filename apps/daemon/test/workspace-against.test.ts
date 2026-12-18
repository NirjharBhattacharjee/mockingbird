import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Script, scripted } from "@mockingbird/agents";
import { edit } from "@mockingbird/timeline";
import { saveVersion } from "@mockingbird/versions";
import type { ThreadVideo } from "@mockingbird/wire";
import { workspaceDb } from "../src/workspace/projects.ts";
import { type Running, startServer } from "../src/workspace/server.ts";

/** The Review tab's What changed (#666): the changes from the video now to the thread's edit, each with its kind. */

const dirs: string[] = [];
const servers: Running[] = [];
const temp = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-against-")));
  dirs.push(d);
  return d;
};
afterEach(async () => {
  for (const s of servers.splice(0)) await s.stop();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** A server with a project holding one clip and a title, and a thread of it. */
async function setup(agent = scripted()) {
  const home = temp();
  process.env.MOCKINGBIRD_PROJECTS = temp();
  const r = await startServer({ home, port: 0, agents: [agent] });
  servers.push(r);
  const base = `http://127.0.0.1:${r.port}`;
  const auth = { authorization: `Bearer ${r.token}`, "content-type": "application/json" };
  const post = async (path: string, body: unknown) =>
    (await (
      await fetch(base + path, { method: "POST", headers: auth, body: JSON.stringify(body) })
    ).json()) as Record<string, string>;
  const folder = join(temp(), "Film");
  mkdirSync(join(folder, "footage"), { recursive: true });
  writeFileSync(join(folder, "footage", "a.mp4"), "not really a video");
  const clip = { op: "add", type: "clip", path: "../../footage/a.mp4" } as const;
  edit(join(folder, "videos", "Film", "project.json"), [
    { ...clip, from: 0, to: 2 },
    { op: "add", type: "text", text: "Old title", from: 0, to: 1 },
  ]);
  const { project } = await post("/api/projects", { folder });
  const thread = (await post(`/api/projects/${project}/threads`, {})).thread ?? "";
  const db = workspaceDb(home);
  const dir = db.thread(thread)?.dir ?? "";
  db.close();
  const video = async () =>
    (await (
      await fetch(`${base}/api/threads/${thread}/video`, { headers: auth })
    ).json()) as ThreadVideo;
  const mine = join(dir, "videos", "Film", "project.json");
  return { post, video, dir, mine, thread, clip };
}

test("against says what keeping changes in the video, marked added, removed or changed", async () => {
  const { post, video, dir, mine, thread, clip } = await setup();

  // Nothing of its own yet: keeping changes nothing.
  expect((await video()).against).toBeUndefined();

  // Three versions: a clip added, the title removed, the first clip trimmed.
  edit(mine, [{ ...clip, from: 1, to: 2 }]);
  saveVersion(dir);
  edit(mine, [{ op: "remove", id: "t1" }]);
  saveVersion(dir);
  edit(mine, [{ op: "trim", id: "c1", to: 1.5 }]);
  saveVersion(dir);

  const v = await video();
  expect(v.versions.length).toBe(4);
  // All three against the video now, whichever version made them.
  expect(v.against?.map((c) => [c.kind, c.text.split(" ").slice(0, 3).join(" ")])).toEqual([
    ["changed", "Clip 1 (a.mp4)"],
    ["added", "Clip 2 added"],
    ["removed", 'Text "Old title"'],
  ]);
  // Each with its pictures, as a version's changes have.
  expect(v.against?.[1]?.after).toBe(`/api/threads/${thread}/still?file=footage%2Fa.mp4&t=1`);
  // A version's changes carry their kind too.
  expect(v.versions[0]?.changes.map((c) => c.kind)).toEqual(["changed"]);

  // Unsaved work: keeping saves it first, so nothing is said yet.
  edit(mine, [{ op: "trim", id: "c1", to: 1 }]);
  expect((await video()).against).toEqual([]);
  saveVersion(dir);

  // Kept, the video is the thread's edit: nothing differs.
  await post(`/api/threads/${thread}/keep`, {});
  expect((await video()).against).toBeUndefined();
}, 20_000);

test("a file a thread adds or removes is marked added or removed, not changed (#686)", async () => {
  const { video, dir } = await setup();
  const readme = join(dir, "videos", "Film", "theme.css");
  saveVersion(dir);
  writeFileSync(readme, "notes");
  saveVersion(dir);
  const first = await video();
  const added = first.versions[0]?.changes;
  expect(first.against?.map((c) => c.kind)).toEqual(["added"]);
  expect(added?.map((c) => [c.text, c.kind])).toEqual([["A style of video Film added", "added"]]);
  rmSync(readme);
  saveVersion(dir);
  const v = await video();
  expect(v.versions[0]?.changes.map((c) => [c.text, c.kind])).toEqual([
    ["A style of video Film removed", "removed"],
  ]);
});

test("while the agent works, unsaved changes say pending, not nothing differs (#686)", async () => {
  const long: Script = () =>
    Array.from({ length: 80 }, (_, i) => ({ type: "text" as const, id: "t", delta: `${i} ` }));
  const { post, video, mine, thread } = await setup(scripted(long, { delay: 10 }));
  // A turn with nothing unsaved: no comparison pending.
  await post(`/api/threads/${thread}/send`, { text: "go" });
  const quiet = await video();
  expect(quiet.pending).toBeUndefined();
  expect(quiet.unsaved).toBeUndefined();
  // Work the turn hasn't saved: withheld, and said to be pending.
  edit(mine, [{ op: "trim", id: "c1", to: 1 }]);
  const busy = await video();
  expect(busy).toMatchObject({ pending: true, against: [] });
  expect(busy.unsaved).toBeUndefined();
  await post(`/api/threads/${thread}/stop`, {});
  let after = await video();
  for (let i = 0; i < 200 && after.pending; i++) {
    await Bun.sleep(10);
    after = await video();
  }
  expect(after.pending).toBeUndefined();
  // Saved by the turn's end, or left unsaved: either way it's no longer pending.
  expect(after.unsaved === true || (after.against?.length ?? 0) > 0).toBe(true);
}, 20_000);
