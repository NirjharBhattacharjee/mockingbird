import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * The real engine and a real render (#1358): its client's end stops it, and a
 * client that only closed its input gets its video. `callTool` is the client
 * the workspace's own server is.
 */
const cli = join(import.meta.dir, "../src/cli.ts");
const workspace = join(import.meta.dir, "../src/workspace/engine.ts");

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION || process.platform === "win32")(
  "a render whose client is gone (integration)",
  () => {
    let dir = "";
    const file = (name: string) => join(dir, name);
    beforeAll(() => {
      dir = realpathSync(mkdtempSync(join(tmpdir(), "mb-gone-")));
      mkdirSync(file("tmp"));
      const made = Bun.spawnSync([
        ...["ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi"],
        ...["-i", "testsrc2=size=1280x720:rate=30:duration=120", "-f", "lavfi"],
        ...["-i", "sine=duration=120", "-pix_fmt", "yuv420p", "-preset", "ultrafast"],
        ...["-shortest", file("long.mp4")],
      ]);
      if (made.exitCode !== 0) throw new Error(made.stderr.toString());
    }, 60_000);
    /** Programs still running with this test's folder in their command line, by pid. */
    const left = () =>
      Bun.spawnSync(["pgrep", "-f", dir]).stdout.toString().trim().split("\n").filter(Boolean);
    afterAll(() => {
      if (!dir) return; // an empty pattern matches every program
      for (const pid of left()) process.kill(Number(pid), "SIGKILL");
      rmSync(dir, { recursive: true, force: true });
    });

    /** A draft, so it's encoded: a plain cut would be copied. */
    const render = (to: number) => ({
      name: "render",
      args: { path: file("long.mp4"), clips: [{ from: 0, to }], draft: true },
    });
    const engine = () => ({ command: process.execPath, args: [cli, "mcp"] });
    /** Runs `code` as a program of its own. The engine it starts inherits a home and a temp folder in `dir`. */
    const client = (code: string) => {
      writeFileSync(file("client.ts"), code);
      return Bun.spawn([process.execPath, file("client.ts")], {
        env: { ...process.env, MOCKINGBIRD_HOME: file("home"), TMPDIR: file("tmp") },
        stdout: "pipe",
        stderr: "inherit",
      });
    };
    const videos = () => readdirSync(dir).filter((f) => f !== "long.mp4" && f.endsWith(".mp4"));

    test("ends within seconds of the workspace that asked for it, and leaves nothing", async () => {
      const call = { engine: engine(), dir, ...render(120) };
      const proc = client(`import { callTool } from ${JSON.stringify(workspace)};
        const call = callTool(${JSON.stringify(call)});
        await call.done;`);
      const until = performance.now() + 30_000;
      while (!videos().length && performance.now() < until) await Bun.sleep(20);
      expect(videos()).not.toEqual([]);
      expect(readdirSync(file("tmp"))).not.toEqual([]);
      // The engine isn't named by the folder, so it's found as the client's child.
      const pids = Bun.spawnSync(["pgrep", "-P", String(proc.pid)]).stdout.toString();
      const pid = Number(pids.trim());
      expect(pid).toBeGreaterThan(1);
      const engineLeft = () => {
        try {
          return process.kill(pid, 0);
        } catch {
          return false;
        }
      };
      proc.kill("SIGKILL");
      await proc.exited;
      const killed = performance.now();
      while ((left().length || engineLeft()) && performance.now() - killed < 15_000) {
        await Bun.sleep(20);
      }
      const took = performance.now() - killed;
      expect(left()).toEqual([]);
      expect(engineLeft()).toBe(false);
      console.log(`render: all gone ${took.toFixed(0)} ms after its client`);
      expect(videos()).toEqual([]);
      expect(readdirSync(file("tmp"))).toEqual([]);
    }, 60_000);

    test("is finished and answered for a client that only closed its input", async () => {
      const { name, args } = render(20);
      const params = { name, arguments: args };
      const call = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params });
      const { command, args: rest } = engine();
      const proc = client(`const cmd = ${JSON.stringify([command, ...rest])};
        const engine = Bun.spawn(cmd, { stdin: "pipe", stdout: "pipe" });
        engine.stdin.write(${JSON.stringify(`${call}\n`)});
        engine.stdin.end();
        process.stdout.write(await new Response(engine.stdout).text());
        process.exitCode = await engine.exited;`);
      const { result } = JSON.parse(await new Response(proc.stdout).text());
      expect(result.isError).toBeUndefined();
      expect(await proc.exited).toBe(0);
      expect(videos()).toHaveLength(1);
      expect(left()).toEqual([]);
    }, 60_000);
  },
);
