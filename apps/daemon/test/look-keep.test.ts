import { afterEach, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { edit, load } from "@mockingbird/timeline";
import { initProject, keep, newThread, removeThread, saveVersion } from "@mockingbird/versions";
import { finalYes } from "../src/project/look.ts";
import { projectTools } from "../src/project/tools.ts";

/** An approved look is kept with its video, so a later thread can still render it (#865). */

const dirs: string[] = [];
const temp = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-look-keep-")));
  dirs.push(d);
  return d;
};
afterEach(() => {
  delete process.env.MOCKINGBIRD_THREAD;
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const FILM = join("videos", "Film");
const [editTool] = projectTools(() => {});

/** A project with one video that has a title, and what a thread of it is made with. */
function project() {
  const dir = join(temp(), "Shots");
  mkdirSync(join(dir, FILM), { recursive: true });
  edit(join(dir, FILM, "project.json"), [{ op: "add", type: "text", text: "Hi", from: 0, to: 1 }]);
  initProject(dir);
  saveVersion(dir);
  const home = join(temp(), "threads");
  return { dir, thread: (name: string) => newThread(dir, name, home) };
}

/** The edit tool as the thread's agent calls it, its user saying yes. `asked` counts the questions. */
function agent(thread: string) {
  let asked = 0;
  const ask = async () => {
    asked++;
    return "accept" as const;
  };
  return {
    asked: () => asked,
    edit: async (ops: object[]) => {
      process.env.MOCKINGBIRD_THREAD = thread;
      type Call = Parameters<typeof editTool.run>[1];
      const file = join(thread, FILM, "project.json");
      await editTool.run({ project: file, ops }, { ask } as unknown as Call);
    },
  };
}
const film = (dir: string) => {
  const file = join(dir, FILM, "project.json");
  return { file, project: load(file).project };
};
const approved = (file: string) => ({ op: "set", look: { file, mood: "calm", approved: true } });

for (const [how, named] of [
  ["a relative path", () => "look.ts"],
  ["its whole path", (thread: string) => join(thread, FILM, "look.ts")],
] as const) {
  test(`a look given by ${how} renders in a later thread, once its own is deleted too`, async () => {
    const { dir, thread } = project();
    const one = thread("one");
    writeFileSync(join(one, FILM, "look.ts"), "export const look = 1;");
    const a = agent(one);
    await a.edit([approved(named(one))]);
    expect(film(one).project.look).toMatchObject({ file: "look.ts", approved: true, by: "user" });
    // The same look by either name is one the user has already said yes to.
    await a.edit([approved(join(one, FILM, "look.ts"))]);
    await a.edit([approved("look.ts")]);
    expect(a.asked()).toBe(1);
    keep(one, "One");
    await removeThread(dir, "one");
    expect(existsSync(one)).toBe(false);
    const { file, project: later } = film(thread("two"));
    expect(await finalYes(later, file)).toBeUndefined();
    expect(readFileSync(join(dir, FILM, "look.ts"), "utf8")).toBe("export const look = 1;");
  });
}

test("an edit mends a look an older project named through a thread that's gone", async () => {
  const { dir, thread } = project();
  const gone = join(thread("one"), FILM, "look.ts");
  await removeThread(dir, "one");
  const { file } = film(dir);
  writeFileSync(join(dir, FILM, "look.ts"), "export const look = 1;");
  edit(file, [{ op: "set", look: { file: gone, mood: "calm", approved: true, by: "user" } }]);
  saveVersion(dir);
  const two = thread("two");
  const a = agent(two);
  // The user said yes: a look that's gone doesn't stop the video (#964).
  expect(await finalYes(film(two).project, film(two).file)).toBeUndefined();
  await a.edit([{ op: "set", id: "t1", text: "Hello" }]);
  expect(film(two).project.look).toEqual({
    file: "look.ts",
    mood: "calm",
    approved: true,
    by: "user",
  });
  expect(a.asked()).toBe(0);
  expect(await finalYes(film(two).project, film(two).file)).toBeUndefined();
});

test("clearing or skipping a look in a thread still works", async () => {
  const { thread } = project();
  const one = thread("one");
  const a = agent(one);
  await a.edit([{ op: "set", look: { skipped: true } }]);
  expect(film(one).project.look).toMatchObject({ skipped: true });
  await a.edit([{ op: "set", look: null }]);
  expect(film(one).project.look).toBeUndefined();
});

test("a look in a folder of its video's is kept, and one outside the video is refused before the user is asked", async () => {
  const { dir, thread } = project();
  const one = thread("one");
  const a = agent(one);
  const put = (at: string) => {
    mkdirSync(dirname(at), { recursive: true });
    writeFileSync(at, "export const look = 1;");
    return at;
  };
  const outside = temp();
  put(join(outside, "look.ts"));
  symlinkSync(outside, join(one, FILM, "away"), "junction");
  for (const at of [
    put(join(one, "looks", "look.ts")),
    put(join(one, FILM, ".looks", "look.ts")),
    join(outside, "look.ts"),
    "../../looks/look.ts",
    "away/look.ts",
  ]) {
    await expect(a.edit([approved(at)])).rejects.toThrow("isn't in its video's own folder");
  }
  expect(a.asked()).toBe(0);
  expect(film(one).project.look).toBeUndefined();
  await a.edit([approved(put(join(one, FILM, "looks", "night", "look.ts")))]);
  expect(film(one).project.look).toMatchObject({ file: "looks/night/look.ts" });
  keep(one, "One");
  await removeThread(dir, "one");
  const { file, project: later } = film(thread("two"));
  expect(await finalYes(later, file)).toBeUndefined();
});

test("a video already saved with a look outside its folder opens and takes other edits", async () => {
  const { dir, thread } = project();
  mkdirSync(join(dir, "looks"));
  writeFileSync(join(dir, "looks", "look.ts"), "export const look = 1;");
  const look = { file: "../../looks/look.ts", mood: "calm", approved: true, by: "user" as const };
  edit(film(dir).file, [{ op: "set", look }]);
  saveVersion(dir);
  const one = thread("one");
  await agent(one).edit([{ op: "set", id: "t1", text: "Hello" }]);
  expect(film(one).project.look).toEqual(look);
  expect(film(one).project.texts[0]?.text).toBe("Hello");
});

test("a look no version can hold stays named as it was saved, through other edits and a keep", async () => {
  const { dir, thread } = project();
  const one = thread("one");
  // Approved before looks were kept, at the thread's top, by its whole path.
  const look = { file: join(one, "look.ts"), mood: "calm", approved: true, by: "user" as const };
  writeFileSync(look.file, "export const look = 1;");
  edit(film(one).file, [{ op: "set", look }]);
  saveVersion(one);
  await agent(one).edit([{ op: "set", id: "t1", text: "Hello" }]);
  expect(film(one).project.look).toEqual(look);
  keep(one, "One");
  const { file, project: later } = film(thread("two"));
  expect(await finalYes(later, file)).toBeUndefined();
  expect(film(dir).project.texts[0]?.text).toBe("Hello");
});

test("a look given through a link to the project's folder is the one in it", async () => {
  const { dir, thread } = project();
  const one = thread("one");
  const link = join(temp(), "link");
  symlinkSync(one, link, "junction");
  writeFileSync(join(one, FILM, "look.ts"), "export const look = 1;");
  await agent(one).edit([approved(join(link, FILM, "look.ts"))]);
  expect(film(one).project.look).toMatchObject({ file: "look.ts" });
  keep(one, "One");
  expect(existsSync(join(dir, FILM, "look.ts"))).toBe(true);
});
