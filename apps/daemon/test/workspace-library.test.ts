import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Imported, Library, State } from "@mockingbird/wire";
import { cleanup, NOT_PLAIN, setup, until } from "./workspace-setup.ts";

// Longer than until()'s 5 s, so a wait that runs long under load fails with
// what it waited on, and a slow setup() on a busy machine still passes (#499).
setDefaultTimeout(20_000);

/** A project's library over the server's routes (#392). */

const FIXTURES = join(import.meta.dir, "..", "..", "..", "bench", "fixtures");
const FIXTURE = join(FIXTURES, "hello.wav");
/** Two seconds of a real video, so ffprobe reads it when it's there. */
const CLIP = readFileSync(join(FIXTURES, "clip.mp4"));
const dirs: string[] = [];
afterEach(async () => {
  await cleanup();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** The shared server, its one project (which has `footage/a.mp4`), and files on this computer to bring in. */
async function start() {
  const s = await setup();
  const auth = { authorization: `Bearer ${s.r.token}` };
  const get = (path: string, headers: Record<string, string> = {}) =>
    fetch(s.base + path, { headers: { ...auth, ...headers } });
  const state = (await (await get("/api/state")).json()) as State;
  const project = state.projects[0];
  if (!project) throw new Error("no project");
  const at = `/api/projects/${project.id}/library`;
  const from = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-library-")));
  dirs.push(from);
  const make = (name: string, bytes: string | Buffer = name) => {
    writeFileSync(join(from, name), bytes);
    return join(from, name);
  };
  const add = async (files: unknown) => {
    const res = await s.call(at, { files });
    return { status: res.status, files: res.json.files as Imported[], error: res.json.error };
  };
  const list = async () => (await (await get(at)).json()) as Library;
  const told = () => s.got.filter((m) => m.type === "library");
  /** A real video called `name`; `more` makes it a different file of the same length. */
  const video = (name: string, more = "") => make(name, Buffer.concat([CLIP, Buffer.from(more)]));
  return { ...s, get, project, at, from, make, video, add, list, told };
}

const names = (l: Library) => l.items.map((i) => `${i.kind} ${i.name}`);

test("one of each kind comes in, is listed with its addresses, and every page is told", async () => {
  const { project, at, make, video, add, list, told, dir } = await start();
  expect(names(await list())).toEqual(["footage a.mp4"]);
  const before = Date.now();
  const [take, logo, font] = [video("take.mov"), make("logo.png"), make("Inter.ttf")];
  // The project had no `assets` folder when its thread started.
  expect(existsSync(join(project.dir, "assets"))).toBe(false);
  const { status, files } = await add([take, logo, FIXTURE, font]);
  expect(status).toBe(200);
  expect(files).toEqual([
    { file: take, kind: "footage", name: "take.mov" },
    { file: logo, kind: "pictures", name: "logo.png" },
    { file: FIXTURE, kind: "music", name: "hello.wav" },
    { file: font, kind: "fonts", name: "Inter.ttf" },
  ]);
  const library = await list();
  expect(names(library)).toEqual([
    "footage a.mp4",
    "footage take.mov",
    "music hello.wav",
    "pictures logo.png",
    "fonts Inter.ttf",
  ]);
  const listed = library.items[1];
  expect(listed).toMatchObject({
    bytes: CLIP.length,
    url: `${at}/file?path=footage%2Ftake.mov`,
    thumb: `${at}/thumb?path=footage%2Ftake.mov`,
  });
  expect(listed?.at).toBeGreaterThan(before - 2000);
  expect(library.items[3]?.thumb).toBe(`${at}/thumb?path=assets%2Fpictures%2Flogo.png`);
  // A sound and a font have no picture.
  expect(library.items[2]?.thumb).toBeUndefined();
  expect(library.items[4]?.thumb).toBeUndefined();
  // In the project's own folder, read-only, and in the thread that was started before it came in.
  expect(readFileSync(join(project.dir, "footage", "take.mov"))).toEqual(CLIP);
  expect(() => writeFileSync(join(project.dir, "footage", "take.mov"), "x")).toThrow();
  expect(readFileSync(join(dir, "footage", "take.mov"))).toEqual(CLIP);
  expect(existsSync(join(dir, "assets", "fonts", "Inter.ttf"))).toBe(true);
  // The socket setup opened is another page: it hears that this project's library changed.
  await until(() => told().length === 1);
  expect(told()[0]).toEqual({ type: "library", project: project.id });
});

test("a thread that lost its link to the library gets it back with the next file", async () => {
  const { make, add, dir } = await start();
  const logo = make("logo.png");
  await add([logo]);
  expect(existsSync(join(dir, "assets", "pictures", "logo.png"))).toBe(true);
  // As if the first try at linking hadn't worked: the folder is there, the thread's link isn't.
  rmSync(join(dir, "assets"));
  expect((await add([logo])).files).toMatchObject([{ name: "logo.png", already: true }]);
  expect(existsSync(join(dir, "assets", "pictures", "logo.png"))).toBe(true);
});

test("a file that's already there isn't copied twice", async () => {
  const { project, video, add, list, told } = await start();
  const take = video("take.mov");
  expect((await add([take])).files).toEqual([{ file: take, kind: "footage", name: "take.mov" }]);
  await until(() => told().length === 1);
  expect((await add([take, take])).files).toEqual([
    { file: take, kind: "footage", name: "take.mov", already: true },
    { file: take, kind: "footage", name: "take.mov", already: true },
  ]);
  expect(readdirSync(join(project.dir, "footage")).sort()).toEqual(["a.mp4", "take.mov"]);
  // A different file of the same name is kept beside it, and said to be new.
  const other = video("other.mov", "a second take");
  const again = join(dirname(other), "again", "take.mov");
  mkdirSync(dirname(again));
  writeFileSync(again, readFileSync(other));
  expect((await add([again])).files).toEqual([
    { file: again, kind: "footage", name: "take-2.mov" },
  ]);
  expect(names(await list())).toContain("footage take-2.mov");
  // Nothing new came in the second time, so nobody was told then: 2, never 3.
  await until(() => told().length === 2);
  await Bun.sleep(50);
  expect(told().length).toBe(2);
});

test("a file mockingbird can't use is refused by name, and the others still come in", async () => {
  const { from, make, video, add, list, told } = await start();
  const [notes, clip, song] = [make("notes.xyz"), video("clip.mp4"), make("song.mp3")];
  const missing = join(from, "missing.mp4");
  const { status, files } = await add([notes, clip, missing, from, "relative.mp4", song]);
  expect(status).toBe(200);
  expect(files).toEqual([
    {
      file: notes,
      error: "mockingbird can't use notes.xyz. It takes video, sound, pictures and fonts.",
    },
    { file: clip, kind: "footage", name: "clip.mp4" },
    { file: missing, error: "missing.mp4 isn't a file on this computer." },
    // A folder isn't a file.
    { file: from, error: expect.stringContaining("isn't a file on this computer.") },
    { file: "relative.mp4", error: "relative.mp4 isn't a file on this computer." },
    { file: song, kind: "music", name: "song.mp3" },
  ]);
  for (const f of files) if ("error" in f) expect(f.error).not.toMatch(NOT_PLAIN);
  expect(names(await list())).toEqual(["footage a.mp4", "footage clip.mp4", "music song.mp3"]);
  await until(() => told().length === 1);

  // A request that names no files, or isn't a list of paths, changes nothing.
  for (const bad of [[], "clip.mp4", [1], [""], undefined]) {
    const res = await add(bad);
    expect(res.status).toBe(400);
    expect(res.error).toBe("Pick the files to add.");
  }
  expect((await add([clip])).files[0]).toMatchObject({ already: true });
});

test("a file sent from a browser comes in, and the copy it was sent as is removed", async () => {
  const { r, base, make, add, list } = await start();
  const send = async (name: string) => {
    const res = await fetch(`${base}/api/uploads?name=${name}`, {
      method: "POST",
      headers: { authorization: `Bearer ${r.token}`, "content-type": "application/octet-stream" },
      body: "a picture",
    });
    return ((await res.json()) as { path: string }).path;
  };
  const path = await send("drop.png");
  expect(existsSync(path)).toBe(true);
  expect((await add([path])).files).toEqual([{ file: path, kind: "pictures", name: "drop.png" }]);
  expect(existsSync(dirname(path))).toBe(false);
  expect(existsSync(dirname(dirname(path)))).toBe(true);
  expect(names(await list())).toContain("pictures drop.png");
  // One that's refused isn't kept either. A file from anywhere else on this computer is left alone.
  const sheet = await send("sheet.xlsx");
  const mine = make("mine.png");
  const refused = make("mine.xlsx");
  expect((await add([sheet, mine, refused])).files.map((f) => "error" in f)).toEqual([
    true,
    false,
    true,
  ]);
  expect(existsSync(dirname(sheet))).toBe(false);
  expect(existsSync(mine) && existsSync(refused)).toBe(true);
});

test("a file sent from a browser isn't kept when the project's folder is gone", async () => {
  const { r, base, make, add, project } = await start();
  const res = await fetch(`${base}/api/uploads?name=drop.png`, {
    method: "POST",
    headers: { authorization: `Bearer ${r.token}`, "content-type": "application/octet-stream" },
    body: "a picture",
  });
  const sent = ((await res.json()) as { path: string }).path;
  const mine = make("mine.png");
  renameSync(project.dir, `${project.dir}-moved`);
  const refused = await add([sent, mine]);
  expect(refused.status).toBe(404);
  expect(refused.error).toStartWith("This project's folder can't be found");
  expect(existsSync(dirname(sent))).toBe(false);
  expect(existsSync(mine)).toBe(true); // a file from anywhere else on this computer is left alone
});

test("a library file is served whole or in part, and nothing outside the library is", async () => {
  const { base, get, project, at, from, make, add, list } = await start();
  await add([FIXTURE]);
  const wav = `${at}/file?path=${encodeURIComponent("assets/music/hello.wav")}`;
  const whole = await get(wav);
  expect(whole.status).toBe(200);
  expect(whole.headers.get("content-type")).toStartWith("audio/");
  expect(whole.headers.get("accept-ranges")).toBe("bytes");
  expect(new Uint8Array(await whole.arrayBuffer())).toEqual(new Uint8Array(readFileSync(FIXTURE)));
  const part = await get(wav, { range: "bytes=0-3" });
  expect(part.status).toBe(206);
  expect(await part.text()).toBe("RIFF");

  // Footage left where it is, as a link in the library, is the library's to read.
  const big = make("big.mov", "footage kept on another disk");
  symlinkSync(big, join(project.dir, "footage", "big.mov"));
  const linked = await get(`${at}/file?path=footage%2Fbig.mov`);
  expect(linked.status).toBe(200);
  expect(await linked.text()).toBe("footage kept on another disk");

  // A file the page could run or open as a page of its own is served as plain bytes.
  writeFileSync(join(project.dir, "footage", "run.js"), "alert(1)");
  writeFileSync(join(project.dir, "footage", "cam.mts"), "avchd");
  writeFileSync(join(project.dir, "footage", "page.html"), "<script>alert(1)</script>");
  for (const name of ["run.js", "cam.mts", "page.html"]) {
    const res = await get(`${at}/file?path=footage%2F${name}`);
    expect(res.headers.get("content-type")).toBe("application/octet-stream");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  }

  // Outside the library: 404, never a 500, and never the file.
  make("secret.mp4");
  writeFileSync(join(project.dir, "secret.mp4"), "the project's, not the library's");
  const file = (path: string) => get(`${at}/file?path=${encodeURIComponent(path)}`);
  for (const path of [
    "../secret.mp4",
    "secret.mp4",
    "footage/../secret.mp4",
    "footage/../../secret.mp4",
    join(from, "secret.mp4"),
    join(project.dir, "footage", "a.mp4"),
    "footage",
    "footage/none.mp4",
    "videos/Film/project.json",
    ".git/HEAD",
    "",
  ]) {
    const res = await file(path);
    expect([path, res.status]).toEqual([path, 404]);
    expect(((await res.json()) as { error: string }).error).toBe(
      "That file isn't in this project's library.",
    );
  }
  expect((await get(`${at}/file`)).status).toBe(404);
  expect((await get(`${at}/thumb?path=..%2Fsecret.mp4`)).status).toBe(404);

  // A folder of the library that is a link to somewhere else holds nothing of the library's.
  rmSync(join(project.dir, "assets", "music"), { recursive: true });
  symlinkSync(from, join(project.dir, "assets", "music"));
  make("theirs.wav");
  expect(names(await list())).not.toContain("music theirs.wav");
  expect((await file("assets/music/theirs.wav")).status).toBe(404);

  // A project that isn't there, and a request without the token.
  expect((await get("/api/projects/nobody/library")).status).toBe(404);
  expect((await get("/api/projects/nobody/library/file?path=footage%2Fa.mp4")).status).toBe(404);
  for (const path of [at, wav, `${at}/thumb?path=footage%2Fa.mp4`]) {
    expect((await fetch(base + path)).status).toBe(403);
  }
  const noToken = await fetch(base + at, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ files: [FIXTURE] }),
  });
  expect(noToken.status).toBe(403);
});

test("the project's full renders are its finished videos, newest first", async () => {
  const { get, project, at, list } = await start();
  const film = join(project.dir, "videos", "Film");
  const mp4 = (fill: string) => `\0\0\0\x0c${fill}\0\0\0\x08moov`;
  writeFileSync(join(film, "project-render-1.mp4"), mp4("ftypone "));
  writeFileSync(join(film, "project-draft-1.mp4"), mp4("ftypdraf"));
  writeFileSync(join(film, "project-render-2.mp4"), ""); // a name a render has only claimed
  await Bun.sleep(10);
  mkdirSync(join(project.dir, "renders"), { recursive: true });
  writeFileSync(join(project.dir, "renders", "trailer.mp4"), mp4("ftyptwo "));
  const { finished } = await list();
  expect(finished.map((f) => [f.name, f.title, f.bytes])).toEqual([
    ["renders/trailer.mp4", "trailer", 20],
    ["videos/Film/project-render-1.mp4", "Film", 20],
  ]);
  expect(finished[0]).toMatchObject({
    url: `${at}/video?name=renders%2Ftrailer.mp4`,
    thumb: `${at}/thumb?video=renders%2Ftrailer.mp4`,
  });
  const part = await get(finished[1]?.url ?? "", { range: "bytes=4-7" });
  expect(part.status).toBe(206);
  expect(part.headers.get("content-type")).toBe("video/mp4");
  expect(await part.text()).toBe("ftyp");

  const video = (name: string) => get(`${at}/video?name=${encodeURIComponent(name)}`);
  for (const name of [
    "videos/Film/project-draft-1.mp4",
    "footage/a.mp4",
    "../x.mp4",
    join(film, "project-render-1.mp4"),
    "videos/Film/project.json",
    "",
  ]) {
    expect([name, (await video(name)).status]).toEqual([name, 404]);
  }
  expect((await get(`${at}/thumb?video=..%2Fx.mp4`)).status).toBe(404);
  // No picture of a file ffmpeg can't read, or with no ffmpeg at all.
  expect((await get(finished[0]?.thumb ?? "")).status).toBe(404);
  expect((await get(`${at}/thumb?path=footage%2Fa.mp4`)).status).toBe(404);
});

test("a look board, a motion clip or a draft isn't a finished video, a render of any name is (#570)", async () => {
  const { get, project, at, list, dir } = await start();
  const mp4 = (fill: string) => `\0\0\0\x0c${fill}\0\0\0\x08moov`;
  const film = join(project.dir, "videos", "Film");
  writeFileSync(join(film, "project-render-1.mp4"), mp4("ftypone "));
  writeFileSync(join(film, "launch.mp4"), mp4("ftyplnch")); // render's `out`, named by the agent
  writeFileSync(join(film, "demo.mp4"), mp4("ftypdemo")); // screen_render's required `out`
  writeFileSync(join(film, "talk-short-1.mp4"), mp4("ftypshrt"));
  writeFileSync(join(film, "calm-board-1.mp4"), mp4("ftypbord"));
  writeFileSync(join(film, "title-motion-1.mp4"), mp4("ftypmoti"));
  writeFileSync(join(film, "project-draft-1.mp4"), mp4("ftypdraf"));
  writeFileSync(join(film, "project-sound-1.m4a"), mp4("ftypsnd "));
  const thread = join(dir, "videos", "Film");
  writeFileSync(join(thread, "intro-motion-2.mp4"), mp4("ftypmot2"));
  writeFileSync(join(thread, "calm-board-2.mp4"), mp4("ftypbor2"));
  const { finished } = await list();
  expect(finished.map((f) => f.name).sort()).toEqual(
    ["demo.mp4", "launch.mp4", "project-render-1.mp4", "talk-short-1.mp4"].map(
      (n) => `videos/Film/${n}`,
    ),
  );
  const video = (name: string) => get(`${at}/video?name=${encodeURIComponent(name)}`);
  for (const n of ["demo.mp4", "launch.mp4", "talk-short-1.mp4"]) {
    expect((await video(`videos/Film/${n}`)).status).toBe(200);
  }
  for (const n of [
    "calm-board-1.mp4",
    "title-motion-1.mp4",
    "project-draft-1.mp4",
    "project-sound-1.m4a",
  ]) {
    expect((await video(`videos/Film/${n}`)).status).toBe(404);
  }
});

test("a full render made in a thread is a finished video too, with the thread it's from", async () => {
  const { get, list, dir, thread } = await start();
  const film = join(dir, "videos", "Film");
  writeFileSync(join(film, "project-render-1.mp4"), "\0\0\0\x0cftypmine\0\0\0\x08moov");
  writeFileSync(join(film, "project-draft-1.mp4"), "\0\0\0\x0cftypdraf\0\0\0\x08moov");
  const state = (await (await get("/api/state")).json()) as State;
  const title = state.projects[0]?.threads.find((t) => t.id === thread)?.title;
  expect(title).toBeTruthy();
  const { finished } = await list();
  expect(finished).toMatchObject([
    {
      name: `${thread}/videos/Film/project-render-1.mp4`,
      title: "Film",
      from: title,
      url: `/api/threads/${thread}/output?name=videos%2FFilm%2Fproject-render-1.mp4&v=${finished[0]?.at}`,
      thumb: `/api/threads/${thread}/still?file=videos%2FFilm%2Fproject-render-1.mp4&t=0`,
    },
  ]);
  const whole = await get(finished[0]?.url ?? "");
  expect(whole.status).toBe(200);
  expect(await whole.text()).toContain("ftypmine");
});

/** Asks for a library file to be removed or renamed. */
const changing = (s: Awaited<ReturnType<typeof start>>, what: string, file: unknown) =>
  s.call(`${s.at}/${what}`, file);

test("a file can be removed and renamed, and one a video uses can't be", async () => {
  const s = await start();
  const { project, make, add, list, told, dir } = s;
  await add([make("logo.png"), make("old.png")]);
  await until(() => told().length === 1);

  // The project's video and the thread's copy of it both use a.mp4: each is named once.
  for (const [what, done] of [
    ["remove", "removed"],
    ["rename", "renamed"],
  ]) {
    const res = await changing(s, what as string, { kind: "footage", name: "a.mp4", to: "b" });
    expect(res.status).toBe(409);
    expect(res.json.error).toBe(`a.mp4 can't be ${done} while Film uses it.`);
  }
  expect(names(await list())).toContain("footage a.mp4");

  // Renamed: the ending stays when it isn't typed, and every page is told.
  expect(
    (await changing(s, "rename", { kind: "pictures", name: "logo.png", to: " mark " })).status,
  ).toBe(200);
  expect(
    (await changing(s, "rename", { kind: "pictures", name: "mark.png", to: "Mark.PNG" })).status,
  ).toBe(200);
  expect(names(await list())).toEqual(["footage a.mp4", "pictures Mark.PNG", "pictures old.png"]);
  await until(() => told().length === 3);
  // Seen in the thread too, which reads the same folder.
  expect(existsSync(join(dir, "assets", "pictures", "Mark.PNG"))).toBe(true);
  const taken = await changing(s, "rename", { kind: "pictures", name: "old.png", to: "Mark.PNG" });
  expect([taken.status, taken.json.error]).toEqual([
    409,
    "There's already a file called Mark.PNG. Pick another name.",
  ]);

  // Removed: the library's read-only copy goes, the file it came from stays.
  expect((await changing(s, "remove", { kind: "pictures", name: "old.png" })).status).toBe(200);
  expect(existsSync(join(project.dir, "assets", "pictures", "old.png"))).toBe(false);
  expect(existsSync(join(s.from, "old.png"))).toBe(true);
  expect(names(await list())).toEqual(["footage a.mp4", "pictures Mark.PNG"]);
});

test("a renamed file keeps when it came in (#570)", async () => {
  const s = await start();
  const { project, make, add, list } = s;
  await add([make("logo.png")]);
  // One put there by hand keeps the time its entry had when it was first renamed.
  const folder = join(project.dir, "assets", "pictures");
  writeFileSync(join(folder, "hand.png"), "by hand");
  const at = (l: Library, name: string) => l.items.find((i) => i.name === name)?.at;
  const was = await list();
  await Bun.sleep(30);
  for (const [name, to] of [
    ["logo.png", "mark"],
    ["mark.png", "brand"],
    ["hand.png", "drawn"],
  ]) {
    expect((await changing(s, "rename", { kind: "pictures", name, to })).status).toBe(200);
  }
  const now = await list();
  expect(at(now, "brand.png")).toBe(at(was, "logo.png") as number);
  expect(at(now, "drawn.png")).toBe(at(was, "hand.png") as number);
});

test("removing and renaming never reach outside the library's own folders", async () => {
  const s = await start();
  const { project, from, make, add, list } = s;
  await add([make("logo.png")]);
  // Footage kept on another disk is a link in the library: removing it takes the link, not the file.
  const kept = make("kept.mov", "footage kept on another disk");
  symlinkSync(kept, join(project.dir, "footage", "kept.mov"));
  writeFileSync(join(project.dir, "secret.png"), "the project's, not the library's");
  make("theirs.png");

  for (const name of [
    "../../secret.png",
    "../secret.png",
    "",
    ".",
    "..",
    "/etc/hosts",
    join(from, "theirs.png"),
  ]) {
    for (const what of ["remove", "rename"]) {
      const res = await changing(s, what, { kind: "pictures", name, to: "x" });
      expect([name, what, res.status]).toEqual([name, what, 404]);
    }
  }
  for (const bad of [{ kind: "videos", name: "logo.png" }, { name: "logo.png" }, {}]) {
    expect((await changing(s, "remove", bad)).status).toBe(404);
  }
  // A new name that's a path, hidden, or none at all.
  for (const to of [
    "../../escaped.png",
    "sub/x.png",
    "a\\b.png",
    ".hidden",
    "  ",
    "x:y.png",
    "x".repeat(201),
  ]) {
    const res = await changing(s, "rename", { kind: "pictures", name: "logo.png", to });
    expect([to, res.status, res.json.error]).toEqual([
      to,
      400,
      "That name can't be used. Pick another one.",
    ]);
  }
  expect(existsSync(join(project.dir, "escaped.png"))).toBe(false);
  expect(existsSync(join(project.dir, "secret.png"))).toBe(true);
  expect(existsSync(join(from, "theirs.png"))).toBe(true);

  expect((await changing(s, "remove", { kind: "footage", name: "kept.mov" })).status).toBe(200);
  expect(existsSync(kept)).toBe(true);
  // A library folder that's a link to somewhere else holds nothing that can be removed.
  rmSync(join(project.dir, "assets", "pictures"), { recursive: true });
  symlinkSync(from, join(project.dir, "assets", "pictures"));
  expect((await changing(s, "remove", { kind: "pictures", name: "theirs.png" })).status).toBe(404);
  expect(existsSync(join(from, "theirs.png"))).toBe(true);
  expect(names(await list())).toEqual(["footage a.mp4"]);
});

test("an empty file is refused, and a hidden name comes in without its dot", async () => {
  const { make, video, add, list } = await start();
  const empty = make("empty.mp4", "");
  const hidden = video(".hidden.mov");
  expect((await add([empty, hidden])).files).toEqual([
    { file: empty, error: "empty.mp4 is empty, so it wasn't added." },
    { file: hidden, kind: "footage", name: "hidden.mov" },
  ]);
  expect(names(await list())).toEqual(["footage a.mp4", "footage hidden.mov"]);
});

test.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  "footage and music show their length, and a file that isn't a video is refused",
  async () => {
    const { make, video, add, list } = await start();
    const fake = make("notes.mp4", "a text file with a video's name");
    const take = video("take.mp4");
    expect((await add([fake, take, FIXTURE])).files).toEqual([
      {
        file: fake,
        error: "mockingbird can't read notes.mp4 as a video. It may be damaged, or not a video.",
      },
      { file: take, kind: "footage", name: "take.mp4" },
      { file: FIXTURE, kind: "music", name: "hello.wav" },
    ]);
    const { items } = await list();
    const seconds = Object.fromEntries(items.map((i) => [i.name, i.seconds]));
    expect(seconds["take.mp4"]).toBeCloseTo(2, 1);
    expect(seconds["hello.wav"]).toBeGreaterThan(4);
    expect(seconds["a.mp4"]).toBeUndefined(); // not a real video: no length, still listed
  },
  30_000,
);

test.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  "footage and a picture each get a real picture, and a drawing is its own",
  async () => {
    const { get, project, from, add, list } = await start();
    const ffmpeg = (...args: string[]) => {
      const made = Bun.spawnSync(["ffmpeg", "-nostdin", "-loglevel", "error", ...args], {
        stdin: "ignore",
      });
      expect(made.exitCode).toBe(0);
    };
    const clip = join(from, "bars.mp4");
    const card = join(from, "card.png");
    const source = ["-f", "lavfi", "-i", "testsrc=duration=1:size=320x240:rate=25"];
    ffmpeg(...source, "-pix_fmt", "yuv420p", clip);
    ffmpeg(...source, "-frames:v", "1", card);
    await add([clip, card]);
    // Put there by hand, or brought in before #898: the library takes no drawing now.
    const drawing = join(project.dir, "assets", "pictures", "mark.svg");
    writeFileSync(drawing, '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>');
    const { items } = await list();
    for (const name of ["bars.mp4", "card.png"]) {
      const res = await get(items.find((i) => i.name === name)?.thumb ?? "");
      expect([name, res.status]).toEqual([name, 200]);
      expect(res.headers.get("content-type")).toBe("image/jpeg");
      const jpg = new Uint8Array(await res.arrayBuffer());
      expect([jpg[0], jpg[1]]).toEqual([0xff, 0xd8]);
    }
    const svg = items.find((i) => i.name === "mark.svg");
    expect(svg?.thumb).toBe(svg?.url);
    expect((await get(svg?.thumb ?? "")).headers.get("content-type")).toBe("image/svg+xml");
  },
  30_000,
);
