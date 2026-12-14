import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import type { Imported, Library, State } from "@mockingbird/wire";
import { PROBES_AT_ONCE } from "../src/workspace/probe.ts";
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
  return { project, list, add, tmp };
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
