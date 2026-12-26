import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launchChrome } from "@mockingbird/motion";
import { cancellable } from "@mockingbird/motion/children";
import { findChrome } from "../src/install/chrome.ts";
import { Client } from "../src/mcp/client.ts";
import { handle } from "../src/mcp/server.ts";
import { mcpTools } from "../src/mcp/tools.ts";
import type { Message } from "../src/mcp/types.ts";
import { type Call, callTool, ENDED } from "../src/workspace/engine.ts";

/**
 * A render or motion draw the client cancels stops at once (#729): no ffmpeg
 * or Chrome left, no partial MP4, no temp folder, and no reply.
 */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION || process.platform === "win32")(
  "cancelling a call (integration)",
  () => {
    let dir = "";
    let src = "";
    const saved = { home: process.env.MOCKINGBIRD_HOME, tmp: process.env.TMPDIR };
    beforeAll(() => {
      dir = mkdtempSync(join(tmpdir(), "mb-cancel-"));
      process.env.MOCKINGBIRD_CHROME ??= findChrome() ?? "";
      process.env.MOCKINGBIRD_HOME = join(dir, "home");
      src = join(dir, "long.mp4");
      const made = Bun.spawnSync([
        ...["ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi"],
        ...["-i", "testsrc2=size=1280x720:rate=30:duration=120", "-f", "lavfi"],
        ...["-i", "sine=duration=120", "-pix_fmt", "yuv420p", "-preset", "ultrafast"],
        ...["-shortest", src],
      ]);
      if (made.exitCode !== 0) throw new Error(made.stderr.toString());
      // Everything the call puts in a temp folder lands here, so none can hide.
      mkdirSync(join(dir, "tmp"));
      process.env.TMPDIR = join(dir, "tmp");
    }, 60_000);
    afterAll(() => {
      for (const [key, value] of [
        ["MOCKINGBIRD_HOME", saved.home],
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

    /**
     * Calls `name`; `arm` gets the cancel and gives what hears the call's
     * messages. Says what came back, and how long after the cancel its
     * programs were all gone.
     */
    const cancel = async (
      name: string,
      args: Record<string, unknown>,
      arm: (stop: () => void) => (m: Message) => void,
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
      const hear = arm(stop);
      const params = { name, arguments: args, _meta: { progressToken: "t" } };
      const reply = await handle(
        { jsonrpc: "2.0", id: 1, method: "tools/call", params },
        tools,
        [],
        (m) => hear(m as Message),
        client,
      );
      while (left().length && performance.now() - asked < 5000) await Bun.sleep(20);
      return { reply, asked, gone: performance.now() - asked };
    };

    const outputs = () =>
      readdirSync(dir).filter((f) => f !== "long.mp4" && /\.(mp4|srt)$/.test(f));

    test("a render cancelled mid-way leaves no ffmpeg, MP4 or temp folder", async () => {
      // A draft, so it's encoded: a plain cut would be copied.
      const { reply, asked, gone } = await cancel(
        "render",
        { path: src, clips: [{ from: 0, to: 120 }], draft: true },
        (stop) => (m) => m.method === "notifications/progress" && stop(),
      );
      expect(asked).toBeGreaterThan(0);
      expect(reply).toBeUndefined();
      expect(left()).toEqual([]);
      expect(gone).toBeLessThan(1000);
      console.log(`render: programs gone ${gone.toFixed(0)} ms after the cancel`);
      expect(outputs()).toEqual([]);
      expect(readdirSync(join(dir, "tmp"))).toEqual([]);
    }, 60_000);

    test.skipIf(!(process.env.MOCKINGBIRD_CHROME || findChrome()))(
      "a motion draw cancelled mid-way leaves no Chrome, ffmpeg, MP4 or temp folder",
      async () => {
        const page = join(dir, "page.html");
        writeFileSync(page, '<!doctype html><body style="margin:0;background:#123">moving</body>');
        // Motion reports no progress: cancel once Chrome has drawn for half a second.
        let timer: Timer | undefined;
        // Seen while drawing, so the check below looks where Chrome's profile really is (#940).
        let profile = false;
        const result = await cancel(
          "motion",
          { script: page, size: "1080x1920", duration: 600 },
          (stop) => {
            let started = 0;
            timer = setInterval(() => {
              if (!started && left().some((p) => /chrome/i.test(p))) started = performance.now();
              if (started && performance.now() - started > 500) {
                profile ||= readdirSync(join(dir, "tmp"), { recursive: true }).some((f) =>
                  String(f).includes("mockingbird-chrome-"),
                );
                stop();
              }
            }, 50);
            return () => {};
          },
        );
        clearInterval(timer);
        expect(result.asked).toBeGreaterThan(0);
        expect(profile).toBe(true);
        expect(result.reply).toBeUndefined();
        expect(left()).toEqual([]);
        expect(result.gone).toBeLessThan(1000);
        console.log(`motion: programs gone ${result.gone.toFixed(0)} ms after the cancel`);
        expect(outputs()).toEqual([]);
        expect(readdirSync(join(dir, "tmp"))).toEqual([]);
      },
      120_000,
    );

    /** The real engine, as the workspace starts it: its own environment has this test's TMPDIR. */
    const engine = {
      command: process.execPath,
      args: [join(import.meta.dir, "../src/cli.ts"), "mcp"],
    };

    test("an engine hung up on twice mid-render leaves nothing behind", async () => {
      const server = Bun.spawn([engine.command, ...engine.args], {
        env: { ...process.env },
        stdin: "pipe",
        stdout: "ignore",
        stderr: "ignore",
      });
      try {
        const args = { path: src, clips: [{ from: 0, to: 120 }], draft: true };
        const params = { name: "render", arguments: args };
        const call = { jsonrpc: "2.0", id: 1, method: "tools/call", params };
        server.stdin.write(`${JSON.stringify(call)}\n`);
        server.stdin.flush();
        const until = performance.now() + 30_000;
        while (!(left().length && outputs().length) && performance.now() < until) {
          await Bun.sleep(20);
        }
        expect(outputs()).not.toEqual([]);
        expect(readdirSync(join(dir, "tmp"))).not.toEqual([]);
        // A closed terminal window hangs up twice (#1272). The clean-up can take as little as
        // 2 ms, so hang up every millisecond until it's gone: one is sure to land inside it.
        while (server.exitCode === null && server.signalCode === null) {
          server.kill("SIGHUP");
          await Bun.sleep(1);
        }
        await server.exited;
        expect({ code: server.exitCode, signal: server.signalCode }).toEqual({
          code: 143,
          signal: null,
        });
        expect(left()).toEqual([]);
        expect(outputs()).toEqual([]);
        expect(readdirSync(join(dir, "tmp"))).toEqual([]);
      } finally {
        server.kill("SIGKILL");
      }
    }, 60_000);

    test.skipIf(!(process.env.MOCKINGBIRD_CHROME || findChrome()))(
      "an engine stopped mid-draw leaves no temp folder",
      async () => {
        const page = join(dir, "page.html");
        writeFileSync(page, "<!doctype html><body>moving</body>");
        const call = callTool({
          engine,
          dir,
          name: "motion",
          args: { script: page, size: "1080x1920", duration: 600 },
        });
        const done = call.done.catch((error: Error) => error.message);
        const until = performance.now() + 30_000;
        while (!left().some((p) => /chrome/i.test(p)) && performance.now() < until) {
          await Bun.sleep(50);
        }
        await Bun.sleep(500);
        await call.stop();
        expect(await done).toBe(ENDED);
        expect(left()).toEqual([]);
        expect(outputs()).toEqual([]);
        expect(readdirSync(join(dir, "tmp"))).toEqual([]);
      },
      60_000,
    );

    test.skipIf(!(process.env.MOCKINGBIRD_CHROME || findChrome()))(
      "draws that finish and fail side by side leave no temp folder",
      async () => {
        const calls: Call[] = [];
        const draw = (name: string, body: string) => {
          const script = join(dir, `${name}.html`);
          writeFileSync(script, `<!doctype html><body>${body}`);
          const out = join(dir, "home", `${name}.mp4`);
          const args = { script, out, size: "320x240", duration: 1 };
          const call = callTool({ engine, dir, name: "motion", args });
          calls.push(call);
          return call.done;
        };
        mkdirSync(join(dir, "home"), { recursive: true });
        const [drawn, failed] = await Promise.allSettled([
          draw("fine", "still"),
          draw("broken", '<script>throw new Error("broken page")</script>'),
        ]);
        await Promise.all(calls.map((call) => call.stop()));
        expect(drawn.status).toBe("fulfilled");
        expect(failed.status).toBe("rejected");
        expect(readdirSync(join(dir, "tmp"))).toEqual([]);
      },
      60_000,
    );

    test.skipIf(!(process.env.MOCKINGBIRD_CHROME || findChrome()))(
      "a profile that can't be removed at once is removed by trying again",
      async () => {
        const chrome = await launchChrome(process.env.MOCKINGBIRD_CHROME as string);
        const real = fs.rmSync;
        let refused = 0;
        const remove = spyOn(fs, "rmSync").mockImplementation((path, options) => {
          if (String(path).includes("mockingbird-chrome-") && refused++ < 2) {
            throw Object.assign(new Error("ENOTEMPTY"), { code: "ENOTEMPTY" });
          }
          real(path, options);
        });
        await chrome.close();
        remove.mockRestore();
        expect(refused).toBeGreaterThan(2);
        expect(readdirSync(join(dir, "tmp"))).toEqual([]);
      },
      60_000,
    );

    // A look board and a music bed draw through the same runner as `motion` (#940).
    test.skipIf(!(process.env.MOCKINGBIRD_CHROME || findChrome()))(
      "a look board and a music bed cancelled mid-way leave no temp folder",
      async () => {
        const look = join(dir, "home", "a.look.js");
        mkdirSync(join(dir, "home"), { recursive: true });
        // The shipped generator, where its imports are.
        const bed = join(import.meta.dir, "../../../plugin/skills/music/generators/lofi.js");
        writeFileSync(
          look,
          `export default { make: () => new Proxy({}, { get: () => () => {} }) };`,
        );
        for (const [name, args] of [
          ["look", { file: look, duration: 60, size: "1920x1080" }],
          ["music", { script: bed, duration: 7200, out: join(dir, "home", "bed.wav") }],
        ] as const) {
          let timer: Timer | undefined;
          const { reply, asked } = await cancel(name, args, (stop) => {
            let started = 0;
            timer = setInterval(() => {
              if (!started && left().some((p) => /chrome/i.test(p))) started = performance.now();
              if (started && performance.now() - started > 500) stop();
            }, 50);
            return () => {};
          });
          clearInterval(timer);
          // A call that ended before the cancel says why here.
          expect(asked, JSON.stringify(reply)).toBeGreaterThan(0);
          expect(reply).toBeUndefined();
          expect(left()).toEqual([]);
          expect(readdirSync(join(dir, "tmp"))).toEqual([]);
        }
      },
      120_000,
    );

    test("a workspace call stopped mid-render leaves no engine, ffmpeg, MP4 or temp folder", async () => {
      // The real engine, as the workspace starts it. Its ffmpeg is in a
      // process group of its own, so only the engine cancelling the call reaches it.
      let call: Call | undefined;
      const heard = new Promise<void>((started) => {
        call = callTool({
          engine,
          dir,
          name: "render",
          args: { path: src, clips: [{ from: 0, to: 120 }], draft: true },
          progress: { token: "t", on: () => started() },
        });
      });
      const running = call as unknown as Call;
      const done = running.done.catch((error: Error) => error.message);
      await Promise.race([heard, done]);
      expect(left().some((p) => /ffmpeg/.test(p))).toBe(true);
      const asked = performance.now();
      await running.stop();
      const gone = performance.now() - asked;
      expect(await done).toBe(ENDED);
      expect(left()).toEqual([]);
      expect(gone).toBeLessThan(3000);
      console.log(`workspace stop: engine and ffmpeg gone ${gone.toFixed(0)} ms after stop()`);
      expect(outputs()).toEqual([]);
      expect(readdirSync(join(dir, "tmp"))).toEqual([]);
    }, 60_000);

    test.skipIf(!(process.env.MOCKINGBIRD_CHROME || findChrome()))(
      "a Chrome a call launched, as captions do, is killed when the call is cancelled",
      async () => {
        const controller = new AbortController();
        const chrome = await cancellable(controller.signal, () =>
          launchChrome(process.env.MOCKINGBIRD_CHROME as string),
        );
        expect(left().some((p) => /chrome/i.test(p))).toBe(true);
        const asked = performance.now();
        controller.abort();
        while (left().length && performance.now() - asked < 5000) await Bun.sleep(20);
        const gone = performance.now() - asked;
        await chrome.close();
        expect(left()).toEqual([]);
        expect(gone).toBeLessThan(1000);
        console.log(`chrome: gone ${gone.toFixed(0)} ms after the cancel`);
        expect(readdirSync(join(dir, "tmp"))).toEqual([]);
      },
      60_000,
    );
  },
);
