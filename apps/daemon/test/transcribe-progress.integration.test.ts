import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { handle } from "../src/mcp/server.ts";
import { transcriptTools } from "../src/transcript/tools.ts";

const models = join(process.env.MOCKINGBIRD_HOME ?? join(homedir(), ".mockingbird"), "models");
const hello = join(import.meta.dir, "../../../bench/fixtures/hello.wav");
const dir = mkdtempSync(join(tmpdir(), "mb-progress-"));
const saved = { home: process.env.MOCKINGBIRD_HOME, model: process.env.MOCKINGBIRD_ASR_MODEL };
afterAll(() => {
  for (const [key, value] of [
    ["MOCKINGBIRD_HOME", saved.home],
    ["MOCKINGBIRD_ASR_MODEL", saved.model],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(dir, { recursive: true, force: true });
});

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("transcribe progress (integration)", () => {
  test("6.5 minutes of unbroken speech reports progress to the end, in pieces (#320)", async () => {
    // The real models, but a home of its own, so the user's data.db is never opened.
    const home = join(dir, "home");
    mkdirSync(home);
    symlinkSync(models, join(home, "models"));
    process.env.MOCKINGBIRD_HOME = home;
    process.env.MOCKINGBIRD_ASR_MODEL = "ggml-base.en.bin";
    // hello.wav 87 times end to end: its pauses are too short for VAD, so
    // it's one stretch of speech, 392 s long, as a long unbroken talk is.
    const long = join(dir, "long.wav");
    const made = Bun.spawnSync(
      ["ffmpeg", "-v", "error", "-y", "-stream_loop", "86", "-i", hello, "-c", "pcm_s16le", long],
      { stderr: "pipe" },
    );
    expect(made.stderr.toString()).toBe("");
    const sent: { params: { progressToken: string; progress: number; total: number } }[] = [];
    const reply = (await handle(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "transcribe", arguments: { path: long }, _meta: { progressToken: "p" } },
      },
      transcriptTools(
        () => {},
        async () => "",
      ),
      [],
      (m) => sent.push(m as (typeof sent)[number]),
    )) as { result: { content: { text: string }[]; isError?: boolean } };
    const text = reply.result.content[0]?.text ?? "";
    expect(reply.result.isError).toBeUndefined();
    // One piece of at most 5 minutes, then the rest: a notification after each.
    expect(sent.length).toBeGreaterThanOrEqual(2);
    expect(sent.every((m) => m.params.progressToken === "p")).toBe(true);
    const progress = sent.map((m) => m.params.progress);
    expect(progress).toEqual([...progress].sort((a, b) => a - b));
    expect(progress[0]).toBeLessThanOrEqual(300);
    const total = sent[0]?.params.total ?? 0;
    expect(total).toBeCloseTo(391.8, 0);
    expect(progress.at(-1)).toBeCloseTo(total, 0);
    // The words are right across the cut: 87 times "hello world".
    const hellos = text.toLowerCase().match(/hello,? world/g) ?? [];
    expect(hellos.length).toBeGreaterThanOrEqual(85);
  }, 300_000);
});
