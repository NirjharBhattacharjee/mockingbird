import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { mcpTools } from "../src/mcp/tools.ts";

/** A word fixed by hand in a project, heard by real Whisper on a fixture (#408). */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("fix_word (integration)", () => {
  test("edit fixes a heard word; transcribe and captions with the project read it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mb-fix-"));
    const saved = { home: process.env.MOCKINGBIRD_HOME, model: process.env.MOCKINGBIRD_ASR_MODEL };
    try {
      // The real models in a home of its own, so the user's data.db and cache are never touched.
      const home = join(dir, "home");
      mkdirSync(home);
      const real = saved.home ?? join(homedir(), ".mockingbird");
      // bin too: on Linux and Windows `models pull` puts whisper-server there.
      for (const d of ["models", "bin"]) symlinkSync(join(real, d), join(home, d));
      process.env.MOCKINGBIRD_HOME = home;
      process.env.MOCKINGBIRD_ASR_MODEL = "ggml-base.en.bin";
      const hello = join(import.meta.dir, "../../../bench/fixtures/hello.wav");
      Bun.spawnSync([
        ...["ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=320x240:rate=30"],
        ...["-i", hello, "-shortest", "-pix_fmt", "yuv420p", join(dir, "hello.mp4")],
      ]);
      const tools = mcpTools(
        async () => ({}),
        () => {},
      );
      const tool = (name: string) =>
        tools.find((t) => t.name === name) as {
          run: (a: Record<string, unknown>) => Promise<string>;
        };
      const project = join(dir, "edit.json");
      await tool("edit").run({
        project,
        ops: [{ op: "add", type: "clip", path: "hello.mp4", from: 0, to: 5 }],
      });
      // Not heard yet: edit hears the clip's words for the fix itself.
      const outline = await tool("edit").run({
        project,
        ops: [{ op: "fix_word", text: "world", word: "planet" }],
      });
      expect(outline).toContain("word fixes saved: 1");
      const said = (await tool("transcribe").run({ project })).toLowerCase();
      expect(said).toContain("hello planet");
      expect(said).not.toContain("world");
      // One word a line, with the clip and at a fix by hand names it by (#408).
      const list = await tool("transcribe").run({ project, words: true });
      expect(list).toMatch(/\tc1\t[\d.]+\tplanet,?$/m);
      const srt = (await tool("captions").run({ project, lit: false })).toLowerCase();
      expect(srt).toContain("planet");
      expect(srt).not.toContain("world");
    } finally {
      process.env.MOCKINGBIRD_HOME = saved.home;
      process.env.MOCKINGBIRD_ASR_MODEL = saved.model;
      if (saved.home === undefined) delete process.env.MOCKINGBIRD_HOME;
      if (saved.model === undefined) delete process.env.MOCKINGBIRD_ASR_MODEL;
      rmSync(dir, { recursive: true, force: true });
    }
  }, 180_000);
});
