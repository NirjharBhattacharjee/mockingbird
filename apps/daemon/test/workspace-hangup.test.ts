import { afterEach, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { edit } from "@mockingbird/timeline";
import { until } from "./workspace-setup.ts";

/**
 * `mockingbird workspace` whose terminal window is closed in the middle of a render (#961): the
 * hang-up stops it as Ctrl+C does, so the render's engine and what that started end too. One
 * started with `nohup` stays up. ffmpeg and ffprobe are stand-ins that only wait, and the PATH
 * has no agent on it.
 */
const cli = join(import.meta.dir, "../src/cli.ts");

const alive = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

// Windows sends no hang-up a program can answer.
describe.skipIf(process.platform === "win32")("the workspace's terminal window closed", () => {
  let dir = "";
  const pids: number[] = [];
  afterEach(() => {
    // Only what this test started, by pid.
    for (const pid of pids.splice(0)) if (alive(pid)) process.kill(pid, "SIGKILL");
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  /** The real command, in a home under `dir`, with `first` on its PATH; `by` starts it. */
  const start = async (first: string, by: string[] = []) => {
    const workspace = Bun.spawn([...by, process.execPath, cli, "workspace", "--json"], {
      env: {
        ...process.env,
        PATH: `${first}:/usr/bin:/bin`,
        MOCKINGBIRD_HOME: join(dir, "home"),
        MOCKINGBIRD_PROJECTS: join(dir, "projects"),
      },
      stdin: "pipe",
      stdout: "pipe",
      stderr: "ignore",
    });
    pids.push(workspace.pid);
    const { value } = await workspace.stdout.getReader().read();
    const { port, token } = JSON.parse(new TextDecoder().decode(value));
    return { workspace, port, token };
  };

  test("one started with nohup stays up", async () => {
    dir = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-hangup-")));
    const { workspace, port, token } = await start(dir, ["nohup"]);
    for (let n = 0; n < 2; n++) {
      workspace.kill("SIGHUP");
      await Bun.sleep(200);
    }
    const res = await fetch(`http://127.0.0.1:${port}/api/state`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
    workspace.kill("SIGTERM");
    await workspace.exited;
    expect(workspace.exitCode).toBe(0);
  }, 20_000);

  for (const signal of ["SIGHUP", "SIGTERM", "SIGINT"] as const) {
    test(`${signal} mid-render ends the render and closes the workspace`, async () => {
      dir = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-hangup-")));
      const [bin, noted, folder] = ["bin", "noted", "Film"].map((d) => join(dir, d)) as [
        string,
        string,
        string,
      ];
      for (const d of [bin, noted, join(folder, "footage")]) mkdirSync(d, { recursive: true });
      // Each notes its own pid and that of what started it, then waits.
      for (const name of ["ffmpeg", "ffprobe"]) {
        const script = `#!/bin/sh\necho $PPID > "${noted}/$$.part"\nmv "${noted}/$$.part" "${noted}/$$"\nexec sleep 60\n`;
        writeFileSync(join(bin, name), script, { mode: 0o755 });
      }
      writeFileSync(join(folder, "footage", "a.mp4"), "not really a video");
      edit(join(folder, "videos", "Film", "project.json"), [
        { op: "add", type: "clip", path: "../../footage/a.mp4", from: 0, to: 4 },
      ]);

      const { workspace, port, token } = await start(bin);
      const post = async (path: string, body: object) => {
        const res = await fetch(`http://127.0.0.1:${port}${path}`, {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: JSON.stringify(body),
        });
        expect(res.status).toBeLessThan(300);
        return (await res.json()) as Record<string, string>;
      };
      const { project } = await post("/api/projects", { folder });
      const { thread } = await post(`/api/projects/${project}/threads`, {});
      await post(`/api/threads/${thread}/render`, { video: "Film", full: true });

      // The render's engine is what started a stand-in and isn't the workspace itself.
      const engineOf = (name: string) => Number(readFileSync(join(noted, name), "utf8"));
      const its = () =>
        readdirSync(noted).filter((n) => !n.endsWith(".part") && engineOf(n) !== workspace.pid);
      await until(() => its().length > 0, 15_000);
      const [child] = its() as [string];
      const [program, engine] = [Number(child), engineOf(child)];
      pids.push(...readdirSync(noted).map((n) => Number.parseInt(n, 10)), engine);
      expect([alive(program), alive(engine)]).toEqual([true, true]);

      if (signal === "SIGHUP") process.kill(engine, "SIGSTOP");
      workspace.kill(signal);
      if (signal === "SIGHUP") {
        // A closed window sends two, the system's and its shell's (zsh). The second comes here
        // while the render is still being stopped: its engine is held until then.
        await Bun.sleep(200);
        workspace.kill(signal);
        await Bun.sleep(50);
        process.kill(engine, "SIGCONT");
      }
      await workspace.exited;
      // Both are gone by then; the system may take a moment to clear away the stand-in.
      await until(() => !alive(program) && !alive(engine), 3000);
      expect({ code: workspace.exitCode, signal: workspace.signalCode }).toEqual({
        code: 0,
        signal: null,
      });
    }, 40_000);
  }
});
