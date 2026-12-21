import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { findChrome } from "../src/install/chrome.ts";

/**
 * An engine killed outright (SIGKILL) can't cancel its calls, so what each
 * call started has to go without it (#827). The other signals are in
 * cancel-tools.integration.test.ts.
 */
const models = join(process.env.MOCKINGBIRD_HOME ?? join(homedir(), ".mockingbird"), "models");
const hello = join(import.meta.dir, "../../../bench/fixtures/hello.wav");
const cli = join(import.meta.dir, "../src/cli.ts");

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION || process.platform === "win32")(
  "an engine killed mid-call (integration)",
  () => {
    let dir = "";
    const chrome = process.env.MOCKINGBIRD_CHROME || findChrome();
    const without: Record<string, boolean> = {
      motion: !chrome,
      transcribe: !Bun.which("whisper-server") || !existsSync(join(models, "ggml-base.en.bin")),
    };
    const file = (name: string) => join(dir, name);
    // Never with no folder, as when beforeAll failed: an empty pattern matches every program.
    const sweep = () => dir && Bun.spawnSync(["pkill", "-9", "-f", dir]);
    beforeAll(() => {
      dir = mkdtempSync(join(tmpdir(), "mb-killed-"));
      mkdirSync(file("tmp"));
      // The real models, but a home of its own, so the user's data.db is never opened.
      mkdirSync(file("home"));
      symlinkSync(models, join(file("home"), "models"));
      const make = (args: string[]) => {
        const made = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", ...args]);
        if (made.exitCode !== 0) throw new Error(made.stderr.toString());
      };
      const pattern = "testsrc2=size=1280x720:rate=30:duration=120";
      const encode = ["-pix_fmt", "yuv420p", "-preset", "ultrafast", "-shortest"];
      const tone = ["-f", "lavfi", "-i", "sine=duration=120"];
      make(["-f", "lavfi", "-i", pattern, ...tone, ...encode, file("long.mp4")]);
      // hello.wav 87 times end to end, 392 s of speech.
      make(["-stream_loop", "86", "-i", hello, "-c", "pcm_s16le", file("talk.wav")]);
      writeFileSync(file("page.html"), "<!doctype html><body>moving</body>");
    }, 60_000);
    afterAll(() => {
      sweep();
      if (dir) rmSync(dir, { recursive: true, force: true });
    });

    /** Programs still running with this test's folder in their command line. */
    const left = () =>
      Bun.spawnSync(["pgrep", "-fl", dir]).stdout.toString().trim().split("\n").filter(Boolean);

    const long = () => file("long.mp4");
    for (const [name, program, args] of [
      ["transcribe", /whisper-server/, () => ({ path: file("talk.wav") })],
      ["render", /ffmpeg/, () => ({ path: long(), clips: [{ from: 0, to: 120 }], draft: true })],
      [
        "motion",
        /chrome/i,
        () => ({ script: file("page.html"), size: "1080x1920", duration: 600 }),
      ],
      ["screen_normalize", /ffmpeg/, () => ({ path: long(), out: file("normal.mp4"), to: 120 })],
    ] as [string, RegExp, () => object][]) {
      test.skipIf(!!without[name])(
        `${name}'s programs go too`,
        async () => {
          const engine = Bun.spawn([process.execPath, cli, "mcp"], {
            env: {
              ...process.env,
              MOCKINGBIRD_HOME: file("home"),
              MOCKINGBIRD_ASR_MODEL: "ggml-base.en.bin",
              TMPDIR: file("tmp"),
              ...(chrome && { MOCKINGBIRD_CHROME: chrome }),
            },
            stdin: "pipe",
            stdout: "ignore",
            stderr: "ignore",
          });
          try {
            const params = { name, arguments: args() };
            const call = { jsonrpc: "2.0", id: 1, method: "tools/call", params };
            engine.stdin.write(`${JSON.stringify(call)}\n`);
            engine.stdin.flush();
            const running = () => left().some((p) => program.test(p));
            const until = performance.now() + 40_000;
            while (!running() && performance.now() < until) await Bun.sleep(20);
            await Bun.sleep(700); // past its start-up, into the work
            expect(running()).toBe(true);
            engine.kill("SIGKILL");
            await engine.exited;
            const killed = performance.now();
            while (left().length && performance.now() - killed < 5000) await Bun.sleep(20);
            expect(left()).toEqual([]);
            console.log(
              `${name}: programs gone ${(performance.now() - killed).toFixed(0)} ms after`,
            );
          } finally {
            engine.kill("SIGKILL");
            sweep(); // so one failure isn't the next one's too
          }
        },
        40_000,
      );
    }
  },
);
