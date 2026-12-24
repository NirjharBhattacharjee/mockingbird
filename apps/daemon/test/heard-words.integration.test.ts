import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { parseSrt } from "@mockingbird/captions";
import { mcpTools } from "../src/mcp/tools.ts";
import { withStore } from "../src/transcript/dictionary.ts";

/** Phrases from the dictionary (#885) and an English-only model on Hindi (#884), heard by real Whisper. */
const KEYS = ["MOCKINGBIRD_HOME", "MOCKINGBIRD_ASR_MODEL", "MOCKINGBIRD_LANGUAGE"] as const;
const LEKHA =
  process.platform === "darwin" &&
  Bun.spawnSync(["say", "-v", "?"]).stdout.toString().includes("Lekha");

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

  test.skipIf(!LEKHA)(
    "Hindi heard by an English-only model comes with a caution, once (#884)",
    async () => {
      const path = join(dir, "hindi.wav");
      const text = "नमस्ते दोस्तों, आज हम वीडियो एडिटिंग सीखेंगे। यह बहुत आसान है।";
      const out = ["-o", path, "--data-format=LEI16@16000"];
      expect(Bun.spawnSync(["say", "-v", "Lekha", ...out, text]).exitCode).toBe(0);
      const clips = [{ from: 0, to: 6 }];
      const srt = await call("captions", { path, clips, language: "hi" });
      expect(srt).toStartWith("Caution: ggml-base.en.bin only knows English");
      expect(
        parseSrt(srt)
          .map((c) => c.text)
          .join(),
      ).not.toContain("knows");
      expect(await call("transcribe", { path, language: "hi" })).not.toContain("Caution");
      const auto = await call("transcribe", { path, language: "auto" });
      expect(auto).toStartWith("Note: ggml-base.en.bin only knows English and can't tell");
      // It no longer claims to have heard English.
      expect(auto).toContain(", auto with ggml-base.en.bin");
    },
    180_000,
  );
});
