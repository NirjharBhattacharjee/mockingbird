import { afterEach, expect, spyOn, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { edit } from "@mockingbird/timeline";
import { saveNow } from "@mockingbird/versions";
import type { Imported, State } from "@mockingbird/wire";
import { move, rename } from "../src/workspace/change-file.ts";
import { cleanup, setup } from "./workspace-setup.ts";

/** What removing and renaming a library file won't touch (#409, #439). */

const dirs: string[] = [];
afterEach(async () => {
  await cleanup();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

async function start(o: Parameters<typeof setup>[0] = {}) {
  const s = await setup(o);
  const auth = { authorization: `Bearer ${s.r.token}` };
  const state = (await (await fetch(`${s.base}/api/state`, { headers: auth })).json()) as State;
  const project = state.projects[0];
  if (!project) throw new Error("no project");
  const at = `/api/projects/${project.id}/library`;
  const from = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-change-")));
  dirs.push(from);
  const make = (name: string) => {
    writeFileSync(join(from, name), name);
    return join(from, name);
  };
  const add = async (files: string[], keep?: boolean) =>
    (await s.call(at, { files, keep })) as { status: number; json: { files: Imported[] } };
  const changing = (what: string, file: unknown) => s.call(`${at}/${what}`, file);
  const upload = async (name: string) => {
    const res = await fetch(`${s.base}/api/uploads?name=${name}`, {
      method: "POST",
      headers: { ...auth, "content-type": "application/octet-stream" },
      body: "a picture",
    });
    return ((await res.json()) as { path: string }).path;
  };
  return { project, from, make, add, changing, upload };
}

test("a library folder that's a link to the user's own folder is never changed", async () => {
  const { project, from, make, changing } = await start();
  // footage/ itself is a link to a folder of the user's videos.
  const videos = join(from, "Videos");
  mkdirSync(videos);
  writeFileSync(join(videos, "take.mov"), "the user's only take");
  rmSync(join(project.dir, "footage"), { recursive: true });
  symlinkSync(videos, join(project.dir, "footage"));
  // So is assets/.
  const assets = join(from, "Assets");
  mkdirSync(join(assets, "pictures"), { recursive: true });
  renameSync(make("logo.png"), join(assets, "pictures", "logo.png"));
  symlinkSync(assets, join(project.dir, "assets"));
  for (const what of ["remove", "rename"]) {
    for (const file of [
      { kind: "footage", name: "take.mov" },
      { kind: "pictures", name: "logo.png" },
    ]) {
      const res = await changing(what, { ...file, to: "x" });
      expect([what, res.status, res.json.error]).toEqual([
        what,
        409,
        `${file.name} is in a folder kept outside this project, so it isn't changed here.`,
      ]);
    }
  }
  expect(existsSync(join(videos, "take.mov"))).toBe(true);
  expect(existsSync(join(assets, "pictures", "logo.png"))).toBe(true);
});

test("only a copy mockingbird made, or a link, is removed: the user's own file isn't", async () => {
  const { project, make, add, changing } = await start();
  // A project opened on a folder that already held this file: it may be the only copy.
  writeFileSync(join(project.dir, "footage", "mine.mov"), "the user's own");
  const res = await changing("remove", { kind: "footage", name: "mine.mov" });
  expect([res.status, res.json.error]).toEqual([
    409,
    "mine.mov may be your only copy, so it isn't removed here.",
  ]);
  expect(existsSync(join(project.dir, "footage", "mine.mov"))).toBe(true);
  // Renaming it is fine.
  expect((await changing("rename", { kind: "footage", name: "mine.mov", to: "ours" })).status).toBe(
    200,
  );
  // A copy mockingbird made is read-only, and is removed.
  await add([make("logo.png")]);
  expect((await changing("remove", { kind: "pictures", name: "logo.png" })).status).toBe(200);
  expect(existsSync(join(project.dir, "assets", "pictures", "logo.png"))).toBe(false);
});

test("what the disk refuses, and a name Windows keeps, are said without a path", async () => {
  const { project, make, add, changing } = await start();
  await add([make("logo.png")]);
  for (const to of ["CON", "nul.png", "com1.tar.png", "LPT9"]) {
    const res = await changing("rename", { kind: "pictures", name: "logo.png", to });
    expect([to, res.status]).toEqual([to, 400]);
  }
  // A read-only folder only stops a delete or rename on POSIX. Windows ignores it, and Node
  // opens files with delete sharing, so holding the file open doesn't force a refusal either.
  if (process.platform !== "win32") {
    const folder = join(project.dir, "assets", "pictures");
    chmodSync(folder, 0o555);
    try {
      for (const [what, done] of [
        ["remove", "removed"],
        ["rename", "renamed"],
      ]) {
        const res = await changing(what as string, { kind: "pictures", name: "logo.png", to: "x" });
        expect([res.status, res.json.error]).toEqual([
          409,
          `logo.png couldn't be ${done}. It may be open in another app.`,
        ]);
      }
    } finally {
      chmodSync(folder, 0o755);
    }
  }
  // Still mockingbird's read-only copy, so it can be removed once the disk lets it.
  expect((await changing("remove", { kind: "pictures", name: "logo.png" })).status).toBe(200);
});

test("a refused file sent from a browser stays when a message carries it", async () => {
  const { add, upload } = await start();
  const sheet = await upload("sheet.xlsx");
  expect((await add([sheet], true)).json.files[0]).toHaveProperty("error");
  expect(existsSync(sheet)).toBe(true);
  // One that comes in is the library's now, so the copy it was sent as goes.
  const drop = await upload("drop.png");
  expect((await add([drop], true)).json.files[0]).toMatchObject({ name: "drop.png" });
  expect(existsSync(dirname(drop))).toBe(false);
  // Without `keep`, a refused one goes as before.
  const other = await upload("other.xlsx");
  await add([other]);
  expect(existsSync(dirname(other))).toBe(false);
});

/** Whether this computer's temporary folder ignores case, as a Mac's disk does by default. */
const caseless = (() => {
  const d = mkdtempSync(join(tmpdir(), "mb-case-"));
  dirs.push(d);
  writeFileSync(join(d, "a"), "");
  return existsSync(join(d, "A"));
})();

test.skipIf(!caseless)("a clip that names the file in other letters still uses it", async () => {
  const first = [{ op: "add", type: "clip", path: "../../FOOTAGE/A.MP4", from: 0, to: 4 }];
  const { changing } = await start({ first });
  for (const [what, done] of [
    ["remove", "removed"],
    ["rename", "renamed"],
  ]) {
    const res = await changing(what as string, { kind: "footage", name: "a.mp4", to: "b" });
    expect([res.status, res.json.error]).toEqual([
      409,
      `a.mp4 can't be ${done} while Film uses it.`,
    ]);
  }
});

test("a library file isn't changed while a video's project file can't be read", async () => {
  const { project, make, add, changing } = await start();
  await add([make("logo.png")]);
  writeFileSync(join(project.dir, "videos", "Film", "project.json"), "{ half a file");
  const res = await changing("rename", { kind: "pictures", name: "logo.png", to: "mark" });
  expect([res.status, res.json.error]).toEqual([
    409,
    "logo.png can't be renamed while the video Film can't be read.",
  ]);
  expect(existsSync(join(project.dir, "assets", "pictures", "logo.png"))).toBe(true);
});

test("a rename never replaces a file that's at the new name, and moves a link as a link", async () => {
  const { project, make, changing } = await start();
  const folder = join(project.dir, "assets", "pictures");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "one.png"), "one");
  writeFileSync(join(folder, "two.png"), "two");
  // As if two.png was made after the check that the name was free.
  expect(() => move(join(folder, "one.png"), join(folder, "two.png"))).toThrow(
    "There's already a file called two.png. Pick another name.",
  );
  expect(readFileSync(join(folder, "two.png"), "utf8")).toBe("two");
  expect(readFileSync(join(folder, "one.png"), "utf8")).toBe("one");
  // A link to the user's file is renamed itself, and still points at that file.
  const theirs = make("theirs.png");
  symlinkSync(theirs, join(folder, "linked.png"));
  const res = await changing("rename", { kind: "pictures", name: "linked.png", to: "moved" });
  expect(res.status).toBe(200);
  expect(lstatSync(join(folder, "moved.png")).isSymbolicLink()).toBe(true);
  expect(readlinkSync(join(folder, "moved.png"))).toBe(theirs);
  expect(existsSync(join(folder, "linked.png"))).toBe(false);
  expect(readFileSync(theirs, "utf8")).toBe("theirs.png");
});

test("a taken name is said as taken when both files' ids round to the same number", async () => {
  const { project } = await start();
  const folder = join(project.dir, "assets", "pictures");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "old.png"), "old");
  writeFileSync(join(folder, "Mark.PNG"), "mark");
  // As on Windows (#448): ids past 2^53 read as one number, and a read-only file isn't replaced.
  const fs = {
    lstatSync: ((path: string) => {
      const s = lstatSync(path);
      s.ino = Number(2n ** 60n);
      return s;
    }) as typeof lstatSync,
    renameSync: () => {
      throw Object.assign(new Error("EPERM: operation not permitted"), { code: "EPERM" });
    },
  };
  expect(() => rename(join(folder, "old.png"), "old.png", "Mark.PNG", fs)).toThrow(
    "There's already a file called Mark.PNG. Pick another name.",
  );
});

test("a file sent from a browser to keep stays when the project's folder is gone", async () => {
  const { project, add, upload } = await start();
  const sheet = await upload("keep.png");
  rmSync(project.dir, { recursive: true, force: true });
  expect((await add([sheet], true)).status).toBe(404);
  expect(existsSync(sheet)).toBe(true);
  const other = await upload("other.png");
  expect((await add([other])).status).toBe(404);
  expect(existsSync(dirname(other))).toBe(false);
});

/** Runs `fn` as if on Windows, where the old name of a moved read-only file is made writable to remove it. */
function onWindows(fn: () => void): void {
  const was = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", { value: "win32" });
  try {
    fn();
  } finally {
    if (was) Object.defineProperty(process, "platform", was);
  }
}

test("a rename keeps the file's last name when only putting its mode back fails", async () => {
  const { project } = await start();
  const folder = join(project.dir, "assets", "pictures");
  mkdirSync(folder, { recursive: true });
  const [one, two] = [join(folder, "one.png"), join(folder, "two.png")];
  writeFileSync(one, "one");
  const quiet = spyOn(console, "error").mockImplementation(() => {});
  let calls = 0;
  const chmod = (path: string) => {
    // The first call frees the old name; the second, after it's gone, is the one that fails.
    if (++calls === 2) throw new Error(`EPERM: ${path}`);
  };
  onWindows(() => move(one, two, chmod as typeof chmodSync));
  quiet.mockRestore();
  expect(calls).toBe(2);
  expect(existsSync(one)).toBe(false);
  expect(readFileSync(two, "utf8")).toBe("one");
});

test("a rename that can't free the old name drops the new one, so the file stays put", async () => {
  const { project } = await start();
  const folder = join(project.dir, "assets", "pictures");
  mkdirSync(folder, { recursive: true });
  const [one, two] = [join(folder, "one.png"), join(folder, "two.png")];
  writeFileSync(one, "one");
  const chmod = () => {
    throw new Error("EPERM");
  };
  onWindows(() => expect(() => move(one, two, chmod as typeof chmodSync)).toThrow("EPERM"));
  expect(readFileSync(one, "utf8")).toBe("one");
  expect(existsSync(two)).toBe(false);
});

test("a file only an older version of a video uses isn't removed (#440)", async () => {
  const { project, make, add, changing } = await start();
  await add([make("logo.png")]);
  const file = join(project.dir, "videos", "Film", "project.json");
  const pic = { op: "add", type: "insert", path: "../../assets/pictures/logo.png", clip: "c1" };
  edit(file, [{ ...pic, from: 0, to: 1 }]);
  saveNow(project.dir, "With the logo");
  edit(file, [{ op: "remove", id: "b2" }]);
  saveNow(project.dir, "Without it");
  expect(readFileSync(file, "utf8")).not.toContain("logo.png");
  const res = await changing("remove", { kind: "pictures", name: "logo.png" });
  expect([res.status, res.json.error]).toEqual([
    409,
    "logo.png can't be removed while an older version of Film uses it.",
  ]);
  expect(existsSync(join(project.dir, "assets", "pictures", "logo.png"))).toBe(true);
});

test("a picture or font a graphic's page loads isn't removed (#440)", async () => {
  const { project, make, add, changing } = await start();
  await add([make("logo.png"), make("Brand Sans.ttf"), make("spare.png")]);
  const page = join(project.dir, "videos", "Film", "motion");
  mkdirSync(page, { recursive: true });
  writeFileSync(join(page, "title.html"), `<img src="../../../assets/pictures/logo.png">`);
  const css = `@font-face { src: url("../../../assets/fonts/Brand%20Sans.ttf"); }`;
  writeFileSync(join(page, "title.css"), css);
  for (const [kind, name, by] of [
    ["pictures", "logo.png", "title.html"],
    ["fonts", "Brand Sans.ttf", "title.css"],
  ]) {
    const res = await changing("remove", { kind, name });
    expect([res.status, res.json.error]).toEqual([
      409,
      `${name} can't be removed while the graphic ${by} uses it.`,
    ]);
  }
  expect((await changing("remove", { kind: "pictures", name: "spare.png" })).status).toBe(200);
});

test("a page naming a file that ends in the name doesn't hold the file (#440)", async () => {
  const { project, make, add, changing } = await start();
  await add([make("logo.png"), make("footer-logo.png")]);
  const page = join(project.dir, "videos", "Film", "motion");
  mkdirSync(page, { recursive: true });
  writeFileSync(join(page, "end.html"), `<img src="../../../assets/pictures/footer-logo.png">`);
  expect((await changing("remove", { kind: "pictures", name: "logo.png" })).status).toBe(200);
});

test("an older graphic's JSON naming a file isn't an older version of a video (#440)", async () => {
  const { project, make, add, changing } = await start();
  await add([make("logo.png")]);
  const props = join(project.dir, "videos", "Film", "motion", "props.json");
  mkdirSync(dirname(props), { recursive: true });
  writeFileSync(props, JSON.stringify({ src: "../../../assets/pictures/logo.png" }));
  saveNow(project.dir, "A graphic with the logo");
  rmSync(props);
  saveNow(project.dir, "Without it");
  expect((await changing("remove", { kind: "pictures", name: "logo.png" })).status).toBe(200);
});

test("a font a text is set in by its name is in use; a pinned family of that name isn't (#440)", async () => {
  const { project, make, add, changing } = await start();
  await add([make("Brand Sans.ttf"), make("Inter.ttf")]);
  const text = { op: "add", type: "text", text: "Hi", clip: "c1", from: 0, to: 1 };
  edit(join(project.dir, "videos", "Film", "project.json"), [
    { ...text, font: "brand sans" },
    { ...text, font: "Inter" },
  ]);
  const res = await changing("remove", { kind: "fonts", name: "Brand Sans.ttf" });
  expect([res.status, res.json.error]).toEqual([
    409,
    "Brand Sans.ttf can't be removed while Film uses it.",
  ]);
  // A pinned Inter wins over the library's Inter.ttf, so the text isn't set in the file.
  expect((await changing("remove", { kind: "fonts", name: "Inter.ttf" })).status).toBe(200);
});

// Windows file names can't hold a quote or backslash, so the case can't arise there.
test.skipIf(process.platform === "win32")(
  "a file whose name JSON saves escaped is found in an older version (#440)",
  async () => {
    const { project, make, add, changing } = await start();
    const name = 'lo"go.png';
    await add([make(name)]);
    const file = join(project.dir, "videos", "Film", "project.json");
    const pic = { op: "add", type: "insert", path: `../../assets/pictures/${name}`, clip: "c1" };
    edit(file, [{ ...pic, from: 0, to: 1 }]);
    saveNow(project.dir, "With the logo");
    edit(file, [{ op: "remove", id: "b2" }]);
    saveNow(project.dir, "Without it");
    const res = await changing("remove", { kind: "pictures", name });
    expect([res.status, res.json.error]).toEqual([
      409,
      `${name} can't be removed while an older version of Film uses it.`,
    ]);
  },
);

test("a file a video starts using while older versions are searched isn't removed (#440)", async () => {
  const { project, make, add, changing } = await start();
  await add([make("logo.png")]);
  saveNow(project.dir, "Before the logo");
  const file = join(project.dir, "videos", "Film", "project.json");
  const real = Bun.spawn.bind(Bun);
  // A hand edit lands while git searches the versions.
  const spawn = spyOn(Bun, "spawn").mockImplementation(((cmd: string[], o: object) => {
    if (cmd.includes("grep")) {
      const pic = { op: "add", type: "insert", path: "../../assets/pictures/logo.png", clip: "c1" };
      edit(file, [{ ...pic, from: 0, to: 1 }]);
    }
    return real(cmd, o);
  }) as typeof Bun.spawn);
  try {
    const res = await changing("remove", { kind: "pictures", name: "logo.png" });
    expect([res.status, res.json.error]).toEqual([
      409,
      "logo.png can't be removed while Film uses it.",
    ]);
  } finally {
    spawn.mockRestore();
  }
  expect(existsSync(join(project.dir, "assets", "pictures", "logo.png"))).toBe(true);
});

test("a file that goes while older versions are searched is said as not there, without a path", async () => {
  const { project, make, add, changing } = await start();
  await add([make("logo.png")]);
  saveNow(project.dir, "Before the logo");
  const here = join(project.dir, "assets", "pictures", "logo.png");
  const real = Bun.spawn.bind(Bun);
  // Another page, or the user in Finder, removes it while git searches the versions.
  const spawn = spyOn(Bun, "spawn").mockImplementation(((cmd: string[], o: object) => {
    if (cmd.includes("grep") && existsSync(here)) {
      chmodSync(here, 0o644); // read-only, which Windows won't delete
      rmSync(here);
    }
    return real(cmd, o);
  }) as typeof Bun.spawn);
  try {
    for (const what of ["remove", "rename"]) {
      const res = await changing(what, { kind: "pictures", name: "logo.png", to: "mark.png" });
      expect([what, res.status, res.json.error]).toEqual([
        what,
        404,
        "That file isn't in this project's library.",
      ]);
      await add([make("logo.png")]); // back for the next try
    }
  } finally {
    spawn.mockRestore();
  }
});
