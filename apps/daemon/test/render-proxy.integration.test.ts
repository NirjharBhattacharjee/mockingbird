import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cancellable } from "@mockingbird/motion/children";
import { mcpTools } from "../src/mcp/tools.ts";
import { proxied } from "../src/render/proxy.ts";

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("draft proxies (integration)", () => {
  const seconds = (file: string) =>
    Number(
      Bun.spawnSync([
        ...["ffprobe", "-v", "error", "-show_entries", "format=duration"],
        ...["-of", "csv=p=0", file],
      ]).stdout.toString(),
    );

  test("a draft is half the size, read from a proxy kept for the next draft", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mb-draft-"));
    const saved = process.env.MOCKINGBIRD_HOME;
    try {
      process.env.MOCKINGBIRD_HOME = join(dir, "home");
      // Bigger than 1080 on its short side, so it's drafted from a proxy.
      Bun.spawnSync([
        ...[
          "ffmpeg",
          "-loglevel",
          "error",
          "-f",
          "lavfi",
          "-i",
          "testsrc2=size=1440x2560:rate=30:duration=3",
        ],
        ...[
          "-f",
          "lavfi",
          "-i",
          "sine=frequency=440:duration=3",
          "-pix_fmt",
          "yuv420p",
          join(dir, "big.mp4"),
        ],
      ]);
      const tool = (name: string) =>
        mcpTools(
          async () => ({}),
          () => {},
        ).find((t) => t.name === name) as { run: (a: Record<string, unknown>) => Promise<string> };
      const project = join(dir, "edit.json");
      await tool("edit").run({
        project,
        ops: [{ op: "add", type: "clip", path: "big.mp4", from: 0.5, to: 2.5 }],
      });
      expect(await tool("render").run({ project, draft: true })).toStartWith(
        join(dir, "edit-draft-1.mp4"),
      );
      const size = (file: string) =>
        Bun.spawnSync([
          ...["ffprobe", "-v", "error", "-select_streams", "v:0"],
          ...["-show_entries", "stream=width,height", "-of", "csv=p=0", file],
        ])
          .stdout.toString()
          .trim();
      // Half the source's size, not the 720-line proxy's.
      expect(size(join(dir, "edit-draft-1.mp4"))).toBe("720,1280");
      expect(seconds(join(dir, "edit-draft-1.mp4"))).toBeCloseTo(2, 1);
      const proxies = join(dir, "home", "cache", "proxies");
      expect(readdirSync(proxies)).toHaveLength(1);
      await tool("render").run({ project, draft: true });
      expect(readdirSync(proxies)).toHaveLength(1);
      // The sound alone, asked for as a draft too: there's no picture to make smaller.
      expect(await tool("render").run({ project, draft: true, sound: true })).toContain(".m4a");
    } finally {
      if (saved === undefined) delete process.env.MOCKINGBIRD_HOME;
      else process.env.MOCKINGBIRD_HOME = saved;
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  /** Runs `body` with a new home folder, a 20-second source and what's in the proxies folder. */
  async function withSource(
    body: (path: string, files: () => string[], proxies: string) => unknown,
  ) {
    const dir = mkdtempSync(join(tmpdir(), "mb-draft-"));
    const saved = process.env.MOCKINGBIRD_HOME;
    try {
      process.env.MOCKINGBIRD_HOME = join(dir, "home");
      const path = join(dir, "big.mp4");
      Bun.spawnSync([
        ...["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=1440x2560:rate=30"],
        ...["-t", "20", "-pix_fmt", "yuv420p", "-preset", "ultrafast", path],
      ]);
      const proxies = join(dir, "home", "cache", "proxies");
      await body(path, () => (existsSync(proxies) ? readdirSync(proxies) : []), proxies);
    } finally {
      if (saved === undefined) delete process.env.MOCKINGBIRD_HOME;
      else process.env.MOCKINGBIRD_HOME = saved;
      rmSync(dir, { recursive: true, force: true });
    }
  }
  /** Waits up to `ms` for `ready`. */
  const until = async (ready: () => boolean, ms: number) => {
    const end = Date.now() + ms;
    while (!ready() && Date.now() < end) await Bun.sleep(10);
  };
  const draft = (path: string, stop: AbortController) =>
    cancellable(stop.signal, () => proxied([{ path, from: 0, to: 20 }])).then(
      () => "finished",
      (e) => `failed: ${e}`,
    );

  // On Windows the file can still be open when the cancelled draft cleans up (#1039).
  const cancelTest = test.skipIf(process.platform === "win32");

  cancelTest(
    "a proxy cancelled mid-way leaves no temp file",
    async () => {
      await withSource(async (path, files) => {
        const stop = new AbortController();
        const ended = draft(path, stop);
        await until(() => files().length > 0, 20_000);
        expect(files()).toEqual([expect.stringMatching(/\.tmp\.mp4$/)]);
        stop.abort();
        expect(await ended).toStartWith("failed");
        expect(files()).toEqual([]);
      });
    },
    60_000,
  );

  cancelTest(
    "cancelling one draft leaves another draft of the same stretch to finish",
    async () => {
      await withSource(async (path, files, proxies) => {
        const stop = new AbortController();
        const cancelled = draft(path, stop);
        const kept = draft(path, new AbortController());
        // Both are writing: each has a temp file of its own.
        await until(() => files().length > 1, 1_000);
        stop.abort();
        expect(await cancelled).toStartWith("failed");
        expect(await kept).toBe("finished");
        expect(files()).toEqual([expect.stringMatching(/^\w+\.mp4$/)]);
        expect(seconds(join(proxies, files()[0] as string))).toBeCloseTo(20, 1);
      });
    },
    60_000,
  );
});
