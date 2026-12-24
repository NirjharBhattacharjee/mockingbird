import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { mcpTools } from "../src/mcp/tools.ts";
import { withStore } from "../src/transcript/dictionary.ts";

/** Phrases from the dictionary, heard by real Whisper (#885). */
const KEYS = ["MOCKINGBIRD_HOME", "MOCKINGBIRD_ASR_MODEL", "MOCKINGBIRD_LANGUAGE"] as const;

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("heard words (integration)", () => {
  const dir = mkdtempSync(join(tmpdir(), "mb-heard-"));
  const saved = KEYS.map((k) => process.env[k]);
  const hello = join(import.meta.dir, "../../../bench/fixtures/hello.wav");
  const tools = mcpTools(
    async () => ({}),
    () => {},
  );
  const call = (name: string, args: Record<string, unknown>) =>
    (tools.find((t) => t.name === name) as (typeof tools)[number]).run(args);

  beforeAll(() => {
    // The real models in a home of its own, so the user's data.db and cache are never touched.
    const home = join(dir, "home");
    mkdirSync(home);
    const real = process.env.MOCKINGBIRD_HOME ?? join(homedir(), ".mockingbird");
    for (const d of ["models", "bin"]) symlinkSync(join(real, d), join(home, d));
    process.env.MOCKINGBIRD_HOME = home;
    process.env.MOCKINGBIRD_ASR_MODEL = "ggml-base.en.bin";
    process.env.MOCKINGBIRD_LANGUAGE = "en";
    withStore((s) => s.addTerms([{ term: "HelloWorld", heard: "hello world" }]), home);
  });
  afterAll(() => {
    KEYS.forEach((k, i) => {
      if (saved[i] === undefined) delete process.env[k];
      else process.env[k] = saved[i];
    });
    rmSync(dir, { recursive: true, force: true });
  });

  test("a phrase is fixed in the transcript, its words and captions alike (#885)", async () => {
    const lines = await call("transcribe", { path: hello });
    const words = await call("transcribe", { path: hello, words: true });
    const srt = await call("captions", { path: hello, clips: [{ from: 0, to: 5 }], lit: false });
    for (const said of [lines, words, srt]) {
      expect(said).toContain("HelloWorld");
      expect(said).not.toMatch(/hello world|only knows English/i);
    }
    // One word, from where "hello" starts to where "world" ends.
    const [, from, to] = /\[00:([\d.]+)-00:([\d.]+)\] HelloWorld/.exec(words) ?? [];
    expect(Number(to) - Number(from)).toBeGreaterThan(0.4);
  }, 180_000);
});
