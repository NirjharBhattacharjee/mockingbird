import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ToolServer } from "@mockingbird/agents";
import { edit } from "@mockingbird/timeline";
import { type Composed, composed } from "../src/workspace/composed.ts";

/**
 * The composed frame (#608) with the engine faked: its render copies the clip's footage
 * into the draft's folder, so what's measured is what's kept, asked and sent.
 */

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const ffmpeg = (colour: string, out: string) =>
  Bun.spawnSync(
    [
      ...["ffmpeg", "-nostdin", "-loglevel", "error", "-y", "-f", "lavfi"],
      ...["-i", `color=${colour}:duration=1:size=128x96:rate=25`, "-pix_fmt", "yuv420p", out],
    ],
    { stdin: "ignore" },
  ).exitCode;

const git = (dir: string, ...args: string[]) =>
  Bun.spawnSync(["git", "-C", dir, ...args], { stdin: "ignore" })
    .stdout.toString()
    .trim();

describe.skipIf(!Bun.which("ffmpeg"))("the composed frame", () => {
  let dir = "";
  let version = "";
  const asked: { dir: string; fonts: boolean }[] = [];
  const o = (more: Partial<Composed> = {}): Composed => ({
    home: dir,
    dir,
    version,
    file: "videos/Film/project.json",
    at: 0.1,
    w: 64,
    engine: {} as ToolServer,
    ask: async ({ dir: d, args }) => {
      asked.push({ dir: d, fonts: existsSync(join(d, "assets", "fonts")) });
      const p = JSON.parse(readFileSync(args.project as string, "utf8"));
      copyFileSync(p.clips[0].path, join(d, "frame-draft-1.mp4"));
      return "";
    },
    ...more,
  });
  const commit = () => {
    git(dir, "add", "-A");
    git(dir, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "v");
    return git(dir, "rev-parse", "HEAD");
  };

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mb-composed-"));
    dirs.push(dir);
    mkdirSync(join(dir, "footage"));
    expect(ffmpeg("red", join(dir, "footage", "a.mp4"))).toBe(0);
    git(dir, "init", "-q");
    edit(join(dir, "videos", "Film", "project.json"), [
      { op: "add", type: "clip", path: "../../footage/a.mp4", from: 0, to: 1 },
    ]);
    version = commit();
  });

  test("footage replaced at the same path gets a new frame", async () => {
    const first = await composed(o());
    expect(first).toBeString();
    const red = readFileSync(first as string);
    expect(ffmpeg("blue", join(dir, "footage", "a.mp4"))).toBe(0);
    const second = await composed(o());
    expect(second).toBeString();
    expect(readFileSync(second as string).equals(red)).toBe(false);
  });

  test("a thread with no assets folder searches an empty one for fonts", async () => {
    asked.length = 0;
    await composed(o({ at: 0.3 }));
    expect(asked).toEqual([{ dir: expect.any(String), fonts: true }]);
  });

  test("a page that has gone starts no render", async () => {
    asked.length = 0;
    const gone = new AbortController();
    gone.abort();
    expect(await composed(o({ at: 0.5, signal: gone.signal }))).toBeUndefined();
    expect(asked).toEqual([]);
  });

  test("with captions on, another clip's footage replaced gets a new frame", async () => {
    // At a transition or a J or L cut a caption line holds the other clip's words.
    expect(ffmpeg("green", join(dir, "footage", "b.mp4"))).toBe(0);
    edit(join(dir, "videos", "Film", "project.json"), [
      { op: "add", type: "clip", path: "../../footage/b.mp4", from: 0, to: 1 },
      { op: "set", captions: {} },
    ]);
    const both = commit();
    asked.length = 0;
    await composed(o({ version: both, at: 0.6 }));
    await composed(o({ version: both, at: 0.6 }));
    const once = asked.length;
    expect(ffmpeg("white", join(dir, "footage", "b.mp4"))).toBe(0);
    await composed(o({ version: both, at: 0.6 }));
    expect(asked.length).toBeGreaterThan(once);
  });

  test("a project whose look isn't approved starts no engine", async () => {
    edit(join(dir, "videos", "Film", "project.json"), [
      { op: "add", type: "text", text: "Hello", from: 0, to: 1 },
    ]);
    const texted = commit();
    asked.length = 0;
    expect(await composed(o({ version: texted, at: 0.7 }))).toBeUndefined();
    expect(asked).toEqual([]);
  });
});
