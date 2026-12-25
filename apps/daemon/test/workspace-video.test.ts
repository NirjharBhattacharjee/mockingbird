import { afterEach, expect, spyOn, test } from "bun:test";
import {
  constants,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import * as fsp from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Agent, type Script, scripted } from "@mockingbird/agents";
import { edit, load } from "@mockingbird/timeline";
import { saveVersion, versions } from "@mockingbird/versions";
import type { Library, State, ThreadVideo } from "@mockingbird/wire";
import { mcpTools } from "../src/mcp/tools.ts";
import { workspaceDb } from "../src/workspace/projects.ts";
import { copiesDone } from "../src/workspace/renders.ts";
import { type Running, startServer } from "../src/workspace/server.ts";
import { NO_PICTURE } from "./workspace-setup.ts";

const dirs: string[] = [];
const servers: Running[] = [];
const temp = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-video-")));
  dirs.push(d);
  return d;
};
afterEach(async () => {
  delete process.env.MOCKINGBIRD_THREAD;
  for (const s of servers.splice(0)) await s.stop();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const CLIP = "../../footage/a.mp4";

/**
 * A server with a project whose one clip is under `footage/`, and a thread
 * of it. `footage` writes the clip; a fake one has any bytes.
 */
async function setup(o: { agents?: Agent[]; footage?: (file: string) => void } = {}) {
  const home = temp();
  process.env.MOCKINGBIRD_PROJECTS = temp();
  const r = await startServer({ home, port: 0, agents: o.agents ?? [scripted()] });
  servers.push(r);
  const base = `http://127.0.0.1:${r.port}`;
  const get = (path: string, headers: Record<string, string> = {}) =>
    fetch(base + path, { headers: { authorization: `Bearer ${r.token}`, ...headers } });
  const call = async (path: string, body: unknown) => {
    const res = await fetch(base + path, {
      method: "POST",
      headers: { authorization: `Bearer ${r.token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  };
  const folder = join(temp(), "Film");
  mkdirSync(join(folder, "footage"), { recursive: true });
  (o.footage ?? ((f) => writeFileSync(f, "not really a video")))(join(folder, "footage", "a.mp4"));
  const file = join(folder, "videos", "Film", "project.json");
  edit(file, [{ op: "add", type: "clip", path: CLIP, from: 0, to: 2 }]);
  const project = (await call("/api/projects", { folder })).json.project as string;
  const thread = (await call(`/api/projects/${project}/threads`, {})).json.thread as string;
  const db = workspaceDb(home);
  const dir = db.thread(thread)?.dir ?? "";
  db.close();
  const video = async () =>
    (await (await get(`/api/threads/${thread}/video`)).json()) as ThreadVideo;
  return { r, home, base, get, call, folder, file, thread, dir, video };
}

test("the video side lists versions with what changed, the timeline, and whether to keep", async () => {
  const { get, call, file, thread, dir, video } = await setup();
  const mine = join(dir, "videos", "Film", "project.json");
  expect((await video()).canKeep).toBe(false);
  edit(mine, [
    { op: "add", type: "clip", path: CLIP, from: 1, to: 2 },
    {
      op: "add",
      type: "text",
      text: "A title that is longer than forty characters, by far",
      from: 0.5,
      to: 1,
    },
  ]);
  saveVersion(dir);

  const v = await video();
  expect(v.canKeep).toBe(true);
  expect(v.versions.map((x) => x.title)).toEqual([
    "Clip added, text added",
    "Added to mockingbird",
  ]);
  const added = v.versions[0]?.changes[0];
  expect(added?.text).toStartWith("Clip 2 added at 0:02.0");
  expect(added?.after).toBe(`/api/threads/${thread}/still?file=footage%2Fa.mp4&t=1`);
  const [timeline] = v.timelines;
  expect(timeline?.name).toBe("Film");
  expect(timeline?.length).toBe(3);
  expect(timeline?.clips.map((c) => [c.start, c.length, c.label])).toEqual([
    [0, 2, "a"],
    [2, 1, "a"],
  ]);
  expect(timeline?.clips[0]?.still).toBe(`/api/threads/${thread}/still?file=footage%2Fa.mp4&t=0`);
  expect(timeline?.texts[0]).toMatchObject({ start: 0.5, length: 0.5 });
  expect(timeline?.texts[0]?.label.length).toBe(40);
  expect(timeline?.captions).toBe(false);
  // Footage ffprobe can't read has no frame rate, and the page steps 1/30 s (#569).
  expect(timeline?.fps).toBeUndefined();

  // Keeping makes the project folder's edit the thread's, as a version of its own.
  expect((await call(`/api/threads/${thread}/keep`, {})).status).toBe(200);
  expect(load(file).project.clips.length).toBe(2);
  expect((await video()).canKeep).toBe(false);

  // Going back restores the earlier edit in the thread, as one more version.
  const first = v.versions[1]?.id;
  expect((await call(`/api/threads/${thread}/back`, { version: first })).status).toBe(200);
  expect(load(mine).project.clips.length).toBe(1);
  const after = await video();
  expect(after.versions.length).toBe(3);
  expect(after.versions[0]?.title).toStartWith("Went back to");
  expect(after.canKeep).toBe(true);
  const bad = await call(`/api/threads/${thread}/back`, { version: "abcdef12" });
  expect(bad.status).toBe(400);
  expect(bad.json.error).toBe("That version isn't one of this thread's. Reload the page.");
  // A still of a file ffmpeg can't read is no picture.
  const still = await get(`/api/threads/${thread}/still?file=footage%2Fa.mp4&t=0`);
  expect(still.status).toBe(NO_PICTURE);
}, 20_000);

test("a fixed word's version shows the frame it's said on, before and after (#408)", async () => {
  const { thread, dir, video } = await setup();
  const heard = () => [{ word: " hi", start: 0.5, end: 0.9 }];
  const mine = join(dir, "videos", "Film", "project.json");
  edit(mine, [{ op: "fix_word", text: "hi", word: "high" }], heard);
  saveVersion(dir);
  const still = `/api/threads/${thread}/still?file=footage%2Fa.mp4&t=0.5`;
  expect((await video()).versions[0]?.changes).toMatchObject([
    { text: 'A word in the captions now reads "high"', before: still, after: still },
  ]);
}, 20_000);

test("keeping over another thread's kept edit says what it replaces, and how (#421)", async () => {
  const { call, file, folder, home, thread: a, dir, video } = await setup();
  const edited = (d: string, ops: Parameters<typeof edit>[1]) => {
    edit(join(d, "videos", "Film", "project.json"), ops);
    saveVersion(d);
  };
  // A builds an edit and keeps it.
  edited(dir, [{ op: "add", type: "text", text: "A", from: 0, to: 1 }]);
  expect((await video()).replaces).toBeUndefined();
  expect((await call(`/api/threads/${a}/keep`, {})).status).toBe(200);
  expect((await video()).current).toBe(true);
  // C starts from A's kept edit, changes the title, and keeps it.
  const project = (await call("/api/projects", { folder })).json.project as string;
  const c = (await call(`/api/projects/${project}/threads`, {})).json.thread as string;
  const store = workspaceDb(home);
  const cDir = store.thread(c)?.dir ?? "";
  store.close();
  // Refused in words, not logged as a crash.
  const logged = spyOn(console, "error");
  const refused = await call(`/api/threads/${c}/keep`, {});
  expect(refused.status).toBe(409);
  expect(refused.json.error).toBe("This thread has no edit of its own to keep.");
  expect(logged).not.toHaveBeenCalled();
  logged.mockRestore();
  edited(cDir, [{ op: "set", id: "t1", text: "C" }]);
  expect((await call(`/api/threads/${c}/keep`, {})).status).toBe(200);
  expect(load(file).project.texts[0]?.text).toBe("C");
  // Back in A: the video is C's now, and A says so before keeping over it.
  edit(join(dir, "videos", "Film", "project.json"), [{ op: "set", id: "t1", text: "A2" }]);
  // Unsaved, A's last version isn't what keeping saves: the version is named, with no changes.
  const dirty = await video();
  expect(dirty.replaces?.title).toStartWith("Kept: ");
  expect(dirty.replaces?.changes).toEqual([]);
  saveVersion(dir);
  const v = await video();
  expect(v.canKeep).toBe(true);
  expect(v.current).toBeUndefined();
  expect(v.replaces?.title).toStartWith("Kept: ");
  expect(v.replaces?.changes.map((x) => x.text)).toEqual(['Text "C" at 0:00.0 now reads "A2"']);
  expect((await call(`/api/threads/${a}/keep`, {})).status).toBe(200);
  expect(load(file).project.texts[0]?.text).toBe("A2");
  expect((await video()).current).toBe(true);
  const again = await call(`/api/threads/${a}/keep`, {});
  expect(again.status).toBe(409);
  expect(again.json.error).toBe("This thread's edit is the video's current one.");
}, 20_000);

test("each render says which video it's of", async () => {
  const { dir, video } = await setup();
  const at = join(dir, "videos", "Film");
  // A second project file in the folder is a video of its own, named after both.
  writeFileSync(join(at, "alt.json"), readFileSync(join(at, "project.json")));
  const names = ["project-draft-1.mp4", "alt-draft-1.mp4", "final.mp4", "../../loose.mp4"];
  for (const n of names) writeFileSync(join(at, n), "\0\0\0\x0cftypdraf\0\0\0\x08moov");
  const { outputs } = await video();
  expect(Object.fromEntries(outputs.map((o) => [o.name, o.video]))).toEqual({
    "videos/Film/project-draft-1.mp4": "Film",
    "videos/Film/alt-draft-1.mp4": "Film (alt)",
    // Named after neither, in a folder of two videos, and one in no video's folder: nobody's.
    "videos/Film/final.mp4": undefined,
    "loose.mp4": undefined,
  });
});

test("a look board is called one, and only a full render is final (#420)", async () => {
  const { dir, video } = await setup();
  const at = join(dir, "videos", "Film");
  const names = ["look-board-1.mp4", "project-render-1.mp4", "project-draft-1.mp4", "cut.mp4"];
  for (const n of names) writeFileSync(join(at, n), "\0\0\0\x0cftypdraf\0\0\0\x08moov");
  const said = (await video()).outputs.map((o) => [o.name, o.video, o.draft, o.board, o.final]);
  expect(said.sort()).toEqual([
    ["videos/Film/cut.mp4", "Film", false, undefined, undefined],
    // A board is of no video's timeline, so nothing on it can be picked.
    ["videos/Film/look-board-1.mp4", undefined, false, true, undefined],
    ["videos/Film/project-draft-1.mp4", "Film", true, undefined, undefined],
    ["videos/Film/project-render-1.mp4", "Film", false, undefined, true],
  ]);
});

/** The engine's render tool, as the agent in the thread at `dir` calls it (#397). */
function agentRender(dir: string) {
  process.env.MOCKINGBIRD_THREAD = dir;
  const render = mcpTools(
    async () => ({}),
    () => {},
  ).find((t) => t.name === "render");
  return async (a: Record<string, unknown>) => render?.run(a);
}

test("in a thread, render refuses what the page wouldn't show, before any work", async () => {
  const { dir, folder, file } = await setup();
  const render = agentRender(dir);
  const clips = [{ from: 0, to: 1 }];
  // Footage on its own, through the thread's link or where it really is: the timeline never has it.
  for (const path of [join(dir, "footage", "a.mp4"), join(folder, "footage", "a.mp4")]) {
    await expect(render({ path, clips })).rejects.toThrow(/videos[\\/]<name>[\\/]project\.json/);
  }
  // The project folder's own project file isn't this conversation's.
  await expect(render({ project: file })).rejects.toThrow(/only sees renders of its project/);
  // Nor is a render put in the library through the thread's link.
  const mine = join(dir, "videos", "Film", "project.json");
  await expect(render({ project: mine, out: join(dir, "footage", "cut.mp4") })).rejects.toThrow(
    /Leave out `out`/,
  );
  expect(readdirSync(join(folder, "footage"))).toEqual(["a.mp4"]);
});

test("in a thread, edit refuses the project's own file and saves no version (#400)", async () => {
  const { dir, folder, file } = await setup();
  process.env.MOCKINGBIRD_THREAD = dir;
  const edit = mcpTools(
    async () => ({}),
    () => {},
  ).find((t) => t.name === "edit");
  const was = readFileSync(file, "utf8");
  const saved = versions(folder).length;
  const ops = [{ op: "add", type: "clip", path: join(folder, "footage", "a.mp4"), from: 0, to: 1 }];
  // With ops or without: reading would make the file if it weren't there.
  for (const a of [{ project: file, ops }, { project: file }]) {
    await expect(edit?.run(a)).rejects.toThrow(/the project's own copy.*leave it as it is/);
  }
  expect(readFileSync(file, "utf8")).toBe(was);
  expect(versions(folder).length).toBe(saved);
  // The thread's copy, named in the refusal, takes the same edit.
  await edit?.run({ project: join(dir, "videos", "Film", "project.json"), ops });
  expect(readFileSync(file, "utf8")).toBe(was);
});

test("in a thread, transcribe won't keep a language on the project's own file (#400)", async () => {
  const { dir, file } = await setup();
  process.env.MOCKINGBIRD_THREAD = dir;
  const transcribe = mcpTools(
    async () => ({}),
    () => {},
  ).find((t) => t.name === "transcribe");
  const was = readFileSync(file, "utf8");
  await expect(transcribe?.run({ project: file, language: "de" })).rejects.toThrow(
    /the project's own copy.*leave it as it is/,
  );
  expect(readFileSync(file, "utf8")).toBe(was);
});

test("in a thread, transcribe still reads the project's own file when it saves nothing", async () => {
  const { dir, file } = await setup();
  process.env.MOCKINGBIRD_THREAD = dir;
  const transcribe = mcpTools(
    async () => ({}),
    () => {},
  ).find((t) => t.name === "transcribe");
  const was = readFileSync(file, "utf8");
  // The fake footage can't be heard, so it fails, but not because the file is the project's.
  const said = await Promise.resolve(transcribe?.run({ project: file })).then(
    () => "",
    (e: Error) => e.message,
  );
  expect(said).not.toMatch(/the project's own copy/);
  expect(readFileSync(file, "utf8")).toBe(was);
});

test.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  "the agent's render of the thread's project is the video the page shows",
  async () => {
    const { dir, folder, video } = await setup({
      footage: (f) => {
        const made = Bun.spawnSync(
          [
            ...["ffmpeg", "-nostdin", "-loglevel", "error", "-f", "lavfi"],
            ...["-i", "testsrc=duration=3:size=320x240:rate=25", "-f", "lavfi"],
            ...["-i", "sine=frequency=440:duration=3", "-shortest", "-pix_fmt", "yuv420p", f],
          ],
          { stdin: "ignore" },
        );
        expect(made.exitCode).toBe(0);
      },
    });
    const render = agentRender(dir);
    // What a real agent did (#397): the footage on its own, which landed in the library.
    await expect(
      render({ path: join(dir, "footage", "a.mp4"), clips: [{ from: 0, to: 2 }] }),
    ).rejects.toThrow(/project/);
    expect((await video()).outputs).toEqual([]);
    await render({ project: join(dir, "videos", "Film", "project.json") });
    const { outputs, timelines } = await video();
    expect(outputs.map((o) => [o.name, o.video, o.draft, o.stale])).toEqual([
      ["videos/Film/project-render-1.mp4", "Film", false, undefined],
    ]);
    expect(timelines[0]?.clips.length).toBe(1);
    expect(timelines[0]?.fps).toBe(25);
    expect(readdirSync(join(folder, "footage"))).toEqual(["a.mp4"]);
  },
  60_000,
);

test("renders are served whole or in part, and nothing else is", async () => {
  const { r, base, get, thread, dir, video } = await setup();
  const at = join(dir, "videos", "Film");
  // The least an MP4 can be and still be finished: a moov box after its first one.
  const mp4 = (fill: string) => `\0\0\0\x0c${fill}\0\0\0\x08moov`;
  writeFileSync(join(at, "project-draft-1.mp4"), mp4("ftypdraf"));
  await Bun.sleep(10);
  writeFileSync(join(at, "project-render-1.mp4"), mp4("ftyprend"));
  // A name render has claimed, a render still being written, and a source the
  // project plays (a hard link on Windows, so a plain file) aren't renders.
  writeFileSync(join(at, "project-draft-2.mp4"), "");
  writeFileSync(join(at, "project-draft-3.mp4"), "\0\0\0\x0cftypdraf\0\0\0\0mdat....");
  writeFileSync(join(at, "b-roll.mp4"), mp4("ftypsrc "));
  edit(join(at, "project.json"), [
    { op: "add", type: "insert", path: "b-roll.mp4", from: 0, to: 1 },
  ]);
  const { outputs } = await video();
  expect(outputs.map((o) => [o.name, o.draft, o.bytes])).toEqual([
    ["videos/Film/project-render-1.mp4", false, 20],
    ["videos/Film/project-draft-1.mp4", true, 20],
  ]);
  expect(outputs[0]?.url).toBe(
    `/api/threads/${thread}/output?name=videos%2FFilm%2Fproject-render-1.mp4&v=${outputs[0]?.at}`,
  );

  const whole = await get(outputs[1]?.url ?? "");
  expect(whole.status).toBe(200);
  expect(whole.headers.get("content-type")).toBe("video/mp4");
  expect(whole.headers.get("accept-ranges")).toBe("bytes");
  expect(await whole.text()).toBe(mp4("ftypdraf"));
  const part = await get(outputs[1]?.url ?? "", { range: "bytes=4-7" });
  expect(part.status).toBe(206);
  expect(part.headers.get("content-range")).toBe("bytes 4-7/20");
  expect(await part.text()).toBe("ftyp");
  expect((await get(outputs[1]?.url ?? "", { range: "bytes=20-" })).status).toBe(416);

  const out = (name: string) =>
    get(`/api/threads/${thread}/output?name=${encodeURIComponent(name)}`);
  expect((await out("../x.mp4")).status).toBe(400);
  expect((await out(join(at, "project-draft-1.mp4"))).status).toBe(400);
  expect((await out("footage/a.mp4")).status).toBe(404); // the library's, not a render
  const still = (file: string) =>
    get(`/api/threads/${thread}/still?file=${encodeURIComponent(file)}&t=0`);
  expect((await still("../Film/footage/a.mp4")).status).toBe(400);
  expect((await still(join(dir, "footage", "a.mp4"))).status).toBe(400);
  expect((await still("footage/none.mp4")).status).toBe(410); // gone, which the page says (#909)
  // A link in the thread's folder to a file outside it and its project isn't followed.
  const elsewhere = join(temp(), "private.mp4");
  writeFileSync(elsewhere, "someone else's");
  symlinkSync(elsewhere, join(at, "linked.mp4"));
  expect((await still("videos/Film/linked.mp4")).status).toBe(400);
  expect((await get(`/api/threads/${thread}/still?file=footage%2Fa.mp4&w=5000`)).status).toBe(400);

  // Without the token none of it answers, so another site's <img> or <video> gets nothing.
  for (const path of [
    `/api/threads/${thread}/video`,
    `/api/threads/${thread}/still?file=footage%2Fa.mp4&t=0`,
    outputs[0]?.url ?? "",
  ]) {
    expect((await fetch(base + path)).status).toBe(403);
  }
  for (const path of ["back", "keep"]) {
    const res = await fetch(`${base}/api/threads/${thread}/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    expect(res.status).toBe(403);
  }
  expect(r.port).toBeGreaterThan(0);
});

test("going back and keeping wait for the agent to finish", async () => {
  const long: Script = () =>
    Array.from({ length: 50 }, (_, i) => ({ type: "text" as const, id: "t", delta: `${i} ` }));
  const { get, call, thread, video } = await setup({ agents: [scripted(long, { delay: 10 })] });
  const [version] = (await video()).versions;
  await call(`/api/threads/${thread}/send`, { text: "go" });
  const back = await call(`/api/threads/${thread}/back`, { version: version?.id });
  expect(back.status).toBe(409);
  expect(back.json.error).toBe("Wait for the agent to finish before going back.");
  expect((await call(`/api/threads/${thread}/keep`, {})).status).toBe(409);
  await call(`/api/threads/${thread}/stop`, {});
  const running = async () => {
    const s = (await (await get("/api/state")).json()) as State;
    return s.projects.flatMap((p) => p.threads).some((t) => t.running);
  };
  for (let i = 0; i < 200 && (await running()); i++) await Bun.sleep(10);
  expect((await call(`/api/threads/${thread}/back`, { version: version?.id })).status).toBe(200);
});

test("a go back that fails says so in a sentence, with no path, git word or hash (#459)", async () => {
  const { call, folder, thread, dir, video } = await setup();
  const file = join(dir, "videos", "Film", "project.json");
  edit(file, [{ op: "trim", id: "c1", to: 1 }]);
  saveVersion(dir);
  const old = (await video()).versions.at(-1)?.id ?? "";
  // The old version's copy of the project file is lost, so it can't be restored.
  const blob = Bun.spawnSync(["git", "-C", dir, "rev-parse", `${old}:videos/Film/project.json`])
    .stdout.toString()
    .trim();
  rmSync(join(folder, ".git", "objects", blob.slice(0, 2), blob.slice(2)), { force: true });
  const logged = spyOn(console, "error").mockImplementation(() => {});
  const back = await call(`/api/threads/${thread}/back`, { version: old });
  const log = logged.mock.calls.join("\n");
  logged.mockRestore();
  expect(back.status).toBe(400);
  expect(back.json.error).toBe("That version couldn't be brought back, so nothing was changed.");
  expect(log).toContain(blob); // the full reason stays on this computer
  expect(load(file).project.clips[0]?.to).toBe(1);
});

test("a full render goes to the project's renders once, listed once, and saves under its video's name (#427)", async () => {
  const { get, call, folder, thread, dir, video } = await setup();
  const mp4 = "\0\0\0\x0cftyprend\0\0\0\x08moov";
  writeFileSync(join(dir, "videos", "Film", "project-render-1.mp4"), mp4);
  // A preview is never copied out.
  writeFileSync(join(dir, "videos", "Film", "project-draft-1.mp4"), mp4);
  const turn = async () => {
    await call(`/api/threads/${thread}/send`, { text: "render it" });
    const running = async () => {
      const s = (await (await get("/api/state")).json()) as State;
      return s.projects.flatMap((p) => p.threads).some((t) => t.running);
    };
    for (let i = 0; i < 200 && (await running()); i++) await Bun.sleep(10);
  };
  await turn();
  await turn(); // a second turn doesn't copy it again
  // The copy doesn't hold the server: its hidden name is still there until the copy has ended.
  await copiesDone();
  expect(readdirSync(join(folder, "renders"))).toEqual(["Film.mp4"]);
  expect(readFileSync(join(folder, "renders", "Film.mp4"), "utf8")).toBe(mp4);

  const state = (await (await get("/api/state")).json()) as State;
  const project = state.projects[0]?.id ?? "";
  const lib = (await (await get(`/api/projects/${project}/library`)).json()) as Library;
  expect(lib.finished.map((f) => [f.name, f.title, f.from])).toEqual([
    ["renders/Film.mp4", "Film", undefined],
  ]);
  const disposition = async (url: string) =>
    (await get(`${url}&download`)).headers.get("content-disposition");
  const saved = `attachment; filename="Film.mp4"; filename*=UTF-8''Film.mp4`;
  expect(await disposition(lib.finished[0]?.url ?? "")).toBe(saved);
  const final = (await video()).outputs.find((o) => o.final);
  expect(await disposition(final?.url ?? "")).toBe(saved);
  // Played, not saved, without it.
  expect((await get(final?.url ?? "")).headers.get("content-disposition")).toBeNull();
  // `full` is a yes or no.
  const odd = await call(`/api/threads/${thread}/render`, { video: "Film", full: "yes" });
  expect(odd.status).toBe(400);
});

test("copying a full render out doesn't hold the server, and it's listed only once whole (#458)", async () => {
  const { get, call, folder, thread, dir } = await setup();
  const made = join(dir, "videos", "Film", "project-render-1.mp4");
  writeFileSync(made, "\0\0\0\x08moov");
  // A copy to another disk, slowed: no clone and no hard link on any OS (#599), and the copy
  // is held until the test lets it finish.
  let finish = () => {};
  const held = new Promise<void>((r) => {
    finish = r;
  });
  const refused = (code: string) => Object.assign(new Error(code), { code });
  const noLink = spyOn(fsp, "link").mockRejectedValue(refused("EXDEV"));
  const copy = fsp.copyFile;
  let copying = false;
  const slow = spyOn(fsp, "copyFile").mockImplementation(async (...a) => {
    if ((a[2] ?? 0) & constants.COPYFILE_FICLONE_FORCE) throw refused("ENOTSUP");
    copying = true;
    await copy(...a);
    await held;
  });
  try {
    await call(`/api/threads/${thread}/send`, { text: "render it" });
    for (let i = 0; i < 500 && !copying; i++) await Bun.sleep(10);
    expect(copying).toBe(true);
    expect(noLink).toHaveBeenCalled();
    const state = (await (await get("/api/state")).json()) as State;
    // The project's own copies, not the thread's render.
    const copies = async () => {
      const at = `/api/projects/${state.projects[0]?.id}/library`;
      const l = (await (await get(at)).json()) as Library;
      return l.finished.map((f) => f.name).filter((n) => n.startsWith("renders/"));
    };
    expect(await copies()).toEqual([]);
    finish();
    for (let i = 0; i < 500 && !(await copies()).length; i++) await Bun.sleep(10);
    expect(await copies()).toEqual(["renders/Film.mp4"]);
    expect(statSync(join(folder, "renders", "Film.mp4")).size).toBe(statSync(made).size);
  } finally {
    finish();
    slow.mockRestore();
    noLink.mockRestore();
  }
});

/** A JPEG's width, from its first frame header. */
function width(jpg: Uint8Array): number {
  for (let i = 0; i < jpg.length - 8; i++) {
    if (jpg[i] === 0xff && (jpg[i + 1] === 0xc0 || jpg[i + 1] === 0xc2)) {
      return ((jpg[i + 7] ?? 0) << 8) | (jpg[i + 8] ?? 0);
    }
  }
  return 0;
}

test.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  "a still is a JPEG of the clip, made once and kept",
  async () => {
    const { home, dir, get, thread } = await setup({
      footage: (file) => {
        const made = Bun.spawnSync(
          [
            ...["ffmpeg", "-nostdin", "-loglevel", "error", "-f", "lavfi"],
            ...["-i", "testsrc=duration=2:size=320x240:rate=25", "-pix_fmt", "yuv420p", file],
          ],
          { stdin: "ignore" },
        );
        expect(made.exitCode).toBe(0);
      },
    });
    const url = `/api/threads/${thread}/still?file=footage%2Fa.mp4&t=1`;
    const one = await get(url);
    expect(one.status).toBe(200);
    expect(one.headers.get("content-type")).toBe("image/jpeg");
    const jpg = new Uint8Array(await one.arrayBuffer());
    expect([jpg[0], jpg[1]]).toEqual([0xff, 0xd8]);
    expect(width(jpg)).toBe(480);

    const folder = join(home, "cache", "stills");
    const [cached] = readdirSync(folder);
    const made = statSync(join(folder, cached ?? "")).mtimeMs;
    await Bun.sleep(20);
    expect((await get(url)).status).toBe(200);
    expect(statSync(join(folder, cached ?? "")).mtimeMs).toBe(made);
    expect(readdirSync(folder).length).toBe(1);

    const small = await get(`${url}&w=100`);
    expect(width(new Uint8Array(await small.arrayBuffer()))).toBe(100);
    expect(readFileSync(join(folder, cached ?? "")).length).toBe(jpg.length);

    // A playlist is refused: ffmpeg would open whatever it names, a network path on
    // Windows included. Without the format list this one gives a picture.
    const at = join(dir, "videos", "Film");
    const hls = Bun.spawnSync(
      [
        ...["ffmpeg", "-nostdin", "-loglevel", "error", "-i", join(dir, "footage", "a.mp4")],
        ...["-c", "copy", "-f", "hls", "-hls_segment_filename", join(at, "part%d.ts")],
        join(at, "list.m3u8"),
      ],
      { stdin: "ignore" },
    );
    expect(hls.exitCode).toBe(0);
    const list = `/api/threads/${thread}/still?file=videos%2FFilm%2Flist.m3u8&t=1`;
    expect((await get(list)).status).toBe(404);
    expect(readdirSync(folder).length).toBe(2);
  },
  30_000,
);
