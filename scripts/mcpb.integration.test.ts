// `status` and one `render` through the installed bundle, with ffmpeg on the
// computer (docs/MCPB.md §7). Runs in CI's `bundle` job on macOS, Linux and
// Windows; locally with MOCKINGBIRD_INTEGRATION=1.
import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call, hello, home, installBundle, shim, talk, WIN } from "./mcpb-harness.ts";

const CLIP = join(import.meta.dir, "..", "bench", "fixtures", "clip.mp4");
const temps: string[] = [];

afterAll(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

test.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  "status finds ffmpeg and render makes a clip through the bundle",
  async () => {
    const tmp = mkdtempSync(join(tmpdir(), "mb-mcpb-int-"));
    temps.push(tmp);
    const server = await installBundle(tmp);
    // A Mac app started from the Dock gets launchd's PATH, with no Homebrew
    // folder: ffmpeg is found only through the launcher's PATH change. A
    // Windows app inherits the user's PATH.
    const path = WIN
      ? process.env.PATH
      : process.platform === "darwin"
        ? "/usr/bin:/bin:/usr/sbin:/sbin"
        : "/usr/bin:/bin";
    const { dir, env } = home(temps, path);
    shim(dir);
    const out = join(tmp, "with space", "out.mp4");
    // Two clips of the 2-second fixture, joined: 1 s. It's 5 fps, so each
    // edge falls on a frame.
    const clips = [
      { from: 0, to: 0.4 },
      { from: 1.2, to: 1.8 },
    ];
    const replies = await talk(server, env, [
      ...hello,
      call(3, "status"),
      call(4, "render", { path: CLIP, clips, out }),
    ]);
    const status = replies.get(3).result.content[0].text as string;
    console.log(status);
    expect(JSON.parse(status).ffmpeg).toBe(true);
    const render = replies.get(4).result;
    expect(render.isError, render.content?.[0]?.text).toBeFalsy();
    console.log(render.content[0].text);
    expect(existsSync(out)).toBe(true);

    const measured = await talk(server, env, [...hello, call(3, "measure", { path: out })]);
    const line = measured.get(3).result.content[0].text as string;
    console.log(line);
    expect(Number(line.match(/length ([\d.]+)s/)?.[1])).toBeCloseTo(1, 1);
  },
  180_000,
);
