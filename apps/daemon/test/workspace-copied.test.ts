import { afterEach, expect, spyOn, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import * as fsp from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { State } from "@mockingbird/wire";
import { copiedIn, noteCopies } from "../src/workspace/copied.ts";
import { workspaceDb } from "../src/workspace/projects.ts";
import { copiesDone, copyOut } from "../src/workspace/renders.ts";
import { aged, MP4 } from "./workspace-previews.test.ts";
import { cleanup, setup, until } from "./workspace-setup.ts";

/** A finished video the user took out of the project's `renders/` stays out (#960). */

const dirs: string[] = [];
const temp = () => {
  const d = mkdtempSync(join(tmpdir(), "mb-copied-"));
  dirs.push(d);
  return d;
};
afterEach(async () => {
  await cleanup();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

test("a finished video removed or moved away isn't copied back after the next turn, and a new one is (#960)", async () => {
  const { r, base, call, thread, home, file, draft, engine } = await setup();
  const db = workspaceDb(home);
  const project = db.projects()[0]?.dir ?? "";
  db.close();
  const out = join(project, "renders");
  const make = (n: number, text = MP4) =>
    writeFileSync(join(dirname(file), `project-render-${n}.mp4`), text);
  const headers = { authorization: `Bearer ${r.token}` };
  const turn = async () => {
    expect((await call(`/api/threads/${thread}/send`, { text: "go" })).status).toBe(200);
    await until(async () => {
      const s = (await (await fetch(`${base}/api/state`, { headers })).json()) as State;
      return !s.projects.some((p) => p.threads.some((t) => t.running));
    });
    await copiesDone();
  };
  make(1);
  await turn();
  expect(readdirSync(out)).toEqual(["Film.mp4"]);
  rmSync(join(out, "Film.mp4"));
  await turn();
  expect(readdirSync(out)).toEqual([]);

  make(2, `${MP4} two`);
  await turn();
  expect(readdirSync(out)).toEqual(["Film.mp4"]);
  renameSync(join(out, "Film.mp4"), join(project, "Mine.mp4"));
  // The page's own full video goes the same way, and brings neither back.
  expect((await draft()).status).toBe(200);
  await until(() => engine.asked.length === 1);
  engine.asked[0]?.finish();
  expect((await call(`/api/threads/${thread}/stop-render`, {})).status).toBe(200);
  await call(`/api/threads/${thread}/render`, { video: "Film", full: true });
  await until(() => engine.asked.length === 2);
  engine.asked[1]?.finish();
  await turn();
  expect(readdirSync(out)).toEqual([]);

  // A new render under an old one's name is a new video.
  make(1, `${MP4} again`);
  await turn();
  expect(readdirSync(out)).toEqual(["Film.mp4"]);
});

/** A thread's folder with one finished video, its project's, and a workspace to note copies in. */
function one() {
  const [dir, project] = [temp(), temp()];
  const file = join(dir, "videos", "Film", "project-render-1.mp4");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, MP4);
  const ws = workspaceDb(temp());
  return { dir, project, file, ws, out: join(project, "renders") };
}

test("a copy that failed is tried again (#960)", async () => {
  const { dir, project, ws, out } = one();
  const no = async () => {
    throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" });
  };
  const spies = [
    spyOn(fsp, "copyFile").mockImplementation(no),
    spyOn(fsp, "link").mockImplementation(no),
    spyOn(console, "error").mockImplementation(() => {}),
  ];
  expect(await copyOut(dir, project, copiedIn(ws, "p"))).toBe(false);
  for (const s of spies) s.mockRestore();
  expect(await copyOut(dir, project, copiedIn(ws, "p"))).toBe(true);
  expect(readdirSync(out)).toEqual(["Film.mp4"]);
  ws.close();
});

test("a copy from before copies were noted isn't made again, removed or not (#960)", async () => {
  const { dir, project, file, ws, out } = one();
  aged(file, 60_000);
  // The first start after the update. A later one doesn't move the time.
  noteCopies(ws);
  const since = ws.setting("renders-copied-since");
  await Bun.sleep(5);
  noteCopies(ws);
  expect(ws.setting("renders-copied-since")).toBe(since as string);
  expect(await copyOut(dir, project, copiedIn(ws, "p"))).toBe(false);
  expect(existsSync(out)).toBe(false);
  // One finished since is.
  aged(file, -1000);
  expect(await copyOut(dir, project, copiedIn(ws, "p"))).toBe(true);
  ws.close();
});

test("a copy made but not noted, as when mockingbird closed, is noted when it's next seen (#960)", async () => {
  const { dir, project, ws, out } = one();
  expect(await copyOut(dir, project)).toBe(true);
  expect(await copyOut(dir, project, copiedIn(ws, "p"))).toBe(false);
  rmSync(join(out, "Film.mp4"));
  expect(await copyOut(dir, project, copiedIn(ws, "p"))).toBe(false);
  expect(readdirSync(out)).toEqual([]);
  ws.close();
});
