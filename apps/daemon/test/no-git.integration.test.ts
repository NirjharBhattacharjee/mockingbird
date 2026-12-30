import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

/** What needs no git works without it: an agent's tools on a single video (#1361). */

const models = join(process.env.MOCKINGBIRD_HOME ?? join(homedir(), ".mockingbird"), "models");
const real = [models, join(homedir(), ".mockingbird", "models")].find((d) =>
  existsSync(join(d, "ggml-base.en.bin")),
);
const hello = join(import.meta.dir, "../../../bench/fixtures/hello.wav");
const cli = join(import.meta.dir, "../src/cli.ts");

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION || process.platform === "win32")(
  "with no git on this computer (integration)",
  () => {
    let dir = "";
    const at = (...names: string[]) => join(dir, ...names);
    beforeAll(() => {
      dir = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-no-git-")));
      for (const d of ["bin", "home", "home/models"]) mkdirSync(at(d));
      for (const name of ["ffmpeg", "ffprobe", "whisper-server"]) {
        const found = Bun.which(name);
        if (found) symlinkSync(found, at("bin", name));
      }
      // One that fails as Apple's does without its tools, and notes that it was asked.
      writeFileSync(at("bin", "git"), `#!/bin/sh\necho "$*" >> "${at("asked")}"\nexit 1\n`, {
        mode: 0o755,
      });
      for (const name of ["ggml-base.en.bin", "silero_vad.onnx"]) {
        if (real) symlinkSync(join(real, name), at("home", "models", name));
      }
      const made = Bun.spawnSync([
        ...["ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi"],
        ...["-i", "testsrc2=size=640x360:rate=30", "-i", hello, "-pix_fmt", "yuv420p"],
        ...["-shortest", at("talk.mp4")],
      ]);
      if (made.exitCode !== 0) throw new Error(made.stderr.toString());
    }, 60_000);
    afterAll(() => {
      if (dir) rmSync(dir, { recursive: true, force: true });
    });

    /** Calls the engine's tool `name` as an agent does. */
    async function tool(name: string, args: object) {
      const engine = Bun.spawn([process.execPath, cli, "mcp"], {
        env: {
          ...process.env,
          PATH: at("bin"),
          MOCKINGBIRD_HOME: at("home"),
          MOCKINGBIRD_ASR_MODEL: "ggml-base.en.bin",
        },
        stdin: "pipe",
        stdout: "pipe",
        stderr: "ignore",
      });
      try {
        const call = {
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name, arguments: args },
        };
        engine.stdin.write(`${JSON.stringify(call)}\n`);
        engine.stdin.flush();
        let said = "";
        const text = new TextDecoder();
        for await (const chunk of engine.stdout) {
          said += text.decode(chunk, { stream: true });
          for (const line of said.split("\n").slice(0, -1)) {
            const m = JSON.parse(line);
            if (m.id === 1) return m.result as { isError?: boolean; content: { text?: string }[] };
          }
        }
        throw new Error(`no answer to ${name}: ${said}`);
      } finally {
        engine.kill();
        await engine.exited;
      }
    }

    test.skipIf(!real || !Bun.which("whisper-server"))(
      "a video is transcribed",
      async () => {
        const got = await tool("transcribe", { path: at("talk.mp4") });
        expect(got.isError).toBeFalsy();
        expect(JSON.stringify(got.content).toLowerCase()).toContain("hello");
      },
      120_000,
    );

    test("an edit is made and rendered", async () => {
      const project = at("project.json");
      const ops = [{ op: "add", type: "clip", path: at("talk.mp4"), from: 0, to: 1 }];
      const edited = await tool("edit", { project, ops });
      expect(edited.isError).toBeFalsy();
      const made = await tool("render", { project, draft: true });
      expect(JSON.stringify(made)).toContain(".mp4");
      expect(made.isError).toBeFalsy();
      // It was looked at, and never asked for anything but its version.
      const asked = readFileSync(at("asked"), "utf8").trim().split("\n");
      expect(new Set(asked)).toEqual(new Set(["--version"]));
    }, 120_000);
  },
);
