import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ToolServer } from "@mockingbird/agents";
import { edit } from "@mockingbird/timeline";
import { initProject, saveVersion } from "@mockingbird/versions";
import { composed } from "../src/workspace/composed.ts";

/**
 * A frame of the composed video draws the whole caption line the full video
 * shows at that moment, not only the words said in the excerpt's 0.2 s (#635).
 * The engine here is a stand-in that answers `captions` and keeps `render`'s
 * arguments, so no model or ffmpeg is needed.
 */

const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-lines-")));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

// One lit cue from 0.5 s to 1.7 s, its words said at 0.5, 0.9 and 1.3 s, then another.
const SRT = `1
00:00:00,500 --> 00:00:01,700
one <00:00:00,900>two <00:00:01,300>three

2
00:00:02,000 --> 00:00:02,600
four`;

test("the excerpt's captions are the whole line on screen, timed from its start", async () => {
  initProject(dir);
  edit(join(dir, "videos", "Film", "project.json"), [
    { op: "add", type: "clip", path: "../../footage/a.mp4", from: 0, to: 4 },
    { op: "set", captions: { perCue: 3 } },
  ]);
  saveVersion(dir);
  const version = Bun.spawnSync(["git", "-C", dir, "rev-parse", "HEAD"]).stdout.toString().trim();
  const asked: { name: string; args: Record<string, unknown> }[] = [];
  const ask = async (o: { name: string; args: Record<string, unknown> }) => {
    asked.push({ name: o.name, args: o.args });
    return o.name === "captions" ? SRT : "rendered";
  };
  const made = await composed({
    home: dir,
    dir,
    version,
    file: "videos/Film/project.json",
    at: 1,
    w: 320,
    engine: {} as ToolServer,
    ask,
  });
  // The stand-in rendered nothing, so there's no picture; what it was asked is the point.
  expect(made).toBeUndefined();
  expect(asked.map((a) => a.name)).toEqual(["captions", "render"]);
  // The second word is being said at 1 s: the line shows all three, it lit.
  expect(asked[1]?.args.captions).toBe("1\n00:00:00,000 --> 00:00:00,200\none *two* three");
});
