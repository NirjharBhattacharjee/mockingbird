import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import {
  appendFileSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { edit } from "@mockingbird/timeline";
import { git } from "../src/git.ts";
import {
  changesMany,
  goBack,
  initProject,
  keep,
  keepChanges,
  keeping,
  linkLibrary,
  newThread,
  removeThread,
  saveNow,
  saveVersion,
  unsaved,
  versions,
} from "../src/index.ts";

/** What a version holds: the edit, the source of what an agent made, and nothing hidden (#865, #988). */

setDefaultTimeout(20_000); // many git runs each, on a machine that can be busy

const dirs: string[] = [];
const temp = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-holds-")));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const FILM = join("videos", "Film");
const write = (dir: string, name: string, text: string | Buffer) => {
  mkdirSync(dirname(join(dir, name)), { recursive: true });
  writeFileSync(join(dir, name), text);
};
const text = (dir: string, name: string) => readFileSync(join(dir, name), "utf8");
/** Another change to the video, so there's something to save. */
const change = (dir: string, said = "more") =>
  edit(join(dir, FILM, "project.json"), [{ op: "add", type: "text", text: said, from: 0, to: 1 }]);
/** The files the latest version of `dir` holds. */
const held = (dir: string) =>
  git(dir, ["ls-tree", "-r", "-z", "--name-only", "HEAD"]).out.split("\0").filter(Boolean).sort();
/** Every file any version of the project holds, its threads' too. */
const everHeld = (dir: string) =>
  new Set(git(dir, ["log", "--all", "--format=", "--name-only", "-z"]).out.split("\0"));

/** A project with one video, and where its threads go. */
function project() {
  const dir = join(temp(), "Shots");
  mkdirSync(join(dir, FILM), { recursive: true });
  change(dir, "start");
  initProject(dir);
  saveVersion(dir);
  return { dir, home: join(temp(), "threads") };
}

/** The same, as a project made before this rule: hidden files in, sources out. */
function older() {
  const p = project();
  const exclude = join(p.dir, ".git", "info", "exclude");
  writeFileSync(exclude, `${readFileSync(exclude, "utf8").split("# Nothing hidden")[0]}!*.srt\n`);
  write(p.dir, ".mcp.json", "{}");
  write(p.dir, `${FILM}/.claude/settings.json`, "{}");
  git(p.dir, ["add", "-A"]);
  git(p.dir, ["commit", "-q", "-m", "before"]);
  expect(held(p.dir)).toContain(".mcp.json");
  return { ...p, exclude };
}

test("a graphic's source and the look are kept, in a new thread and once the first is deleted", async () => {
  const { dir, home } = project();
  const one = newThread(dir, "one", home);
  const made = { "planet.cpp": "int main() {}", Makefile: "planet:", "look.ts": "export {}" };
  for (const [name, body] of Object.entries(made)) write(one, `${FILM}/${name}`, body);
  change(one);
  keep(one, "One");
  await removeThread(dir, "one");
  const two = newThread(dir, "two", home);
  for (const [name, body] of Object.entries(made)) {
    expect(text(dir, `${FILM}/${name}`)).toBe(body);
    expect(text(two, `${FILM}/${name}`)).toBe(body);
  }
});

test("a huge file, a link, media, a hidden file and a folder's files are in no version", () => {
  const { dir, home } = project();
  const t = newThread(dir, "one", home);
  const outside = join(temp(), "private.txt");
  writeFileSync(outside, "private");
  write(t, `${FILM}/scene.blend`, "");
  truncateSync(join(t, FILM, "scene.blend"), 2 ** 31); // sparse: takes no disk
  write(t, `${FILM}/small.blend`, Buffer.alloc(5 << 20));
  write(t, `${FILM}/over.blend`, Buffer.alloc((5 << 20) + 1));
  symlinkSync(outside, join(t, FILM, "notes.txt"));
  for (const n of [".env", ".hidden.json", ".claude/settings.json", ".a/b/page.html"]) {
    write(t, `${FILM}/${n}`, "{}");
    write(t, n, "{}");
  }
  write(t, `${FILM}/build/planet.o`, "o");
  write(t, `${FILM}/build/.cache/x.js`, "x");
  for (const n of ["planet.MOV", "a.png", "b.wav", "c.woff2", "planet.cpp.tmp"]) {
    write(t, `${FILM}/${n}`, "x");
  }
  // The same ending as TypeScript's: a transport stream's packets start with 0x47.
  const stream = Buffer.alloc(188 * 3);
  for (let i = 0; i < stream.length; i += 188) stream[i] = 0x47;
  write(t, `${FILM}/recording.ts`, stream);
  write(t, "videos/Notes/todo.txt", "no project file beside it");
  // A video's folder that's a link leads out of the project.
  const away = temp();
  write(away, "project.json", text(t, `${FILM}/project.json`));
  write(away, "secret.txt", "private");
  symlinkSync(away, join(t, "videos", "Away"), "junction");
  change(t);
  keep(t, "One");
  const film = [`${FILM}/project.json`, `${FILM}/small.blend`].map((f) => f.replaceAll("\\", "/"));
  expect(held(t)).toEqual(film);
  expect(held(dir)).toEqual(film);
  expect([...everHeld(dir)].filter(Boolean).sort()).toEqual(film);
  expect(existsSync(join(t, FILM, ".env"))).toBe(true); // left on disk
  expect(unsaved(t)).toBe(false);
});

test("a source beside no video isn't taken in, and one git is told to ignore is", () => {
  const { dir } = project();
  write(dir, "taxes.txt", "beside no project file");
  write(dir, ".gitignore", "*.cpp\n");
  write(dir, `${FILM}/planet.cpp`, "1");
  expect(saveNow(dir)).toBe("A file of video Film added");
  expect(held(dir)).toEqual(["videos/Film/planet.cpp", "videos/Film/project.json"]);
});

test("a project from before takes the rule up at its next version, and its history stays", () => {
  const { dir, home, exclude } = older();
  const before = versions(dir);
  const old = newThread(dir, "old", home);
  write(dir, `${FILM}/planet.cpp`, "1");
  change(dir);
  saveVersion(dir);
  expect(held(dir)).toEqual(["videos/Film/planet.cpp", "videos/Film/project.json"]);
  expect(versions(dir).slice(1)).toEqual(before);
  expect(text(dir, ".mcp.json")).toBe("{}"); // out of the versions, never off the disk
  expect(text(dir, `${FILM}/.claude/settings.json`)).toBe("{}");
  expect(unsaved(dir)).toBe(false);
  expect(readFileSync(exclude, "utf8")).toContain("!*.srt"); // a line of the user's own stays
  // It's written once.
  change(dir);
  saveVersion(dir);
  expect(readFileSync(exclude, "utf8").match(/^\.\*$/gm)?.length).toBe(1);
  // A new thread gets none of them, not even as a link to the project's.
  const fresh = newThread(dir, "fresh", home);
  expect(existsSync(join(fresh, ".mcp.json"))).toBe(false);
  expect(existsSync(join(fresh, FILM, ".claude"))).toBe(false);
  // A thread with no change but this rule's has nothing to keep.
  expect(saveNow(old)).toBe("Hidden files left out of the versions");
  expect(unsaved(old)).toBe(false);
  expect(keeping(old).keeping).toEqual({ canKeep: false, current: false });
  const [v, was] = versions(old);
  expect(changesMany(old, [[was?.id ?? "", v?.id ?? ""]])).toEqual([[]]);
});

test("a thread's save writes the rule in the project's exclude file", () => {
  const { dir, home, exclude } = older();
  const t = newThread(dir, "one", home);
  write(t, ".env.json", "{}");
  change(t);
  saveVersion(t);
  expect(held(t)).toEqual(["videos/Film/project.json"]);
  expect(readFileSync(exclude, "utf8")).toMatch(/^\.\*$/m);
});

test("keeping from a thread that never had a source leaves the project's", () => {
  const { dir, home } = older();
  const t = newThread(dir, "one", home);
  // Only the project folder has it, and no version yet.
  write(dir, `${FILM}/planet.cpp`, "the only copy");
  change(t);
  saveVersion(t);
  keep(t, "One");
  expect(text(dir, `${FILM}/planet.cpp`)).toBe("the only copy");
  expect(text(dir, ".mcp.json")).toBe("{}");
  expect(keeping(t).keeping).toEqual({ canKeep: false, current: true });
  // Nor one it had and deleted: only the versions' own types go with a keep.
  const u = newThread(dir, "two", home);
  rmSync(join(u, FILM, "planet.cpp"));
  change(u);
  saveVersion(u);
  keep(u, "Two");
  expect(text(dir, `${FILM}/planet.cpp`)).toBe("the only copy");
  expect(keeping(u).keeping).toEqual({ canKeep: false, current: true });
});

test("another thread's source of the same video isn't said to go, and stays", () => {
  const { dir, home } = project();
  const [a, b] = [newThread(dir, "a", home), newThread(dir, "b", home)];
  write(a, `${FILM}/planet.cpp`, "a's");
  change(a, "a");
  keep(a, "A");
  change(b, "b");
  saveVersion(b);
  const said = keepChanges(b, versions(dir)[0]?.id ?? "", versions(b)[0]?.id ?? "");
  expect(said.map((c) => c.text).join("\n")).not.toContain("removed");
  keep(b, "B");
  expect(text(dir, `${FILM}/planet.cpp`)).toBe("a's");
  expect(keeping(b).keeping.current).toBe(true);
});

test("a source linked into a thread from the project's top is still the project's after a keep", () => {
  const { dir, home } = project();
  edit(join(dir, "short.json"), [{ op: "add", type: "text", text: "top", from: 0, to: 1 }]);
  saveVersion(dir);
  const t = newThread(dir, "one", home);
  write(dir, "planet.cpp", "the only copy"); // in no version yet, so it's linked
  linkLibrary(dir, t);
  const at = join(t, "planet.cpp");
  // A symlink, or a hard link on a Windows that allows no symlinks.
  expect(lstatSync(at).isSymbolicLink() || lstatSync(at).nlink === 2).toBe(true);
  for (const kind of ["as it was linked", "a hard link"]) {
    if (kind === "a hard link") {
      rmSync(at);
      linkSync(join(dir, "planet.cpp"), at);
    }
    edit(join(t, "short.json"), [{ op: "add", type: "text", text: kind, from: 0, to: 1 }]);
    keep(t, "One");
    expect(text(dir, "planet.cpp")).toBe("the only copy");
    expect(lstatSync(join(dir, "planet.cpp")).isFile()).toBe(true);
    expect(text(dir, "short.json")).toContain(kind);
  }
});

test("going back brings that version's source, and never writes over a file no version holds", () => {
  const { dir, home } = project();
  const t = newThread(dir, "one", home);
  const at = `${FILM}/planet.cpp`;
  for (const body of ["first", "second"]) {
    write(t, at, body);
    saveVersion(t);
  }
  const [, first, start] = versions(t);
  goBack(t, first?.id ?? "");
  expect(text(t, at)).toBe("first");
  // Grown past the limit: it leaves the versions, and stays on disk through a keep and a go back.
  const big = Buffer.alloc((5 << 20) + 1, "x");
  write(t, at, big);
  expect(saveNow(t)).toBe("A file of video Film grew too big for a version");
  expect(unsaved(t)).toBe(false);
  // Nothing else changed, so there's no version to say in that it stays.
  expect(() => goBack(t, first?.id ?? "")).toThrow(
    /^Already at that version, with ".*" as it is now\.$/,
  );
  expect(lstatSync(join(t, at)).size).toBe(big.length);
  write(t, at, "small again");
  saveVersion(t);
  // That version may be from before sources were held: it can't say this one wasn't there.
  goBack(t, start?.id ?? "");
  expect(text(t, at)).toBe("small again");
});

test("a hidden file an old version held isn't put back over today's", () => {
  const { dir, home } = older();
  const [before] = versions(dir);
  const t = newThread(dir, "one", home);
  change(t);
  saveVersion(t);
  write(t, ".mcp.json", '{"mine":true}');
  goBack(t, before?.id ?? "");
  expect(text(t, ".mcp.json")).toBe('{"mine":true}');
  expect(held(t)).toEqual(["videos/Film/project.json"]);
});

test("a source that can't be read doesn't stop the edit being saved", () => {
  const { dir } = project();
  write(dir, `${FILM}/planet.cpp`, "1");
  write(dir, `${FILM}/locked.py`, "1");
  Bun.spawnSync(["chmod", "000", join(dir, FILM, "locked.py")]);
  change(dir);
  expect(saveNow(dir)).toContain("text added");
  if (process.platform !== "win32" && process.getuid?.() !== 0) {
    expect(held(dir)).toEqual(["videos/Film/planet.cpp", "videos/Film/project.json"]);
  }
  appendFileSync(join(dir, FILM, "planet.cpp"), "2");
  expect(unsaved(dir)).toBe(true);
});
