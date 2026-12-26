import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import {
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import type { Imported, Library, State } from "@mockingbird/wire";
import { keyOf, PROBES_AT_ONCE, tagsOf } from "../src/workspace/probe.ts";
import { workspaceDb } from "../src/workspace/projects.ts";
import { cleanup, setup } from "./workspace-setup.ts";

/** How the library listing runs ffprobe (#458, #580). */

setDefaultTimeout(20_000);
const dirs: string[] = [];
const PATH = process.env.PATH;
afterEach(async () => {
  process.env.PATH = PATH;
  await cleanup();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

async function start() {
  const s = await setup();
  const get = (path: string) =>
    fetch(s.base + path, { headers: { authorization: `Bearer ${s.r.token}` } });
  const state = (await (await get("/api/state")).json()) as State;
  const project = state.projects[0];
  if (!project) throw new Error("no project");
  const at = `/api/projects/${project.id}/library`;
  const list = async () => (await (await get(at)).json()) as Library;
  const add = async (files: string[]) => (await s.call(at, { files })).json.files as Imported[];
  const tmp = () => {
    const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-probe-")));
    dirs.push(d);
    return d;
  };
  return { home: s.home, project, list, add, tmp };
}

/** A stand-in ffprobe in `bin` that logs when it starts and ends, takes `ms` and exits `code`. */
function fakeFfprobe(bin: string, ms = 0, code = 0) {
  const log = join(bin, "log");
  writeFileSync(log, "");
  const fake = join(bin, "probe.ts");
  writeFileSync(
    fake,
    `import { appendFileSync } from "node:fs";
appendFileSync(${JSON.stringify(log)}, "s");
await Bun.sleep(${ms});
appendFileSync(${JSON.stringify(log)}, "e");
console.log('{"streams":[{"codec_type":"video"}],"format":{"duration":"2"}}');
process.exit(${code});`,
  );
  const bun = JSON.stringify(process.execPath);
  if (process.platform === "win32") {
    writeFileSync(join(bin, "ffprobe.cmd"), `@${bun} "${fake}" %*\r\n`);
  } else {
    writeFileSync(join(bin, "ffprobe"), `#!/bin/sh\nexec ${bun} "${fake}" "$@"\n`, { mode: 0o755 });
  }
  const read = () => readFileSync(log, "utf8");
  return { read, runs: () => read().split("s").length - 1 };
}

test("a big library is read by a few ffprobes at a time, not one per file at once (#458)", async () => {
  const { list, project, tmp } = await start();
  const bin = tmp();
  const fake = fakeFfprobe(bin, 150);
  const footage = join(project.dir, "footage");
  for (let i = 0; i < 20; i++) writeFileSync(join(footage, `take-${i}.mp4`), `take ${i}`);
  process.env.PATH = `${bin}${delimiter}${PATH}`;
  expect((await list()).items.length).toBe(21);
  // Each "s" starts one, each "e" ends one: the most at once is the deepest the log goes.
  let now = 0;
  let most = 0;
  for (const c of fake.read()) {
    now += c === "s" ? 1 : -1;
    most = Math.max(most, now);
  }
  expect(fake.runs()).toBe(21);
  expect(most).toBeGreaterThan(1);
  expect(most).toBeLessThanOrEqual(PROBES_AT_ONCE);
});

test("an ffprobe that couldn't be run is tried again, so one installed later is used (#580)", async () => {
  const { list, tmp } = await start();
  const bin = tmp();
  process.env.PATH = bin; // no ffprobe anywhere
  expect((await list()).items[0]?.seconds).toBeUndefined();
  const fake = fakeFfprobe(bin);
  process.env.PATH = `${bin}${delimiter}${PATH}`;
  expect((await list()).items[0]?.seconds).toBe(2);
  expect((await list()).items[0]?.seconds).toBe(2);
  expect(fake.runs()).toBe(1);
});

test("a file ffprobe can't read isn't probed again (#580)", async () => {
  const { list, tmp } = await start();
  const bin = tmp();
  const fake = fakeFfprobe(bin, 0, 1);
  process.env.PATH = `${bin}${delimiter}${PATH}`;
  expect((await list()).items[0]?.seconds).toBeUndefined();
  expect((await list()).items[0]?.seconds).toBeUndefined();
  expect(fake.runs()).toBe(1);
});

test("an imported clip is probed once, not again when it's listed (#580)", async () => {
  const { list, add, tmp } = await start();
  const bin = tmp();
  const fake = fakeFfprobe(bin);
  process.env.PATH = `${bin}${delimiter}${PATH}`;
  await list(); // the clip the project already has
  const before = fake.runs();
  const take = join(tmp(), "take.mp4");
  writeFileSync(take, "a take");
  expect(await add([take])).toEqual([{ file: take, kind: "footage", name: "take.mp4" }]);
  expect((await list()).items.find((i) => i.name === "take.mp4")?.seconds).toBe(2);
  expect(fake.runs() - before).toBe(1);
});

test("a length read once is kept for the next start, and only for the file it's of (#943)", async () => {
  const { home, list, project, tmp } = await start();
  const bin = tmp();
  const fake = fakeFfprobe(bin);
  process.env.PATH = `${bin}${delimiter}${PATH}`;
  const db = workspaceDb(home);
  const key = `library-lengths:${project.id}`;
  const as = (lengths: Record<string, number>) => JSON.stringify({ by: 2, lengths });
  const kept = () => JSON.parse(db.setting(key) ?? as({})).lengths as Record<string, number>;
  const seconds = async (name: string) =>
    (await list()).items.find((i) => i.name === name)?.seconds;
  const real = (name: string) => realpathSync.native(join(project.dir, "footage", name));

  expect(await seconds("a.mp4")).toBe(2);
  expect(kept()).toEqual({ [keyOf(real("a.mp4"))]: 2 });

  // As a start finds it: a file this process hasn't read, its length kept by the one before.
  const later = join(project.dir, "footage", "b.mp4");
  writeFileSync(later, "another take");
  db.setSetting(key, as({ ...kept(), [keyOf(real("b.mp4"))]: 7 }));
  const before = fake.runs();
  expect(await seconds("b.mp4")).toBe(7);
  expect(fake.runs()).toBe(before);

  // Replaced under its name, it's read again, and nothing is left of what it was.
  writeFileSync(later, "a longer take than the last");
  expect(await seconds("b.mp4")).toBe(2);
  expect(kept()).toEqual({ [keyOf(real("a.mp4"))]: 2, [keyOf(real("b.mp4"))]: 2 });
  rmSync(later);
  await list();
  expect(kept()).toEqual({ [keyOf(real("a.mp4"))]: 2 });

  // Kept before a stream whose clock starts again had its whole length (#1232): read again.
  const c = join(project.dir, "footage", "c.mp4");
  writeFileSync(c, "one more take");
  db.setSetting(key, JSON.stringify({ [keyOf(real("c.mp4"))]: 7 }));
  expect(await seconds("c.mp4")).toBe(2);
  rmSync(c);

  // Damaged, it's only read again and written anew.
  db.setSetting(key, "{");
  expect(await seconds("a.mp4")).toBe(2);
  expect(Object.keys(kept())).toHaveLength(1);
  db.close();
});

test("a file that couldn't be read isn't remembered for the next start (#943)", async () => {
  const { home, list, project, tmp } = await start();
  const bin = tmp();
  fakeFfprobe(bin, 0, 1);
  process.env.PATH = `${bin}${delimiter}${PATH}`;
  expect((await list()).items[0]?.seconds).toBeUndefined();
  const db = workspaceDb(home);
  expect(db.setting(`library-lengths:${project.id}`)).toBeUndefined();
  db.close();
});

test("a file's colour tags are read once, until it changes or a read fails (#943)", async () => {
  const { tmp } = await start();
  const bin = tmp();
  const file = join(tmp(), "take.mp4");
  writeFileSync(file, "a take");
  process.env.PATH = `${bin}${delimiter}${PATH}`;
  const failing = fakeFfprobe(bin, 0, 1);
  await expect(tagsOf(file)).rejects.toThrow();
  await expect(tagsOf(file)).rejects.toThrow();
  expect(failing.runs()).toBe(2);
  const fake = fakeFfprobe(bin);
  await Promise.all([tagsOf(file), tagsOf(file)]);
  expect(await tagsOf(file)).toEqual({ range: "tv", matrix: "", boxed: false });
  expect(fake.runs()).toBe(1);
  writeFileSync(file, "another take, put under its name");
  await tagsOf(file);
  expect(fake.runs()).toBe(2);
});

test("a file replaced by one of the same size and time is read again (#943)", async () => {
  const { home, list, project, tmp } = await start();
  const bin = tmp();
  const fake = fakeFfprobe(bin);
  process.env.PATH = `${bin}${delimiter}${PATH}`;
  const file = join(project.dir, "footage", "a.mp4");
  const { size } = statSync(file);
  const then = new Date("2026-01-01T00:00:00Z");
  utimesSync(file, then, then);
  await list();
  const db = workspaceDb(home);
  const kept = () => db.setting(`library-lengths:${project.id}`);
  const [before, runs] = [kept(), fake.runs()];
  await Bun.sleep(20); // so its change time isn't the first one's
  writeFileSync(file, "x".repeat(size));
  utimesSync(file, then, then);
  await list();
  expect(fake.runs()).toBe(runs + 1);
  expect(kept()).not.toBe(before);
  db.close();
});
