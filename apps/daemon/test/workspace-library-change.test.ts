import { afterEach, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Imported, State } from "@mockingbird/wire";
import { cleanup, setup } from "./workspace-setup.ts";

/** What removing and renaming a library file won't touch (#409, #439). */

const dirs: string[] = [];
afterEach(async () => {
  await cleanup();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

async function start() {
  const s = await setup();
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
