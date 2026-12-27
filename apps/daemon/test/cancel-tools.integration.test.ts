import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { cancellable } from "@mockingbird/motion/children";
import { copyKeys } from "../src/inspect/keys.ts";
import { Client } from "../src/mcp/client.ts";
import { handle } from "../src/mcp/server.ts";
import { mcpTools } from "../src/mcp/tools.ts";
import type { Message } from "../src/mcp/types.ts";

/**
 * transcribe, scenes, pauses, frames and audio_stats stop when the client
 * cancels the call (#787), and so do sync, track, scopes, keys, samples and
 * colour (#794), and screen_frames, screen_watch and screen_normalize (#799): no ffmpeg, whisper-server or temp file left, and no reply.
 * Render and motion are in cancel.integration.test.ts (#729).
 */
const models = join(process.env.MOCKINGBIRD_HOME ?? join(homedir(), ".mockingbird"), "models");
const hello = join(import.meta.dir, "../../../bench/fixtures/hello.wav");

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION || process.platform === "win32")(
  "cancelling the inspection and transcription tools (integration)",
  () => {
    let dir = "";
    let video = "";
    let talk = "";
    let still = "";
    let brief = "";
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
      still = join(dir, "still.png");
      const drawn = Bun.spawnSync(
        ["ffmpeg", "-v", "error", "-i", video, "-frames:v", "1", "-y", still],
        { stderr: "pipe" },
      );
      if (drawn.exitCode !== 0) throw new Error(drawn.stderr.toString());
      // The screen_* tools list every frame first (37 s for the long video), so they get a short one.
      brief = join(dir, "brief.mp4");
      const little = Bun.spawnSync([
        ...["ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi"],
        ...["-i", "testsrc2=size=320x180:rate=30:duration=10", "-f", "lavfi"],
        ...["-i", "sine=duration=10", "-pix_fmt", "yuv420p", "-shortest", brief],
      ]);
      if (little.exitCode !== 0) throw new Error(little.stderr.toString());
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
    // Linux's pgrep lists the whole command line with -a, and only the name with -l.
    const list = process.platform === "linux" ? "-fa" : "-fl";
    const left = () =>
      Bun.spawnSync(["pgrep", list, dir]).stdout.toString().trim().split("\n").filter(Boolean);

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

    // A real ffmpeg can end on its own before the cancel is felt (the pauses case
    // above ended 881 ms after it with or without the fix), so these tools run a
    // stand-in ffmpeg that sleeps a minute: it is gone in time only if it was killed.
    describe("a program that would not end by itself", () => {
      let path = "";
      const spawn = Bun.spawn;
      beforeAll(() => {
        mkdirSync(join(dir, "bin"));
        const real = (name: string) => Bun.which(name) ?? name;
        // MB_SLOW: the arguments that make it hang; the empty string matches every call.
        for (const name of ["ffmpeg", "ffprobe"]) {
          const hang = name === "ffprobe" ? "*-read_intervals*" : '*"$MB_SLOW"*';
          const file = join(dir, "bin", name);
          writeFileSync(
            file,
            `#!/bin/sh\ncase "$*" in ${hang}) sleep 60;; *) exec ${real(name)} "$@";; esac\n`,
          );
          chmodSync(file, 0o755);
        }
        path = process.env.PATH ?? "";
        process.env.PATH = `${join(dir, "bin")}:${path}`;
        // Bun.spawn looks programs up on the PATH the process started with, unless given an env.
        Bun.spawn = ((cmd: string[], o?: object) =>
          spawn(cmd, { env: process.env, ...o })) as typeof Bun.spawn;
      });
      afterAll(() => {
        Bun.spawn = spawn;
        process.env.PATH = path;
        delete process.env.MB_SLOW;
        // No folder if the setup failed, and an empty pattern matches every program.
        if (dir) Bun.spawnSync(["pkill", "-f", dir]);
      });
      const hung = (re: RegExp) => () => left().some((p) => re.test(p));
      const slow = (match: string) => {
        process.env.MB_SLOW = match;
      };

      test("sync", async () => {
        slow("");
        await check("sync", { paths: [video, video] }, hung(/ffmpeg/));
      }, 30_000);
      test("track", async () => {
        slow("");
        await check("track", { path: video, to: 5, box: { x: 0.1, y: 0.1 } }, hung(/ffmpeg/));
      }, 30_000);
      test("scopes", async () => {
        slow("");
        await check("scopes", { path: video, to: 5 }, hung(/ffmpeg/));
      }, 30_000);
      test("scopes' pictures", async () => {
        slow("filter_complex");
        await check("scopes", { path: video, to: 5, images: true }, hung(/filter_complex/));
      }, 30_000);
      test("color_match against a reference", async () => {
        slow("");
        const shot = { path: video, to: 5 };
        await check("color_match", { clip: shot, reference: shot }, hung(/ffmpeg/));
      }, 30_000);
      test("color_grade", async () => {
        slow("");
        await check("color_grade", { clip: { path: video, to: 5 } }, hung(/ffmpeg/));
        const project = join(dir, "grade.json");
        const clip = { id: "c1", path: video, from: 0, to: 5 };
        const text = JSON.stringify({
          version: 1,
          clips: [clip],
          texts: [],
          inserts: [],
          audio: [],
        });
        writeFileSync(project, text);
        await check("color_grade", { project }, hung(/ffmpeg/));
        expect(readFileSync(project, "utf8")).toBe(text);
      }, 30_000);
      test("color_lut import", async () => {
        slow("-frames:v");
        const args = { op: "import", path: still, name: "cancel-test" };
        await check("color_lut", args, hung(/-frames:v/));
      }, 30_000);
      test("pauses", async () => {
        slow("");
        await check("pauses", { path: video }, hung(/ffmpeg/));
      }, 30_000);

      // The screen_* tools run their ffmpeg through runBoundedProcess (#799).
      test("screen_frames", async () => {
        const args = { path: brief, times: [1], outDir: join(dir, "screen-frames") };
        slow("");
        await check("screen_frames", args, hung(/ffmpeg/));
      }, 30_000);
      test("screen_watch", async () => {
        const args = { path: brief, out: join(dir, "watch.png"), to: 5 };
        slow("");
        await check("screen_watch", args, hung(/ffmpeg/));
      }, 30_000);
      test("screen_normalize", async () => {
        slow("");
        const args = { path: video, out: join(dir, "normalized.mp4"), to: 5 };
        await check("screen_normalize", args, hung(/ffmpeg/));
      }, 30_000);

      // Each is in a process group of its own, so the engine has to take it down (#803, #821).
      // whisper-server runs behind a wrapper that doesn't exec it, so there are two of it.
      const whispers = () => left().filter((p) => /whisper-server/.test(p)).length === 2;
      for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) {
        for (const [name, started] of [
          ["screen_watch", hung(/ffmpeg/)],
          ["transcribe", whispers],
        ] as const) {
          test(`${name}'s programs die with an engine sent ${signal}`, async () => {
            const watch = name === "screen_watch";
            slow(watch ? "" : "matches nothing");
            const wrapper = join(dir, "bin", "whisper-server");
            const real = Bun.which("whisper-server", { PATH: path });
            writeFileSync(wrapper, `#!/bin/sh\n"${real}" "$@"\nexit $?\n`, { mode: 0o755 });
            const cli = join(import.meta.dir, "../src/cli.ts");
            const engine = spawn([process.execPath, cli, "mcp"], {
              env: { ...process.env, MOCKINGBIRD_WHISPER_SERVER: wrapper },
              stdin: "pipe",
              stdout: "ignore",
              stderr: "ignore",
            });
            try {
              const args = watch
                ? { path: brief, out: join(dir, "watch.png"), to: 5 }
                : { path: talk };
              const params = { name, arguments: args };
              const call = { jsonrpc: "2.0", id: 1, method: "tools/call", params };
              engine.stdin.write(`${JSON.stringify(call)}\n`);
              engine.stdin.flush();
              const until = performance.now() + 20_000;
              while (!started() && performance.now() < until) await Bun.sleep(20);
              expect(started()).toBe(true);
              engine.kill(signal);
              expect(await engine.exited).toBe(143);
              expect(left()).toEqual([]);
            } finally {
              engine.kill("SIGKILL");
            }
          }, 30_000);
        }
      }

      test("keys' ffprobe stops with the call", async () => {
        const stop = new AbortController();
        const keys = cancellable(stop.signal, () => copyKeys(video, 30, [{ from: 0, to: 5 }]));
        while (!left().some((p) => /ffprobe/.test(p))) await Bun.sleep(20);
        const asked = performance.now();
        stop.abort();
        await keys.catch(() => {});
        while (left().length && performance.now() - asked < 5000) await Bun.sleep(20);
        expect(left()).toEqual([]);
        expect(performance.now() - asked).toBeLessThan(1000);
      }, 30_000);
    });
  },
);
