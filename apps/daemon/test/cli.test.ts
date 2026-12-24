import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { engineStatus, main } from "../src/cli.ts";
import { FONT_FILES } from "../src/install/fonts.ts";
import { wontStart } from "../src/install/whisper.ts";

/** Runs the router with stdout captured, so help text doesn't pollute the run. */
async function run(argv: string[]): Promise<{ code: number; out: string }> {
  const original = console.log;
  let out = "";
  console.log = (...args: unknown[]) => {
    out += `${args.join(" ")}\n`;
  };
  try {
    return { code: await main(argv), out };
  } finally {
    console.log = original;
  }
}

describe("mockingbird", () => {
  test("lists its commands with no arguments, and no dictation ones", async () => {
    const { code, out } = await run([]);
    expect(code).toBe(0);
    for (const command of ["transcribe", "dictionary", "models pull", "status", "mcp"]) {
      expect(out).toContain(command);
    }
    for (const gone of ["start", "listen", "calibrate", "Fn"]) expect(out).not.toContain(gone);
  });

  test("--help and help both work", async () => {
    expect((await run(["--help"])).out).toContain("Usage: mockingbird");
    expect((await run(["help"])).out).toContain("Usage: mockingbird");
  });

  test("rejects an unknown command by name, dictation's too", async () => {
    await expect(run(["bogus"])).rejects.toThrow('unknown command "bogus"');
    await expect(run(["start"])).rejects.toThrow('unknown command "start"');
  });

  test("does not treat the subcommand name as one of its arguments", async () => {
    // `transcribe` reaching its own parser as a positional would be an error.
    const { code, out } = await run(["transcribe", "--help"]);
    expect(code).toBe(0);
    expect(out).toContain("Usage: mockingbird transcribe");
  });

  test("models rejects what it doesn't know", async () => {
    expect(await main(["models", "list"])).toBe(2);
    expect(await main(["models", "use"])).toBe(2);
  });
});

test("a whisper-server that ignores SIGTERM is killed at the deadline", async () => {
  if (process.platform === "win32") return;
  const dir = mkdtempSync(join(tmpdir(), "mb-hang-"));
  const script = join(dir, "whisper-server");
  writeFileSync(script, "#!/bin/sh\ntrap '' TERM\nsleep 30\n", { mode: 0o755 });
  const started = performance.now();
  expect(await wontStart(script, 300)).toContain("no answer");
  expect(performance.now() - started).toBeLessThan(3000);
});

test("engineStatus says what's installed", async () => {
  const home = mkdtempSync(join(tmpdir(), "mb-status-"));
  expect(await engineStatus(home, () => null, { CLAUDE_CONFIG_DIR: home })).toEqual({
    transcriptionModel: null,
    transcriptionModelError: expect.stringContaining("mockingbird models pull"),
    vadModel: false,
    ffmpeg: false,
    ffmpegMissing: [],
    ffmpegTooOld: null,
    whisperServer: false,
    whisperServerError: null,
    whisperServerPending: null,
    chrome: false,
    chromeMissing: ["Chrome", ...new Set(FONT_FILES.map((f) => f.name))],
    dictionaryWords: 0,
    oldPlugin: null,
  });
  // Chrome alone isn't enough: a render needs every pinned font (#276).
  const chrome = { MOCKINGBIRD_CHROME: process.execPath };
  expect((await engineStatus(home, () => null, chrome)).chrome).toBe(false);
  // It names what's missing, not just false (#361).
  expect((await engineStatus(home, () => null, chrome)).chromeMissing).toEqual([
    ...new Set(FONT_FILES.map((f) => f.name)),
  ]);
  mkdirSync(join(home, "fonts"));
  for (const f of FONT_FILES) writeFileSync(join(home, "fonts", f.file), "");
  expect((await engineStatus(home, () => null, chrome)).chrome).toBe(true);
  expect((await engineStatus(home, () => null, { MOCKINGBIRD_CHROME: "/no/chrome" })).chrome).toBe(
    false,
  );
  mkdirSync(join(home, "models"));
  writeFileSync(join(home, "models", "ggml-base.en.bin"), "");
  writeFileSync(join(home, "models", "silero_vad.onnx"), "");
  expect(
    await engineStatus(
      home,
      (n) => `/usr/bin/${n}`,
      {},
      () => ["libx264"],
      async () => undefined,
    ),
  ).toMatchObject({
    transcriptionModel: "ggml-base.en.bin",
    vadModel: true,
    ffmpeg: true,
    ffmpegMissing: ["libx264"],
    whisperServer: true,
  });
  // One that's there but can't load (a build for a newer glibc) says why (#223).
  expect(
    await engineStatus(
      home,
      (n) => `/usr/bin/${n}`,
      {},
      () => [],
      async () => "GLIBC_2.38 not found",
    ),
  ).toMatchObject({ whisperServer: false, whisperServerError: "GLIBC_2.38 not found" });
  expect(await wontStart(process.execPath)).toBeUndefined();
  expect(await wontStart("/no/whisper-server")).toBeString();
  // A model named by path, outside models/, is the one in use (#223).
  const elsewhere = join(home, "ggml-small.bin");
  writeFileSync(elsewhere, "");
  expect(
    (await engineStatus(home, () => null, { MOCKINGBIRD_ASR_MODEL: elsewhere })).transcriptionModel,
  ).toBe(elsewhere);
  // One named that isn't there says which file, so the fix is the setting, not a pull (#361).
  expect(
    await engineStatus(home, () => null, { MOCKINGBIRD_ASR_MODEL: "/no/ggml-x.bin" }),
  ).toMatchObject({
    transcriptionModel: null,
    transcriptionModelError: expect.stringContaining(
      "/no/ggml-x.bin\nMOCKINGBIRD_ASR_MODEL names it",
    ),
  });
  // One that's there but can't run says why, not "missing".
  const noExec = join(home, "whisper-server");
  writeFileSync(noExec, "");
  const cant = await engineStatus(
    home,
    () => null,
    { MOCKINGBIRD_WHISPER_SERVER: noExec },
    () => [],
  );
  expect(cant.whisperServer).toBe(false);
  expect(cant.whisperServerError).toBeString();
  // An override that names nothing isn't a whisper-server.
  expect(
    (
      await engineStatus(
        home,
        () => null,
        { MOCKINGBIRD_WHISPER_SERVER: "/no/whisper-server" },
        () => [],
      )
    ).whisperServer,
  ).toBe(false);
});
