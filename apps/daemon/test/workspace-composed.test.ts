import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ToolServer } from "@mockingbird/agents";
import { edit } from "@mockingbird/timeline";
import { BUSY } from "../src/turn.ts";
import { type Composed, composed } from "../src/workspace/composed.ts";
import { TOO_LONG } from "../src/workspace/engine.ts";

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

  test("a render with no colour tag is drawn as the BT.709 it is (#1213)", async () => {
    const vf = "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p";
    const made = Bun.spawnSync([
      ...["ffmpeg", "-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i", "color=red:s=128x96:d=1"],
      ...["-vf", `format=gbrp,${vf},setparams=colorspace=unknown`, "-c:v", "libx264", "-qp", "1"],
      join(dir, "footage", "a.mp4"),
    ]);
    expect(made.exitCode).toBe(0);
    const jpg = (await composed(o({ at: 0.2 }))) as string;
    const read = ["-i", jpg, "-vf", "format=rgb24", "-f", "rawvideo", "-"];
    const [r = 0, g = 9, b = 9] = Bun.spawnSync(["ffmpeg", "-v", "error", ...read]).stdout;
    expect([r > 251, g < 4, b < 4, r, g, b]).toEqual([true, true, true, r, g, b]);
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

  test("one that ran out of time isn't tried again until what it's of changes (#1196)", async () => {
    let tries = 0;
    const fails = (message: string) => async () => {
      tries++;
      throw new Error(message);
    };
    const slow = o({ at: 0.8, ask: fails(TOO_LONG) });
    expect(await composed(slow)).toBeUndefined();
    expect(await composed(slow)).toBeUndefined();
    expect(tries).toBe(1);
    // Its footage changes, so it's another picture.
    expect(ffmpeg("yellow", join(dir, "footage", "a.mp4"))).toBe(0);
    await composed(slow);
    expect(tries).toBe(2);
    // One that failed in another way may work the next time, and so may one that had no turn (#1360).
    for (const [at, message] of [
      [0.9, "The engine stopped before it answered."],
      [0.95, BUSY],
    ] as const) {
      tries = 0;
      const broken = o({ at, ask: fails(message) });
      await composed(broken);
      await composed(broken);
      expect(tries).toBe(2);
    }
  });

  test("two slow ones leave room for a third, and no more than three are made at once (#1196)", async () => {
    const open: (() => void)[] = [];
    const ask = async () => {
      await new Promise<void>((r) => open.push(r));
      return "";
    };
    const all = [0.11, 0.12, 0.13, 0.14].map((at) => composed(o({ at, ask })));
    while (open.length < 3) await Bun.sleep(10);
    await Bun.sleep(300);
    expect(open).toHaveLength(3);
    open[0]?.();
    while (open.length < 4) await Bun.sleep(10);
    for (const go of open) go();
    await Promise.all(all);
  }, 20_000);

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

    // The words not heard in time are asked for again (#1196): what was heard by then is kept.
    let late = true;
    const { ask } = o();
    const captioned = o({
      version: both,
      at: 0.65,
      ask: async (a) => {
        if (a.name === "captions" && late) throw new Error(TOO_LONG);
        return a.name === "captions" ? "" : ask(a);
      },
    });
    expect(await composed(captioned)).toBeUndefined();
    late = false;
    expect(await composed(captioned)).toBeString();
  });

  test("a project with a title nobody has approved is drawn too (#964)", async () => {
    edit(join(dir, "videos", "Film", "project.json"), [
      { op: "add", type: "text", text: "Hello", from: 0, to: 1 },
    ]);
    const texted = commit();
    asked.length = 0;
    expect(await composed(o({ version: texted, at: 0.7 }))).toBeString();
  });
});
