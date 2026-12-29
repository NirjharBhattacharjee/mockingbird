import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  dtwFlags,
  dtwPreset,
  parseVerboseJson,
  requestTimeoutMs,
  speedFlags,
  startWhisperServer,
  stripNonSpeech,
  WhisperServerEngine,
} from "../src/index.ts";

// Most of these start programs, which on a busy Mac can take over Bun's 5 s (#1119). The ones
// about promptness check their own time.
setDefaultTimeout(30_000);

describe("parseVerboseJson", () => {
  test("keeps the language Whisper names when it was asked to detect one", () => {
    expect(parseVerboseJson({ language: "german", segments: [] }).language).toBe("german");
    expect(parseVerboseJson({ segments: [] })).not.toHaveProperty("language");
  });

  test("joins segments that split a word without inserting a space", () => {
    const result = parseVerboseJson({
      segments: [
        { text: " a test of the dict", words: [] },
        { text: "ation pipeline.\n", words: [] },
      ],
    });
    expect(result.text).toBe("a test of the dictation pipeline.");
  });

  test("confidence is the mean probability of spoken words, ignoring punctuation", () => {
    const result = parseVerboseJson({
      segments: [
        {
          text: " yes, please.",
          words: [
            { word: " yes", start: 0, end: 0.2, probability: 0.9 },
            { word: ",", start: 0.2, end: 0.2, probability: 0.1 },
            { word: " please", start: 0.2, end: 0.5, probability: 0.7 },
            { word: ".", start: 0.5, end: 0.5, probability: 0.1 },
          ],
        },
      ],
    });
    expect(result.confidence).toBeCloseTo(0.8);
    expect(result.words[2]).toEqual({
      word: " please",
      startMs: 200,
      endMs: 500,
      probability: 0.7,
    });
  });

  test("stripNonSpeech: false keeps the tags and pauses Whisper wrote (#352)", async () => {
    const raw = " [MUSIC] so... we start\u2026 now.";
    const segments = [{ text: raw }];
    expect(parseVerboseJson({ segments }).text).toBe("so we start now.");
    expect(parseVerboseJson({ segments }, false).text).toBe(raw);
    const server = Bun.serve({ port: 0, fetch: () => Response.json({ segments }) });
    const engine = new WhisperServerEngine(`http://127.0.0.1:${server.port}`, "m");
    const audio = { samples: new Int16Array(160), sampleRate: 16_000 };
    try {
      expect((await engine.transcribe(audio)).text).toBe("so we start now.");
      expect((await engine.transcribe(audio, { stripNonSpeech: false })).text).toBe(raw);
    } finally {
      server.stop(true);
    }
  });

  test("empty response yields empty text and zero confidence", () => {
    expect(parseVerboseJson({})).toEqual({ text: "", confidence: 0, words: [] });
  });

  test("a word whisper-server starts after it ends starts where it was heard (#253)", () => {
    const w = (word: string, start: number, end: number, t_dtw?: number) => ({
      word,
      start,
      end,
      probability: 0.9,
      ...(t_dtw !== undefined && { t_dtw }),
    });
    const { words } = parseVerboseJson({
      segments: [
        { text: " Hi.", words: [w(" Hi.", 3.1, 3.6)] },
        {
          text: " What is it called?",
          words: [
            w(" What", 8.88, 6.03),
            w(" is", 8.88, 6.65, 610),
            w(" it", 8.88, 7.27),
            w(" called", 8.88, 10.06),
            w("?", 10.06, 10.06),
          ],
        },
      ],
    });
    expect(words.map((x) => [x.startMs, x.endMs])).toEqual([
      [3100, 3600],
      [3600, 6030],
      [6100, 6650],
      [6650, 7270],
      // A start before its end is kept.
      [8880, 10060],
      [10060, 10060],
    ]);
  });
});

describe("stripNonSpeech", () => {
  test("drops the dots Whisper writes for a pause", () => {
    expect(stripNonSpeech("But... I think so.")).toBe("But I think so.");
    expect(stripNonSpeech("Wait. . . really?")).toBe("Wait really?");
    expect(stripNonSpeech("So… anyway.")).toBe("So anyway.");
  });

  test("drops bracketed sounds", () => {
    expect(stripNonSpeech("[BLANK_AUDIO]")).toBe("");
    expect(stripNonSpeech("Hello [MUSIC] there.")).toBe("Hello there.");
  });

  test("keeps round brackets, which can be dictated", () => {
    expect(stripNonSpeech("See the docs (page 3).")).toBe("See the docs (page 3).");
  });

  test("keeps ordinary sentences and their full stops", () => {
    expect(stripNonSpeech("One. Two. Three.")).toBe("One. Two. Three.");
    expect(stripNonSpeech("  Hello   world. ")).toBe("Hello world.");
  });
});

describe("speedFlags", () => {
  test("skips the language pass when this whisper-server can", () => {
    expect(
      speedFlags(
        "  -nlp,      --no-language-probabilities [false  ] exclude language probabilities",
      ),
    ).toEqual(["-nlp"]);
  });

  test("passes nothing to a version that doesn't know the flag", () => {
    expect(speedFlags("usage: whisper-server [options]\n  -t N, --threads N")).toEqual([]);
    expect(speedFlags("")).toEqual([]);
  });
});

describe("DTW timestamps", () => {
  test("names the preset for each stock model, quantized or not, and none for a fine-tune", () => {
    expect(dtwPreset("/m/ggml-large-v3-q5_0.bin")).toBe("large.v3");
    expect(dtwPreset("ggml-large-v3-turbo-q8_0.bin")).toBe("large.v3.turbo");
    expect(dtwPreset("ggml-base.en.bin")).toBe("base.en");
    expect(dtwPreset("ggml-small.en-q5_1.bin")).toBe("small.en");
    expect(dtwPreset("ggml-bangla-ft.bin")).toBeUndefined();
  });

  test("turns flash attention off for it, and asks nothing of a server without it", () => {
    const help = "  -nfa, --no-flash-attn\n  -dtw MODEL --dtw MODEL";
    expect(dtwFlags(help, "large.v3")).toEqual(["-nfa", "--dtw", "large.v3"]);
    expect(dtwFlags(help, undefined)).toEqual([]);
    expect(dtwFlags("  -t N, --threads N", "large.v3")).toEqual([]);
  });

  test("reads t_dtw, in hundredths of a second, as atMs", () => {
    const words = parseVerboseJson({
      segments: [
        {
          text: " same create",
          words: [
            { word: " same", start: 15.01, end: 15.27, probability: 0.9, t_dtw: 1560 },
            { word: " create", start: 15.4, end: 15.88, probability: 0.9, t_dtw: -1 },
          ],
        },
      ],
    }).words;
    expect(words[0]?.atMs).toBe(15_600);
    expect(words[1]).not.toHaveProperty("atMs");
  });
});

describe("WhisperServerEngine language", () => {
  test("asks for English unless told another language", async () => {
    const asked: string[] = [];
    const server = Bun.serve({
      port: 0,
      fetch: async (request) => {
        asked.push(String((await request.formData()).get("language")));
        return Response.json({ segments: [] });
      },
    });
    const url = `http://127.0.0.1:${server.port}`;
    const audio = { samples: new Int16Array(160), sampleRate: 16_000 };
    try {
      await new WhisperServerEngine(url, "m").transcribe(audio);
      await new WhisperServerEngine(url, "m", "de").transcribe(audio);
    } finally {
      server.stop(true);
    }
    expect(asked).toEqual(["en", "de"]);
  });

  test("a server that never answers is an error, not an endless wait (#320)", async () => {
    const server = Bun.serve({ port: 0, fetch: () => new Promise<Response>(() => {}) });
    const url = `http://127.0.0.1:${server.port}`;
    const audio = { samples: new Int16Array(16_000 * 3), sampleRate: 16_000 };
    try {
      const engine = new WhisperServerEngine(url, "m", "en", (seconds) => seconds * 50);
      await expect(engine.transcribe(audio)).rejects.toThrow(
        "whisper-server didn't answer in 0 s for 3 s of audio",
      );
    } finally {
      server.stop(true);
    }
  });

  test("the wait scales with the audio", () => {
    expect(requestTimeoutMs(0)).toBe(60_000);
    expect(requestTimeoutMs(300)).toBe(60_000 + 1_500_000);
  });
});

// These fake whisper-server with a shell script, which Windows can't run.
// ponytail: a .cmd fake when whisper-server ships for Windows (#153).
describe.skipIf(process.platform === "win32")("startWhisperServer flags", () => {
  const dirs: string[] = [];
  afterAll(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });

  /**
   * A stand-in whisper-server: answers --help by running `onHelp` (shell),
   * and otherwise records its arguments and exits, which startWhisperServer
   * reports as a failed start.
   */
  function fakeServer(onHelp: string) {
    const dir = mkdtempSync(join(tmpdir(), "mockingbird-whisper-"));
    dirs.push(dir);
    const args = join(dir, "args");
    const binary = join(dir, "whisper-server");
    writeFileSync(
      binary,
      `#!/bin/sh
[ "$1" = warm ] && exit
if [ "$1" = "--help" ]; then ${onHelp}; exit 0; fi
echo "$@" > "${args}"
exit 3
`,
    );
    chmodSync(binary, 0o755);
    // Run once: a Mac checks a new script before its first run, which can take over a second
    // on a busy one and isn't the time these tests are about (#1119). A rewrite isn't checked again.
    Bun.spawnSync([binary, "warm"]);
    return { binary, args: () => readFileSync(args, "utf8") };
  }

  const start = (binary: string, helpTimeoutMs?: number) =>
    startWhisperServer({
      binary,
      modelPath: "/m.bin",
      port: 1,
      readyTimeoutMs: 5_000,
      helpTimeoutMs,
    });

  test("starts with -nlp when this whisper-server has it", async () => {
    const server = fakeServer('echo "  -nlp, --no-language-probabilities"');
    await expect(start(server.binary)).rejects.toThrow("exited with 3");
    expect(server.args().trim().split(" ")).toContain("-nlp");
  });

  test("starts without it when it doesn't", async () => {
    const server = fakeServer('echo "  -t N, --threads N"');
    await expect(start(server.binary)).rejects.toThrow("exited with 3");
    expect(server.args()).not.toContain("-nlp");
  });

  test("a --help that hangs doesn't hold up the start", async () => {
    // The shell's `sleep` keeps --help's output open even after the shell is
    // killed, which is what a stuck binary's own children would do.
    const server = fakeServer('sleep 10; echo "  -nlp, --no-language-probabilities"');
    const started = performance.now();
    await expect(start(server.binary, 200)).rejects.toThrow("exited with 3");
    expect(performance.now() - started).toBeLessThan(4_500); // waiting would take 10 s
    expect(server.args()).not.toContain("-nlp");
  });

  test("a --help that ignores SIGTERM doesn't hold up the start", async () => {
    const server = fakeServer("trap '' TERM; sleep 10");
    const started = performance.now();
    await expect(start(server.binary, 200)).rejects.toThrow("exited with 3");
    expect(performance.now() - started).toBeLessThan(4_500); // waiting would take 10 s
  });

  test("a --help that closes its output but keeps running isn't left behind", async () => {
    // Its output is complete, so its flags count; the process itself is stopped.
    const server = fakeServer(
      'echo "  -nlp, --no-language-probabilities"; exec >&- 2>&-; sleep 10',
    );
    const started = performance.now();
    await expect(start(server.binary)).rejects.toThrow("exited with 3");
    expect(performance.now() - started).toBeLessThan(8_000); // waiting for it would take 10 s
    expect(server.args()).toContain("-nlp");
    const running = Bun.spawnSync(["pgrep", "-f", server.binary]).stdout.toString().trim();
    expect(running).toBe("");
  });

  test("flags printed before a --help hangs aren't used", async () => {
    // Only a --help that finishes is trusted: a partial one falls back to no
    // extra flags, same as one that printed nothing.
    const server = fakeServer('echo "  -nlp, --no-language-probabilities"; sleep 10');
    const started = performance.now();
    await expect(start(server.binary, 200)).rejects.toThrow("exited with 3");
    expect(performance.now() - started).toBeLessThan(4_500); // waiting would take 10 s
    expect(server.args()).not.toContain("-nlp");
  });

  // A whisper-server on PATH can be a wrapper that doesn't exec the real one (#821).
  for (const [when, onHelp, serve] of [
    ["it starts", "true", true],
    ["--help hangs", 'sleep 60 & echo $! > "$0.pid"; wait', false],
  ] as const) {
    test(`a cancel while ${when} kills what a wrapper started too`, async () => {
      const { binary } = fakeServer(onHelp);
      if (serve) {
        const script = readFileSync(binary, "utf8");
        writeFileSync(binary, script.replace("exit 3", 'sleep 60 & echo $! > "$0.pid"; wait'));
      }
      const pidOf = () => {
        try {
          return Number(readFileSync(`${binary}.pid`, "utf8"));
        } catch {
          return 0;
        }
      };
      // 0, for no pid file yet, would be the test run's own process group.
      const alive = () =>
        pidOf() > 0 && Bun.spawnSync(["kill", "-0", String(pidOf())]).exitCode === 0;
      const stop = new AbortController();
      const { signal } = stop;
      const ended = startWhisperServer({ binary, modelPath: "/m.bin", port: 1, signal }).then(
        () => "started",
        (error) => (error as Error).name,
      );
      try {
        const until = Date.now() + 4000;
        while (!pidOf() && Date.now() < until) await Bun.sleep(10);
        expect(alive()).toBe(true);
        const asked = performance.now();
        stop.abort();
        while (alive() && performance.now() - asked < 2000) await Bun.sleep(10);
        expect(alive()).toBe(false);
        expect(await ended).toBe("AbortError");
        expect(performance.now() - asked).toBeLessThan(2000);
      } finally {
        if (alive()) process.kill(pidOf(), "SIGKILL");
      }
    }, 15_000);
  }

  // Outside a call the child isn't killed, and it holds stderr open for as long as it lives.
  for (const [how, end, said] of [
    ["is killed", "kill -9 $$", "the computer ran short of memory"],
    ["exits", "exit 3", "exited with 3: no model"],
  ] as const) {
    test(`a wrapper that ${how} and leaves its child running doesn't hold up the error`, async () => {
      const { binary } = fakeServer("true");
      const script = readFileSync(binary, "utf8");
      const leave = `sleep 12 & echo $! > "$0.pid"; echo "no model" >&2; ${end}`;
      writeFileSync(
        binary,
        script.replace("exit 3", () => leave),
      );
      const started = performance.now();
      try {
        await expect(start(binary)).rejects.toThrow(said);
        expect(performance.now() - started).toBeLessThan(6_000); // waiting would take 12 s
      } finally {
        const pid = Number(readFileSync(`${binary}.pid`, "utf8"));
        if (pid > 0) Bun.spawnSync(["kill", "-9", String(pid)]);
      }
    }, 15_000);
  }

  // The port is answered here, and drops what it's asked: all that ends is the program (#1357).
  const exec = 'echo "no idea" >&2; echo $$ > "$0.pid"; exec sleep 60';
  const wrap = 'sleep 60 & echo $! > "$0.pid"; wait $!; exit $?';
  const ran = "the speech engine stopped, most likely because the computer ran short of memory";
  for (const [how, run, end, said] of [
    ["is killed", exec, (pid) => process.kill(pid, "SIGKILL"), ran],
    ["is killed in its wrapper", wrap, (pid) => process.kill(pid, "SIGKILL"), ran],
    ["ends", exec, (pid) => process.kill(pid, "SIGTERM"), "exited with SIGTERM: no idea"],
    ["is still there", exec, () => {}],
    ["is stopped here", exec, (_, stop) => void stop()],
  ] as [string, string, (pid: number, stop: () => Promise<void>) => void, string?][]) {
    test(`a request says why it failed when the server ${how}`, async () => {
      const { binary } = fakeServer("true");
      const script = readFileSync(binary, "utf8");
      writeFileSync(
        binary,
        script.replace("exit 3", () => run),
      );
      let asked = () => {};
      const port = Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        socket: {
          data(socket, data) {
            if (data.toString("latin1").startsWith("GET /health"))
              return void socket.end("HTTP/1.1 200 OK\r\ncontent-length: 2\r\n\r\nok");
            asked();
            socket.terminate();
          },
        },
      });
      const server = await startWhisperServer({ binary, modelPath: "/m.bin", port: port.port });
      try {
        const until = Date.now() + 4000;
        const started = () => Bun.file(`${binary}.pid`).size > 0;
        while (!started() && Date.now() < until) await Bun.sleep(10);
        asked = () => end(Number(readFileSync(`${binary}.pid`, "utf8")), server.stop);
        const audio = { sampleRate: 16_000, samples: new Int16Array(1600) };
        const why = await server.engine.transcribe(audio).then(String, (e: Error) => e.message);
        if (said) expect(why).toContain(said);
        else expect(why).not.toMatch(/memory|exited|object/);
      } finally {
        port.stop(true);
        await server.stop();
      }
    });
  }

  test("stop() ends a wrapper's child as well, in a call", async () => {
    const { binary } = fakeServer("true");
    const health = Bun.serve({ port: 0, fetch: () => new Response("ok") });
    const script = readFileSync(binary, "utf8");
    writeFileSync(binary, script.replace("exit 3", 'sleep 60 & echo $! > "$0.pid"; wait'));
    const { signal } = new AbortController();
    try {
      const port = Number(health.port);
      const server = await startWhisperServer({ binary, modelPath: "/m.bin", port, signal });
      const until = Date.now() + 4000;
      while (!(await Bun.file(`${binary}.pid`).exists()) && Date.now() < until) await Bun.sleep(10);
      await Bun.sleep(50);
      const pid = readFileSync(`${binary}.pid`, "utf8").trim();
      expect(Bun.spawnSync(["kill", "-0", pid]).exitCode).toBe(0);
      await server.stop();
      expect(Bun.spawnSync(["kill", "-0", pid]).exitCode).not.toBe(0);
    } finally {
      health.stop(true);
      Bun.spawnSync(["pkill", "-f", binary]);
    }
  }, 15_000);
});
