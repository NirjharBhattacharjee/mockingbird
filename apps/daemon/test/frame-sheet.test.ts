import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { sheets } from "../src/colour/sheet.ts";
import { frames } from "../src/inspect/frames.ts";
import { inspectTools } from "../src/inspect/tools.ts";
import { renders } from "../src/workspace/renders.ts";

/** `frames`' stills on one picture, sent with the reply, and kept in the thread's folder (#969). */

const run = (args: string[], input?: Uint8Array) => {
  const p = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", "-y", ...args], { stdin: input });
  if (p.exitCode !== 0) throw new Error(p.stderr.toString());
  return p.stdout;
};

describe.skipIf(!Bun.which("ffmpeg") || !Bun.which("ffprobe"))("a sheet of stills (#969)", () => {
  let dir = "";
  const at = (name: string) => join(dir, name);
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mockingbird-sheet-"));
    // One second of black going to white, 10 levels a frame, between a second of each.
    const fade = "clip((N-24)*10,0,240)";
    for (const [name, size] of [
      ["wide", "640x360"],
      ["tall", "360x640"],
    ])
      run([
        ...["-f", "lavfi", "-i", `color=black:s=${size}:r=24:d=3,format=gray,geq=lum='${fade}'`],
        ...["-pix_fmt", "yuv420p", "-preset", "ultrafast", "-qp", "0", at(`${name}.mp4`)],
      ]);
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  /** A sheet's size and the brightness of a point on it. */
  const seen = (jpg: Uint8Array) => {
    const file = at("seen.jpg");
    writeFileSync(file, jpg);
    const size = Bun.spawnSync([
      ...["ffprobe", "-v", "error", "-show_entries", "stream=width,height", "-of", "csv=p=0", file],
    ]);
    const [w = 0, h = 0] = size.stdout.toString().trim().split(",").map(Number);
    const gray = run(["-i", file, "-vf", "format=gray", "-f", "rawvideo", "-"]);
    return { w, h, at: (x: number, y: number) => gray[y * w + x] ?? -1 };
  };

  test.each([
    ["wide", 3, 516, 290],
    ["tall", 5, 276, 492],
  ])("a one-second transition is 12 stills in order, %s", async (name, across, w, h) => {
    let sent = "";
    const said = await frames(at(`${name}.mp4`), 1 / 12, {
      from: 1,
      to: 2,
      sheet: true,
      show: (jpeg) => {
        sent = jpeg;
      },
    });
    expect(said).toContain(`${sent}: 12 stills from 00:01.00 to 00:01.91, 0.0833 s apart`);
    expect(said).toContain(`${across} across`);
    expect(readdirSync(dirname(sent))).toHaveLength(13);
    const sheet = seen(readFileSync(sent));
    expect(sheet.w).toBeLessThanOrEqual(1560);
    expect(sheet.h).toBeLessThanOrEqual(1560);
    const cells = Array.from({ length: 12 }, (_, i) => [
      (i % across) * (w + 4),
      Math.floor(i / across) * (Math.floor(sheet.h / Math.ceil(12 / across)) || h),
    ]);
    // Every still is two frames, 20 levels, brighter than the one before it.
    const light = cells.map(([x = 0, y = 0]) => sheet.at(x + w / 2, y + 100));
    for (const [i, v] of light.entries())
      if (i) expect(v - (light[i - 1] as number)).toBeGreaterThan(10);
    // The first zero of the time is drawn under each.
    for (const [x = 0, y = 0] of cells)
      expect(Math.max(...[8, 9, 10].map((d) => sheet.at(x + d, y + h + 10)))).toBeGreaterThan(150);
  });

  test("goes down to one frame, each still the next frame, and no closer", async () => {
    const lines = (await frames(at("wide.mp4"), 1 / 24, { from: 1, to: 1.25 })).split("\n");
    expect(lines.map((l) => l.slice(0, 11))).toEqual([
      ...["[00:01.000]", "[00:01.042]", "[00:01.083]", "[00:01.125]", "[00:01.167]", "[00:01.208]"],
    ]);
    const light = lines.map((l) => seen(readFileSync(l.slice(12))).at(100, 100));
    expect(new Set(light).size).toBe(6);
    await expect(frames(at("wide.mp4"), 0.01)).rejects.toThrow("at least one frame");
  });

  test("a sheet has at most 40 stills and says where to go on from", async () => {
    const said = await frames(at("wide.mp4"), 1 / 24, { sheet: true });
    expect(said).toContain(
      "40 stills; a call reads at most 40 times, so call again with from: 1.666667",
    );
  });

  test("a client that can't open files gets the picture from an engine in a thread", async () => {
    const thread = at("thread");
    mkdirSync(thread);
    const engine = Bun.spawn([process.execPath, join(import.meta.dir, "../src/cli.ts"), "mcp"], {
      cwd: thread,
      env: { ...process.env, MOCKINGBIRD_HOME: at("home"), MOCKINGBIRD_THREAD: thread },
      stdin: "pipe",
      stderr: "ignore",
    });
    const args = { path: at("wide.mp4"), every: 0.5, sheet: true };
    for (const m of [
      { id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {} } },
      { id: 2, method: "tools/call", params: { name: "frames", arguments: args } },
    ])
      engine.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...m })}\n`);
    engine.stdin.end();
    const replies = (await new Response(engine.stdout).text()).trim().split("\n");
    const { result } = replies.map((l) => JSON.parse(l)).find((m) => m.id === 2);
    const [text, picture] = result.content;
    expect([text.type, picture.type, picture.mimeType]).toEqual(["text", "image", "image/jpeg"]);
    const bytes = Buffer.from(picture.data, "base64");
    expect(seen(bytes).w).toBeGreaterThan(1000);
    // The file is in the thread's folder too, where the page doesn't take it for something made.
    const [path = ""] = text.text.split(": ");
    expect(path.startsWith(join(thread, ".stills", "frames-"))).toBe(true);
    expect(readFileSync(path).equals(bytes)).toBe(true);
    expect(readdirSync(thread)).toEqual([".stills"]);
    expect(renders(thread)).toEqual([]);
  }, 30_000);

  test("a thread keeps its newest calls' stills, and any from the last hour", async () => {
    const thread = at("kept");
    const top = join(thread, ".stills");
    const old = (name: string, hours: number) => {
      const when = new Date(Date.now() - hours * 3_600_000);
      mkdirSync(join(top, name), { recursive: true });
      utimesSync(join(top, name), when, when);
    };
    for (let i = 0; i < 12; i++) old(`frames-new${i}`, 0.1);
    for (const name of ["frames-old1", "frames-old2", "mine"]) old(name, 3);
    // Two more that the edit uses, one in its project file and one in a page.
    for (const name of ["frames-shot", "frames-page"]) old(name, 3);
    const film = join(thread, "videos", "Film");
    mkdirSync(film, { recursive: true });
    const insert = { path: "../../.stills/frames-shot/0002.jpg" };
    writeFileSync(join(film, "project.json"), JSON.stringify({ inserts: [insert] }));
    writeFileSync(join(film, "a.html"), "<img src='../../.stills/frames-page/0001.jpg'>");
    await frames(at("wide.mp4"), 1, { thread });
    const left = readdirSync(top);
    expect(left.filter((n) => n.startsWith("frames-old"))).toEqual([]);
    expect(left).toContain("mine");
    expect(left).toEqual(expect.arrayContaining(["frames-shot", "frames-page"]));
    expect(left).toHaveLength(16);
  });

  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "keeps every folder when a page can't be read",
    async () => {
      const thread = at("unread");
      const old = join(thread, ".stills", "frames-old");
      for (let i = 0; i < 12; i++)
        mkdirSync(join(thread, ".stills", `frames-new${i}`), { recursive: true });
      mkdirSync(old);
      const when = new Date(Date.now() - 3 * 3_600_000);
      utimesSync(old, when, when);
      writeFileSync(join(thread, "a.html"), "", { mode: 0 });
      await frames(at("wide.mp4"), 1, { thread });
      expect(existsSync(old)).toBe(true);
    },
  );

  test("the scopes' pictures and a grade's sheets are in the thread too, cleared away alike", async () => {
    const thread = at("looked");
    const top = join(thread, ".stills");
    const when = new Date(Date.now() - 3 * 3_600_000);
    for (const kind of ["frames", "scopes", "grade"])
      for (let i = 0; i < 4; i++) {
        mkdirSync(join(top, `${kind}-old${i}`), { recursive: true });
        utimesSync(join(top, `${kind}-old${i}`), when, when);
      }
    const was = process.env.MOCKINGBIRD_THREAD;
    process.env.MOCKINGBIRD_THREAD = thread;
    try {
      const [, , scopes] = inspectTools;
      const said = await scopes.run({ path: at("wide.mp4"), images: true });
      const pictures = [...said.matchAll(/^\w+: (.+\.png)$/gm)].map((m) => m[1] as string);
      expect(pictures).toHaveLength(4);
      const shot = { id: "c1", path: at("wide.mp4"), at: 1.5, size: "640x360" };
      const drawn = await sheets([{ shot: shot as never, looks: [[], []] }]);
      expect(drawn).toHaveLength(1);
      for (const file of [...pictures, ...drawn]) {
        expect(dirname(dirname(file))).toBe(top);
        expect(existsSync(file)).toBe(true);
      }
      // The newest 10 of all three kinds, not of each.
      expect(readdirSync(top)).toHaveLength(10);
    } finally {
      if (was === undefined) delete process.env.MOCKINGBIRD_THREAD;
      else process.env.MOCKINGBIRD_THREAD = was;
    }
  }, 30_000);

  test("leaves nothing behind when the sheet can't be shown", async () => {
    const thread = at("failed");
    mkdirSync(thread);
    const show = () => {
      throw new Error("stopped");
    };
    const asked = frames(at("wide.mp4"), 1, { thread, sheet: true, show });
    await expect(asked).rejects.toThrow("stopped");
    expect(readdirSync(join(thread, ".stills"))).toEqual([]);
  });

  test("a file named .stills is left alone", async () => {
    const thread = at("file");
    mkdirSync(thread);
    writeFileSync(join(thread, ".stills"), "mine");
    expect(await frames(at("wide.mp4"), 1, { thread })).toContain("mockingbird-frames-");
    expect(readFileSync(join(thread, ".stills"), "utf8")).toBe("mine");
  });

  test.skipIf(process.platform === "win32")("never follows a link out of the thread", async () => {
    const [thread, away] = [at("linked"), at("away")];
    mkdirSync(thread);
    mkdirSync(away);
    symlinkSync(away, join(thread, ".stills"));
    const said = await frames(at("wide.mp4"), 1, { thread });
    expect(readdirSync(away)).toEqual([]);
    expect(said).toContain("mockingbird-frames-");
    // Nor makes the folder of a thread that's gone again.
    await frames(at("wide.mp4"), 1, { thread: at("gone") });
    expect(existsSync(at("gone"))).toBe(false);
  });
});
