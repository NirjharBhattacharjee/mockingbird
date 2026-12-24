import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

/**
 * `mockingbird transcribe` ended from outside takes what it started with it
 * (#881). Stand-ins for ffmpeg and whisper-server that only wait, and a VAD
 * that loads nothing, so no model is needed.
 */
const cli = join(import.meta.dir, "../src/cli.ts");
const vad = join(import.meta.dir, "../../../packages/vad/src/index.ts");

const alive = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

describe.skipIf(process.platform === "win32")("transcribe, ended from outside", () => {
  let dir = "";
  const pids: number[] = [];
  afterEach(() => {
    // Only the stand-ins this test started, by pid.
    for (const pid of pids.splice(0)) if (alive(pid)) process.kill(pid, "SIGKILL");
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  /** A program that notes its pid and waits; `--help` answers at once. */
  const standIn = (name: string) => {
    const script = `#!/bin/sh\n[ "$1" = --help ] && exit 0\necho $$ > "${dir}/${name}.pid"\nexec sleep 60\n`;
    writeFileSync(join(dir, name), script, { mode: 0o755 });
    return join(dir, name);
  };
  const pidOf = async (name: string) => {
    const file = join(dir, `${name}.pid`);
    const until = performance.now() + 10_000;
    while (!(existsSync(file) && readFileSync(file, "utf8").endsWith("\n"))) {
      if (performance.now() > until) throw new Error(`${name} never started`);
      await Bun.sleep(20);
    }
    const pid = Number(readFileSync(file, "utf8"));
    pids.push(pid);
    return pid;
  };

  /** A second of silence, which is read without ffmpeg. */
  const wav = () => {
    const b = Buffer.alloc(44 + 32_000);
    b.write("RIFF");
    b.writeUInt32LE(b.length - 8, 4);
    b.write("WAVEfmt ", 8);
    b.writeUInt32LE(16, 16);
    b.writeUInt16LE(1, 20); // PCM
    b.writeUInt16LE(1, 22); // mono
    b.writeUInt32LE(16_000, 24);
    b.writeUInt32LE(32_000, 28);
    b.writeUInt16LE(2, 32);
    b.writeUInt16LE(16, 34);
    b.write("data", 36);
    b.writeUInt32LE(32_000, 40);
    return b;
  };

  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP", "SIGKILL"] as const) {
    for (const [program, input] of [
      ["whisper-server", "a.wav"],
      ["ffmpeg", "a.mp4"],
    ] as const) {
      test(`${signal} ends its ${program} too`, async () => {
        dir = mkdtempSync(join(tmpdir(), "mb-ended-"));
        const home = join(dir, "home");
        mkdirSync(join(home, "models"), { recursive: true });
        for (const model of ["silero_vad.onnx", "ggml-base.en.bin"]) {
          writeFileSync(join(home, "models", model), "");
        }
        // Only a WAV is read without ffmpeg.
        writeFileSync(join(dir, input), input.endsWith(".wav") ? wav() : "not a wav");
        const preload = join(dir, "no-vad.ts");
        writeFileSync(
          preload,
          `import { SileroVad } from ${JSON.stringify(vad)};\nSileroVad.load = async () => ({ close: async () => {} }) as never;\n`,
        );
        const server = standIn("whisper-server");
        standIn("ffmpeg");
        // Another program's whisper-server, which must be left alone.
        const theirs = Bun.spawn(["sleep", "60"]);
        pids.push(theirs.pid);
        const command = Bun.spawn(
          [process.execPath, "--preload", preload, cli, "transcribe", join(dir, input)],
          {
            env: {
              ...process.env,
              PATH: `${dir}${delimiter}${process.env.PATH}`,
              MOCKINGBIRD_HOME: home,
              MOCKINGBIRD_ASR_MODEL: "ggml-base.en.bin",
              MOCKINGBIRD_WHISPER_SERVER: server,
            },
            stdout: "ignore",
            stderr: "ignore",
          },
        );
        pids.push(command.pid);
        const started = await pidOf(program);
        command.kill(signal);
        await command.exited;
        expect(command.signalCode).toBe(signal);
        const until = performance.now() + 5000;
        while (alive(started) && performance.now() < until) await Bun.sleep(20);
        expect(alive(started)).toBe(false);
        expect(alive(theirs.pid)).toBe(true);
      }, 20_000);
    }
  }
});
