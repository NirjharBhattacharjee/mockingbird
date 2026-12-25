import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scripted } from "@mockingbird/agents";
import { edit } from "@mockingbird/timeline";
import { saveVersion, versions } from "@mockingbird/versions";
import type { ThreadVideo } from "@mockingbird/wire";
import { workspaceDb } from "../src/workspace/projects.ts";
import { type Running, startServer } from "../src/workspace/server.ts";
import { still } from "../src/workspace/stills.ts";
import { NO_PICTURE } from "./workspace-setup.ts";

/**
 * Review's versions that had no picture or the wrong words (#568): a grade
 * by hand, footage with few frames, more than a page of versions, a thread
 * with several videos, a damaged project file and a thread whose files are
 * gone.
 */

const dirs: string[] = [];
const servers: Running[] = [];
const temp = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-review-")));
  dirs.push(d);
  return d;
};
afterEach(async () => {
  for (const s of servers.splice(0)) await s.stop();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** A project with `footage/a.mp4` (not a video) and one thread of it. */
async function setup() {
  const home = temp();
  process.env.MOCKINGBIRD_PROJECTS = temp();
  const r = await startServer({ home, port: 0, agents: [scripted()] });
  servers.push(r);
  const base = `http://127.0.0.1:${r.port}`;
  const auth = { authorization: `Bearer ${r.token}` };
  const get = (path: string) => fetch(base + path, { headers: auth });
  const post = async (path: string, body: unknown) =>
    (await (
      await fetch(base + path, {
        method: "POST",
        headers: { ...auth, "content-type": "application/json" },
        body: JSON.stringify(body),
      })
    ).json()) as Record<string, string>;
  const folder = join(temp(), "Film");
  mkdirSync(join(folder, "footage"), { recursive: true });
  writeFileSync(join(folder, "footage", "a.mp4"), "not a video");
  const file = join(folder, "videos", "Film", "project.json");
  edit(file, [{ op: "add", type: "clip", path: "../../footage/a.mp4", from: 0, to: 4 }]);
  const project = (await post("/api/projects", { folder })).project ?? "";
  const id = (await post(`/api/projects/${project}/threads`, {})).thread ?? "";
  const db = workspaceDb(home);
  const dir = db.thread(id)?.dir ?? "";
  db.close();
  const seen = async (shown?: number) =>
    (await (
      await get(`/api/threads/${id}/video${shown ? `?shown=${shown}` : ""}`)
    ).json()) as ThreadVideo;
  return { get, dir, mine: join(dir, "videos", "Film", "project.json"), seen };
}

const texts = (v: ThreadVideo, n = 0) => v.versions[n]?.changes.map((c) => c.text);

test("a grade by hand says so, with its before and after through each grade", async () => {
  const { get, mine, dir, seen } = await setup();
  edit(mine, [{ op: "set", id: "c1", effects: [{ name: "grade", exposure: 0.5 }] }]);
  saveVersion(dir);
  const [c] = (await seen()).versions[0]?.changes ?? [];
  expect(c?.text).toBe("Clip 1 (a.mp4) at 0:00.0 graded");
  expect(c?.before).toEndWith("still?file=footage%2Fa.mp4&t=0");
  expect(c?.after).toBe(`${c?.before}&grade=${encodeURIComponent('{"exposure":0.5}')}`);
  // The route reads that grade: the fake footage has no frame, so no picture, but no 400.
  expect((await get(c?.after ?? "")).status).toBe(NO_PICTURE);
});

// 31 saved versions, each several git runs: past Bun's 5 s on a busy macOS runner (#615), and
// 7-16 s on a Windows runner, past 22 s on a slow one (#670).
test("past the first page, versions say how many there are, and more can be listed", async () => {
  const { dir, mine, seen } = await setup();
  for (let n = 1; n <= 31; n++) {
    edit(mine, [{ op: "trim", id: "c1", to: 4 - n / 100 }]);
    saveVersion(dir);
  }
  const all = versions(dir, 1000).length;
  expect(all).toBeGreaterThan(31);
  const first = await seen();
  expect(first.versions.length).toBe(30);
  expect(first.count).toBe(all);
  const more = await seen(60);
  expect(more.versions.length).toBe(all);
  expect(more.count).toBeUndefined();
  // The oldest listed is said from the one before it, as the newest are.
  expect(more.versions.at(-2)?.changes.length).toBeGreaterThan(0);
}, 60_000);

test("with several videos, each change says which it's in; with one, none does", async () => {
  const { dir, mine, seen } = await setup();
  edit(mine, [{ op: "trim", id: "c1", to: 3 }]);
  saveVersion(dir);
  expect(texts(await seen())).toEqual(["Clip 1 (a.mp4) trimmed 1s shorter: ends 1s earlier"]);
  edit(join(dir, "videos", "Two", "project.json"), [
    { op: "add", type: "clip", path: "../../footage/a.mp4", from: 0, to: 1 },
  ]);
  saveVersion(dir);
  edit(mine, [{ op: "trim", id: "c1", to: 2 }]);
  saveVersion(dir);
  const v = await seen();
  expect(texts(v)).toEqual(["In Film: Clip 1 (a.mp4) trimmed 1s shorter: ends 1s earlier"]);
  expect(texts(v, 1)).toEqual(["In Two: Clip 1 added at 0:00.0 (a.mp4, 0s to 1s)"]);
});

test("a damaged project file and its repair are said as such", async () => {
  const { dir, mine, seen } = await setup();
  const good = readFileSync(mine, "utf8");
  writeFileSync(mine, "{ not json");
  saveVersion(dir);
  writeFileSync(mine, good);
  saveVersion(dir);
  const v = await seen();
  expect(texts(v)).toEqual(["The project file was repaired"]);
  expect(texts(v, 1)).toEqual(["The project file was damaged"]);
});

test("a thread whose files are gone says so, not that it's new", async () => {
  const { dir, seen } = await setup();
  expect((await seen()).missing).toBeUndefined();
  rmSync(dir, { recursive: true, force: true });
  const v = await seen();
  expect(v.missing).toBe(true);
  expect(v.versions).toEqual([]);
  expect(v.timelines).toEqual([]);
});

describe.skipIf(!Bun.which("ffmpeg"))("a still past the last frame", () => {
  let folder = "";
  beforeAll(() => {
    folder = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-review-low-")));
    // One frame a second for three seconds: the last frame starts at 2.
    const made = Bun.spawnSync(
      [
        ...["ffmpeg", "-nostdin", "-loglevel", "error", "-f", "lavfi"],
        ...["-i", "testsrc=duration=3:size=320x240:rate=1", "-pix_fmt", "yuv420p"],
        join(folder, "low.mp4"),
      ],
      { stdin: "ignore" },
    );
    expect(made.exitCode).toBe(0);
  });
  afterAll(() => rmSync(folder, { recursive: true, force: true }));

  test("is the last frame, plain and graded", async () => {
    const low = join(folder, "low.mp4");
    // A trimmed end's before: 0.1 s before the clip's end, after the last frame starts.
    expect(await still(folder, low, 2.9, 160)).toBeString();
    expect(await still(folder, low, 2.9, 160, "null")).toBeString();
    // And the last frame's own time is that frame, as before.
    expect(await still(folder, low, 2, 160)).toBeString();
  });

  test("is remembered, so asking again runs neither ffmpeg nor ffprobe (#608)", async () => {
    const low = join(folder, "low.mp4");
    const spawn = spyOn(Bun, "spawn");
    try {
      const first = await still(folder, low, 2.95, 120);
      const runs = spawn.mock.calls.length;
      spawn.mockClear();
      expect(await still(folder, low, 2.95, 120)).toBe(first as string);
      // The first ask runs five: a failing ffmpeg, ffprobe for the end, the end's still, two HDR probes.
      expect(runs).toBeGreaterThan(0);
      expect(spawn).not.toHaveBeenCalled();
    } finally {
      spawn.mockRestore();
    }
  });
});

describe.skipIf(!Bun.which("ffmpeg") || !Bun.which("ffprobe"))(
  "a still of non-square pixels",
  () => {
    let folder = "";
    beforeAll(() => {
      folder = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-review-sar-")));
      // Stored 160x120 with pixels twice as wide as tall: shown, and rendered, at 320x120.
      const made = Bun.spawnSync(
        [
          ...["ffmpeg", "-nostdin", "-loglevel", "error", "-f", "lavfi"],
          ...["-i", "testsrc=duration=1:size=160x120:rate=5", "-vf", "setsar=2"],
          ...["-pix_fmt", "yuv420p", join(folder, "wide.mp4")],
        ],
        { stdin: "ignore" },
      );
      expect(made.exitCode).toBe(0);
    });
    afterAll(() => rmSync(folder, { recursive: true, force: true }));

    /** A picture's width and height, as ffprobe reads them. */
    const size = (file: string) =>
      Bun.spawnSync([
        ...["ffprobe", "-v", "error", "-select_streams", "v:0"],
        ...["-show_entries", "stream=width,height", "-of", "csv=p=0", file],
      ])
        .stdout.toString()
        .trim();

    test("is drawn at the shape it's shown at, plain and graded (#570)", async () => {
      const wide = join(folder, "wide.mp4");
      expect(size((await still(folder, wide, 0.4, 160)) ?? "")).toBe("160,60");
      expect(size((await still(folder, wide, 0.4, 160, "null")) ?? "")).toBe("160,60");
    });
  },
);
