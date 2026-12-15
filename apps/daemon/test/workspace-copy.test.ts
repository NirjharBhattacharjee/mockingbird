import { afterEach, expect, spyOn, test } from "bun:test";
import * as crypto from "node:crypto";
import {
  chmodSync,
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import * as fsp from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { copyNew, importFile } from "../src/workspace/library.ts";
import { workspaceDb } from "../src/workspace/projects.ts";
import { copyOut } from "../src/workspace/renders.ts";
import { startServer } from "../src/workspace/server.ts";
import { cleanup, setup } from "./workspace-setup.ts";

/** The copies into a project that don't hold the server (#458): what can go wrong meanwhile. */

const dirs: string[] = [];
const spies: { mockRestore(): void }[] = [];
afterEach(async () => {
  for (const s of spies.splice(0)) s.mockRestore();
  await cleanup();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const temp = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-copy-")));
  dirs.push(d);
  return d;
};
const file = (path: string, text: string) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
};
/** A finished render in a thread folder's video: its moov box, then `tail`. */
const render = (dir: string, video: string, tail: string) =>
  file(join(dir, "videos", video, "project-render-1.mp4"), `\0\0\0\x08moov${tail}`);

/**
 * Holds the first copy once it's made, until `release`; `holding` says it has begun. A clone is
 * refused, so on every OS what's held is a copy (#599).
 */
function heldCopy() {
  let release = () => {};
  const held = new Promise<void>((r) => {
    release = r;
  });
  const copy = fsp.copyFile;
  let calls = 0;
  spies.push(
    spyOn(fsp, "copyFile").mockImplementation(async (...a) => {
      if (forced(...a)) throw Object.assign(new Error("ENOTSUP"), { code: "ENOTSUP" });
      const first = calls++ === 0;
      await copy(...a);
      if (first) await held;
    }),
  );
  return { release: () => release(), holding: () => calls > 0 };
}

test("two imports of one name in the same millisecond don't touch each other's copy", async () => {
  const project = temp();
  mkdirSync(join(project, "footage"));
  const a = file(join(temp(), "take.mp4"), "one");
  const b = file(join(temp(), "take.mp4"), "the other");
  spies.push(spyOn(Date, "now").mockReturnValue(1_700_000_000_000));
  const { release } = heldCopy();
  const first = importFile(project, a);
  const second = await importFile(project, b);
  release();
  expect(second.path).toBe(join("footage", "take.mp4"));
  expect((await first).path).toBe(join("footage", "take-2.mp4"));
  expect(readdirSync(join(project, "footage")).sort()).toEqual(["take-2.mp4", "take.mp4"]);
});

test("a copy never removes a hidden file it didn't make", async () => {
  const dir = temp();
  const from = file(join(temp(), "take.mp4"), "one");
  const id = "00000000-0000-0000-0000-000000000000";
  spies.push(spyOn(Date, "now").mockReturnValue(1_700_000_000_000));
  spies.push(spyOn(crypto, "randomUUID").mockReturnValue(id));
  const theirs = file(join(dir, `.1700000000000-${id}.part`), "theirs");
  await expect(copyNew(from, join(dir, "take.mp4"))).rejects.toThrow("EEXIST");
  expect(readFileSync(theirs, "utf8")).toBe("theirs");
});

test("only a disk with no hard links gets a rename: another failure of `link` is thrown", async () => {
  const dir = temp();
  const from = file(join(temp(), "take.mp4"), "one");
  const fails = (code: string) => {
    const spy = spyOn(fsp, "link").mockRejectedValue(Object.assign(new Error(code), { code }));
    spies.push(spy);
  };
  fails("EIO");
  await expect(copyNew(from, join(dir, "take.mp4"))).rejects.toThrow("EIO");
  expect(readdirSync(dir)).toEqual([]);
  fails("EPERM");
  await copyNew(from, join(dir, "take.mp4"));
  expect(readdirSync(dir)).toEqual(["take.mp4"]);
});

test("a read-only file comes in, and only its real name is left (#477)", async () => {
  const project = temp();
  const from = file(join(temp(), "take.mp4"), "one");
  chmodSync(from, 0o444);
  expect((await importFile(project, from)).path).toBe(join("footage", "take.mp4"));
  expect(readdirSync(join(project, "footage"))).toEqual(["take.mp4"]);
});

test("an import whose hidden name won't go still succeeds", async () => {
  const project = temp();
  const from = file(join(temp(), "take.mp4"), "one");
  spies.push(
    spyOn(fsp, "rm").mockRejectedValue(Object.assign(new Error("EPERM"), { code: "EPERM" })),
  );
  expect((await importFile(project, from)).path).toBe(join("footage", "take.mp4"));
  expect(readFileSync(join(project, "footage", "take.mp4"), "utf8")).toBe("one");
});

test("a project deleted while its renders are copied out isn't made again (#415)", async () => {
  const dir = temp();
  const project = temp();
  render(dir, "a", "a");
  render(dir, "b", "bb");
  const link = fsp.link;
  let first = true;
  spies.push(
    spyOn(fsp, "link").mockImplementation(async (...a) => {
      await link(...a);
      if (first) rmSync(project, { recursive: true, force: true });
      first = false;
    }),
  );
  expect(await copyOut(dir, project)).toBe(true);
  expect(existsSync(project)).toBe(false);
});

test("deleting a thread waits for a render still being copied out of it", async () => {
  const { call, thread, dir } = await setup();
  const project = temp();
  render(dir, "Film", "a");
  // To another disk: no clone and no hard link, so the render is copied.
  const { release, holding } = heldCopy();
  const noLink = fail("link", "EXDEV", () => true);
  const copy = copyOut(dir, project);
  while (!holding()) await Bun.sleep(5);
  expect(noLink).toHaveBeenCalled();
  let deleted = false;
  const deleting = call(`/api/threads/${thread}/delete`, {}).then((r) => {
    deleted = true;
    return r;
  });
  await Bun.sleep(200);
  expect(deleted).toBe(false);
  expect(existsSync(dir)).toBe(true);
  release();
  expect((await deleting).status).toBe(200);
  expect(await copy).toBe(true);
  expect(existsSync(dir)).toBe(false);
  expect(readdirSync(join(project, "renders"))).toEqual(["Film.mp4"]);
});

test("a start removes the hidden copies a crash left over an hour ago, and nothing else", async () => {
  const { home } = await setup();
  const db = workspaceDb(home);
  const project = db.projects()[0]?.dir ?? "";
  db.close();
  const part = (folder: string, begun: number) =>
    file(join(project, folder, `.${begun}-${crypto.randomUUID()}.part`), "half");
  const old = Date.now() - 2 * 3_600_000;
  const left = [part("footage", old), part(join("assets", "music"), old), part("renders", old)];
  const kept = [part("footage", Date.now()), file(join(project, "footage", ".mine.part"), "mine")];
  const r = await startServer({ home, agents: [] });
  await r.stop();
  expect(left.filter(existsSync)).toEqual([]);
  expect(kept.filter(existsSync)).toEqual(kept);
});

/** Fails `fsp[name]` with `code` when `when` holds for its arguments. */
function fail(name: "copyFile" | "link", code: string, when: (...a: unknown[]) => boolean) {
  const real = (name === "link" ? fsp.link : fsp.copyFile) as (...a: unknown[]) => Promise<void>;
  const spy = spyOn(fsp, name).mockImplementation((async (...a: unknown[]) => {
    if (when(...a)) throw Object.assign(new Error(code), { code });
    return real(...a);
  }) as never);
  spies.push(spy);
  return spy;
}
/** Whether the temp folder's disk makes a clone. */
const clones = () => {
  const a = file(join(temp(), "a"), "x");
  try {
    copyFileSync(a, `${a}.clone`, constants.COPYFILE_FICLONE_FORCE);
    return true;
  } catch {
    return false;
  }
};
const forced = (...a: unknown[]) => ((a[2] as number) & constants.COPYFILE_FICLONE_FORCE) !== 0;

/** Copies out `dir`'s render "Film", and what the thread's and the project's files are. */
async function stored(dir: string) {
  const project = temp();
  const from = render(dir, "Film", "a");
  expect(await copyOut(dir, project)).toBe(true);
  const to = join(project, "renders", "Film.mp4");
  expect(readFileSync(to, "utf8")).toBe(readFileSync(from, "utf8"));
  // `same` still knows it: a second copy out makes nothing.
  expect(await copyOut(dir, project)).toBe(false);
  expect(readdirSync(join(project, "renders"))).toEqual(["Film.mp4"]);
  // bigint: an NTFS file id is past 2 ** 53, where two new files' ids can round to one number (#599).
  return { from: statSync(from, { bigint: true }), to: statSync(to, { bigint: true }) };
}

test("a render is cloned where the disk clones, else linked: one file on disk (#583)", async () => {
  const { from, to } = await stored(temp());
  const linked = to.ino === from.ino;
  // So a CI log says which path ran on its disk.
  console.log(`copy out on this disk: ${linked ? "linked" : "cloned or copied"}`);
  // A link is one file with two names; a clone is a second file sharing the first's blocks.
  expect(from.nlink).toBe(linked ? 2n : 1n);
  // Bun can't clone on Windows, and a whole copy there would double the disk the render takes.
  if (process.platform === "win32") expect(linked).toBe(true);
  // Where the temp folder's disk clones (a Mac's APFS, unless TMPDIR points elsewhere), a link
  // means the clone was lost.
  if (process.platform === "darwin" && clones()) expect(linked).toBe(false);
});

test("a disk that can't clone gets a link, not a copy (#583)", async () => {
  fail("copyFile", "ENOTSUP", forced);
  const { from, to } = await stored(temp());
  expect([to.ino, from.nlink]).toEqual([from.ino, 2n]);
  expect(to.mode).toBe(from.mode);
});

test("a disk with neither clones nor links gets a copy (#583)", async () => {
  fail("copyFile", "ENOTSUP", forced);
  fail("link", "EXDEV", () => true);
  const { from, to } = await stored(temp());
  expect(to.ino).not.toBe(from.ino);
  expect(to.mtimeMs / 1000n).toBe(from.mtimeMs / 1000n);
});
