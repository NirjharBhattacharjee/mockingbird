import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "../src/mcp/client.ts";
import { handle } from "../src/mcp/server.ts";
import { mcpTools } from "../src/mcp/tools.ts";
import type { Message } from "../src/mcp/types.ts";

/**
 * transcribe, scenes, pauses, frames and audio_stats stop when the client
 * cancels the call (#787): no ffmpeg, whisper-server or temp file left, and
 * no reply. Render and motion are in cancel.integration.test.ts (#729).
 */
const models = join(process.env.MOCKINGBIRD_HOME ?? join(homedir(), ".mockingbird"), "models");
const hello = join(import.meta.dir, "../../../bench/fixtures/hello.wav");

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION || process.platform === "win32")(
  "cancelling the inspection and transcription tools (integration)",
  () => {
    let dir = "";
    let video = "";
    let talk = "";
    const saved = {
      home: process.env.MOCKINGBIRD_HOME,
      model: process.env.MOCKINGBIRD_ASR_MODEL,
      tmp: process.env.TMPDIR,
    };
    beforeAll(() => {
      dir = mkdtempSync(join(tmpdir(), "mb-cancel-tools-"));
      // The real models, but a home of its own, so the user's data.db is never opened.
      mkdirSync(join(dir, "home"));
      symlinkSync(models, join(dir, "home", "models"));
      process.env.MOCKINGBIRD_HOME = join(dir, "home");
      process.env.MOCKINGBIRD_ASR_MODEL = "ggml-base.en.bin";
      mkdirSync(join(dir, "tmp"));
      process.env.TMPDIR = join(dir, "tmp");
      // Long enough that every tool is still reading when the cancel lands.
      video = join(dir, "long.mp4");
      const made = Bun.spawnSync([
        ...["ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi"],
        ...["-i", "testsrc2=size=1280x720:rate=30:duration=1800", "-f", "lavfi"],
        ...["-i", "sine=duration=1800", "-pix_fmt", "yuv420p", "-preset", "ultrafast"],
        ...["-shortest", video],
      ]);
      if (made.exitCode !== 0) throw new Error(made.stderr.toString());
      // hello.wav 87 times end to end: one unbroken stretch of speech, 392 s.
      talk = join(dir, "talk.wav");
      const looped = Bun.spawnSync(
        ["ffmpeg", "-v", "error", "-y", "-stream_loop", "86", "-i", hello, "-c", "pcm_s16le", talk],
        { stderr: "pipe" },
      );
      if (looped.exitCode !== 0) throw new Error(looped.stderr.toString());
    }, 120_000);
    afterAll(() => {
      for (const [key, value] of [
        ["MOCKINGBIRD_HOME", saved.home],
        ["MOCKINGBIRD_ASR_MODEL", saved.model],
        ["TMPDIR", saved.tmp],
      ] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      rmSync(dir, { recursive: true, force: true });
    });

    /** Programs still running with this test's folder in their command line. */
    const left = () =>
      Bun.spawnSync(["pgrep", "-fl", dir]).stdout.toString().trim().split("\n").filter(Boolean);

    /** Calls `name`, cancels it once `ready` says so, and times how long its programs took to go. */
    const cancel = async (
      name: string,
      args: Record<string, unknown>,
      ready: (m?: Message) => boolean,
    ) => {
      const tools = mcpTools(
        async () => ({}),
        () => {},
      );
      const client = new Client(() => {});
      let asked = 0;
      const stop = () => {
        if (asked) return;
        asked = performance.now();
        void handle(
          { jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 1 } },
          tools,
          [],
          () => {},
          client,
        );
      };
      const timer = setInterval(() => ready() && stop(), 20);
      const params = { name, arguments: args, _meta: { progressToken: "t" } };
      const reply = await handle(
        { jsonrpc: "2.0", id: 1, method: "tools/call", params },
        tools,
        [],
        (m) => ready(m as Message) && stop(),
        client,
      );
      clearInterval(timer);
      while (left().length && performance.now() - asked < 5000) await Bun.sleep(20);
      return { reply, asked, gone: performance.now() - asked };
    };

    const check = async (
      name: string,
      args: Record<string, unknown>,
      ready: (m?: Message) => boolean,
    ) => {
      const { reply, asked, gone } = await cancel(name, args, ready);
      expect(asked).toBeGreaterThan(0);
      expect(reply).toBeUndefined();
      expect(left()).toEqual([]);
      expect(gone).toBeLessThan(1000);
      console.log(`${name}: programs gone ${gone.toFixed(0)} ms after the cancel`);
      expect(await Array.fromAsync(new Bun.Glob("*").scan(join(dir, "tmp")))).toEqual([]);
    };

    /** An ffmpeg of this test is running: the tool has started reading. */
    const reading = () => left().some((p) => /ffmpeg/.test(p));

    for (const [name, args] of [
      ["scenes", { path: "video" }],
      ["pauses", { path: "video" }],
      ["audio_stats", { path: "video" }],
      ["frames", { path: "video", every: 1 }],
    ] as const) {
      test(`${name} cancelled mid-way leaves no ffmpeg or temp folder`, async () => {
        // The first ffmpeg of this test is the one making the file, done long before.
        await check(name, { ...args, path: video }, () => reading());
      }, 60_000);
    }

    test("transcribe cancelled mid-way leaves no whisper-server, ffmpeg or reply", async () => {
      let started = 0;
      await check("transcribe", { path: talk }, (m) => {
        // Cancel once whisper-server is up and has heard the first piece.
        if (m?.method === "notifications/progress") started ||= performance.now();
        return started > 0;
      });
    }, 300_000);

    test("transcribe cancelled while whisper-server is hearing a piece stops it", async () => {
      let heard = 0;
      await check("transcribe", { path: talk }, () => {
        if (!heard && left().some((p) => /whisper-server/.test(p))) heard = performance.now();
        return heard > 0 && performance.now() - heard > 1500;
      });
    }, 300_000);
  },
);
