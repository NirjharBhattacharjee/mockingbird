import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scripted } from "@mockingbird/agents";
import { edit } from "@mockingbird/timeline";
import { saveVersion } from "@mockingbird/versions";
import type { ThreadVideo } from "@mockingbird/wire";
import { workspaceDb } from "../src/workspace/projects.ts";
import { type Running, startServer } from "../src/workspace/server.ts";

/**
 * A change only to layout, such as a clip's framing or a text's place, has a
 * frame of the composed video before and after: the version's project cut to
 * that moment and drafted by the engine (#608).
 */

const dirs: string[] = [];
const servers: Running[] = [];
const temp = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-frame-")));
  dirs.push(d);
  return d;
};
afterEach(async () => {
  for (const s of servers.splice(0)) await s.stop();
});
afterAll(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe.skipIf(!Bun.which("ffmpeg"))("a layout change's pictures", () => {
  let folder = "";
  beforeAll(() => {
    folder = join(temp(), "Film");
    mkdirSync(join(folder, "footage"), { recursive: true });
    const made = Bun.spawnSync(
      [
        ...["ffmpeg", "-nostdin", "-loglevel", "error", "-f", "lavfi"],
        ...["-i", "testsrc=duration=2:size=320x240:rate=25", "-pix_fmt", "yuv420p"],
        join(folder, "footage", "a.mp4"),
      ],
      { stdin: "ignore" },
    );
    expect(made.exitCode).toBe(0);
    edit(join(folder, "videos", "Film", "project.json"), [
      { op: "add", type: "clip", path: "../../footage/a.mp4", from: 0, to: 2 },
    ]);
  });

  async function thread() {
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
    const project = (await post("/api/projects", { folder })).project ?? "";
    const id = (await post(`/api/projects/${project}/threads`, {})).thread ?? "";
    const db = workspaceDb(home);
    const dir = db.thread(id)?.dir ?? "";
    db.close();
    const latest = async () =>
      ((await (await get(`/api/threads/${id}/video`)).json()) as ThreadVideo).versions[0]
        ?.changes[0];
    return { get, dir, mine: join(dir, "videos", "Film", "project.json"), latest };
  }

  test("a clip zoomed in has the video's frame at each version", async () => {
    const { get, dir, mine, latest } = await thread();
    edit(mine, [{ op: "set", id: "c1", zoom: 2 }]);
    saveVersion(dir);
    const c = await latest();
    expect(c?.text).toBe("Clip 1 (a.mp4) at 0:00.0 changed: zoom none → 2");
    expect(c?.before).toContain("/frame?v=");
    expect(c?.after).toContain("/frame?v=");
    expect(c?.before).not.toBe(c?.after);
    const [before, after] = await Promise.all([get(c?.before ?? ""), get(c?.after ?? "")]);
    expect([before.status, after.status]).toEqual([200, 200]);
    expect(before.headers.get("content-type")).toBe("image/jpeg");
    const [a, b] = [
      Buffer.from(await before.arrayBuffer()),
      Buffer.from(await after.arrayBuffer()),
    ];
    expect(a.equals(b)).toBe(false);
    // Kept: asked again, it's the same file without a render.
    const again = Date.now();
    expect(Buffer.from(await (await get(c?.after ?? "")).arrayBuffer()).equals(b)).toBe(true);
    expect(Date.now() - again).toBeLessThan(500);
  }, 60_000);

  test("a text moved in a video whose look isn't approved has its words only", async () => {
    const { get, dir, mine, latest } = await thread();
    edit(mine, [{ op: "add", type: "text", text: "Hello", from: 0, to: 2, y: 0.2 }]);
    saveVersion(dir);
    edit(mine, [{ op: "set", id: "t1", y: 0.8 }]);
    saveVersion(dir);
    const c = await latest();
    expect(c?.text).toBe('Text "Hello" at 0:00.0 moved down 60% of the picture');
    expect((await get(c?.after ?? "")).status).toBe(404);
    expect((await get(c?.before ?? "")).status).toBe(404);
    // With the look settled, the same move has its pictures.
    edit(mine, [{ op: "set", look: { skipped: true, by: "user" } }]);
    saveVersion(dir);
    edit(mine, [{ op: "set", id: "t1", y: 0.5 }]);
    saveVersion(dir);
    const settled = await latest();
    expect((await get(settled?.after ?? "")).status).toBe(200);
  }, 60_000);

  test("the route refuses a file outside the thread or a made-up version", async () => {
    const { get, latest, dir, mine } = await thread();
    edit(mine, [{ op: "set", id: "c1", zoom: 1.5 }]);
    saveVersion(dir);
    const url = (await latest())?.after ?? "";
    expect((await get(url.replace(/file=[^&]+/, "file=..%2Fx.json"))).status).toBe(404);
    expect((await get(url.replace(/v=[^&]+/, "v=nope"))).status).toBe(404);
  }, 60_000);

  test("a frame drawn from footage changed since its version says so (#635)", async () => {
    const { dir, mine, latest } = await thread();
    edit(mine, [{ op: "set", id: "c1", zoom: 1.2 }]);
    saveVersion(dir);
    expect((await latest())?.footageChanged).toBeUndefined();
    // The footage is replaced after the version was saved.
    const later = new Date(Date.now() + 60_000);
    utimesSync(join(folder, "footage", "a.mp4"), later, later);
    expect((await latest())?.footageChanged).toBe(true);
  }, 60_000);
});
