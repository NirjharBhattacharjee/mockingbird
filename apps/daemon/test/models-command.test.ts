import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saveSetting } from "../src/cli.ts";
import {
  listModels,
  modelsCommand,
  resolveModel,
  speechName,
} from "../src/install/models-command.ts";
import { DEFAULT_ASR_MODEL, savedModelFor } from "../src/runtime.ts";

const tempDir = () => mkdtempSync(join(tmpdir(), "mockingbird-pull-"));

describe("modelsCommand", () => {
  /** This platform's default: large-v3 on an Apple Silicon Mac, small elsewhere (#202). */
  const D = DEFAULT_ASR_MODEL;
  const esc = (s: string) => s.replaceAll(".", "\\.");
  /** A home with two Whisper files and the VAD model, which isn't one. */
  function fake(env: Record<string, string | undefined> = {}) {
    const lines: string[] = [];
    const home = tempDir();
    const modelsDir = join(home, "models");
    mkdirSync(modelsDir);
    writeFileSync(join(modelsDir, D), "x".repeat(30));
    writeFileSync(join(modelsDir, "ggml-base.en.bin"), "x".repeat(10));
    writeFileSync(join(modelsDir, "silero_vad.onnx"), "x");
    const deps = {
      home,
      modelsDir,
      out: (l: string) => lines.push(l),
      log: (l: string) => lines.push(l),
      env,
      saveSetting,
    };
    return { deps, lines };
  }

  test("lists the Whisper files, largest first, marking the one in use", () => {
    const f = fake();
    expect(modelsCommand([], f.deps)).toBe(0);
    const all = f.lines.join("\n");
    expect(all).toMatch(new RegExp(`${esc(D)}\\s+0\\.0 GB\\s+in use, default`));
    expect(all).toContain("ggml-base.en.bin");
    expect(all).not.toContain("silero_vad");
  });

  test("use saves the choice in data.db, --default clears it, and listModels follows", () => {
    const f = fake();
    expect(modelsCommand(["use", "ggml-base.en.bin"], f.deps)).toBe(0);
    expect(listModels(f.deps).find((m) => m.inUse)?.file).toBe("ggml-base.en.bin");
    expect(modelsCommand(["use", "--default"], f.deps)).toBe(0);
    expect(listModels(f.deps).find((m) => m.inUse)?.file).toBe(D);
  });

  test("refuses a file that isn't a Whisper model in models/", () => {
    const f = fake();
    expect(modelsCommand(["use", "ggml-tiny.bin"], f.deps)).toBe(1);
    expect(modelsCommand(["use", "../data.db"], f.deps)).toBe(1);
    expect(modelsCommand(["use", "silero_vad.onnx"], f.deps)).toBe(1);
    expect(modelsCommand(["use"], f.deps)).toBe(2);
  });

  test("a model for one language is used for it, and the rest keep the one for all", () => {
    const f = fake({ MOCKINGBIRD_LANGUAGE: "bn" });
    expect(modelsCommand(["use", "ggml-base.en.bin"], f.deps)).toBe(0);
    expect(modelsCommand(["use", D, "--language", "bn"], f.deps)).toBe(0);
    expect(savedModelFor("bn", f.deps.home)).toBe(D);
    expect(savedModelFor("de", f.deps.home)).toBe("ggml-base.en.bin");
    expect(listModels(f.deps).find((m) => m.inUse)?.file).toBe(D);
    f.lines.length = 0;
    modelsCommand([], f.deps);
    expect(f.lines.join("\n")).toMatch(new RegExp(`By language:\\n\\s+bn\\s+${esc(D)}`));
    // --default for bn goes back to the one for every language.
    expect(modelsCommand(["use", "--default", "--language", "bn"], f.deps)).toBe(0);
    expect(savedModelFor("bn", f.deps.home)).toBe("ggml-base.en.bin");
    expect(modelsCommand(["use", "ggml-base.en.bin", "--language", "xx"], f.deps)).toBe(2);
    expect(modelsCommand(["use", "ggml-base.en.bin", "--language"], f.deps)).toBe(2);
  });

  test("listModels checks a language's model in the models folder it was given (#225)", () => {
    const f = fake({ MOCKINGBIRD_LANGUAGE: "bn" });
    expect(modelsCommand(["use", "ggml-base.en.bin"], f.deps)).toBe(0);
    // The default model's file, which the fake folder has on every platform.
    expect(modelsCommand(["use", D, "--language", "bn"], f.deps)).toBe(0);
    const elsewhere = join(f.deps.home, "elsewhere");
    renameSync(f.deps.modelsDir, elsewhere);
    const deps = { ...f.deps, modelsDir: elsewhere };
    expect(listModels(deps).find((m) => m.inUse)?.file).toBe(D);
  });

  test("--language is read like MOCKINGBIRD_LANGUAGE, and a deleted one gives way", () => {
    const f = fake();
    expect(modelsCommand(["use", "ggml-base.en.bin", "--language", "DE-de"], f.deps)).toBe(0);
    expect(savedModelFor("de", f.deps.home)).toBe("ggml-base.en.bin");
    expect(modelsCommand(["use", D], f.deps)).toBe(0);
    rmSync(join(f.deps.modelsDir, "ggml-base.en.bin"));
    expect(savedModelFor("de", f.deps.home)).toBe(D);
  });

  test("says when MOCKINGBIRD_ASR_MODEL will win over the choice", () => {
    const f = fake({ MOCKINGBIRD_ASR_MODEL: D });
    modelsCommand(["use", "ggml-base.en.bin"], f.deps);
    expect(f.lines.join("\n")).toContain("wins over this choice");
  });

  test("in another language the .en models are left out, unless one is in use", () => {
    const f = fake({ MOCKINGBIRD_LANGUAGE: "de" });
    expect(listModels(f.deps).map((m) => m.file)).toEqual([D]);
    modelsCommand(["use", "ggml-base.en.bin"], f.deps);
    expect(listModels(f.deps).map((m) => m.file)).toEqual([D, "ggml-base.en.bin"]);
  });

  test("a Whisper entry that can't be read is left out, not the whole list", () => {
    const f = fake();
    symlinkSync(join(f.deps.modelsDir, "nowhere"), join(f.deps.modelsDir, "ggml-broken.bin"));
    expect(listModels(f.deps).map((m) => m.file)).toEqual([D, "ggml-base.en.bin"]);
  });

  test("names Whisper files the way a person would", () => {
    expect(speechName("ggml-large-v3-turbo-q8_0.bin")).toBe("large-v3-turbo Q8_0");
    expect(speechName("ggml-small.en-q5_1.bin")).toBe("small.en Q5_1");
    expect(speechName("ggml-large-v3.bin")).toBe("large-v3");
  });
});

describe("resolveModel", () => {
  const sha = "a".repeat(64);
  /** Hugging Face's reply to a HEAD: the file's sha256, size and commit in headers. */
  const hf = (headers: Record<string, string> = {}, status = 302) => {
    const seen: { url: string; method?: string; redirect?: string }[] = [];
    const get = (async (url: string, init?: RequestInit) => {
      seen.push({ url, method: init?.method, redirect: init?.redirect });
      return new Response(null, { status, headers });
    }) as unknown as typeof fetch;
    return { get, seen };
  };

  test("a name is whisper.cpp's file, pinned to the commit Hugging Face names", async () => {
    const { get, seen } = hf({
      "x-linked-etag": `"${sha}"`,
      "x-linked-size": "1624555275",
      "x-repo-commit": "5359861",
    });
    const model = await resolveModel("large-v3-turbo", { fetch: get });
    expect(seen[0]).toEqual({
      url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo.bin",
      method: "HEAD",
      redirect: "manual",
    });
    expect(model).toEqual({
      name: "large-v3-turbo",
      file: "ggml-large-v3-turbo.bin",
      url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861/ggml-large-v3-turbo.bin",
      sha256: sha,
      bytes: 1624555275,
    });
  });

  test("a URL without a sha256 in its headers needs --sha256, and a wrong one is refused", async () => {
    const plain = "https://example.com/models/ggml-bangla.bin";
    await expect(resolveModel(plain, { fetch: hf({}, 200).get })).rejects.toThrow(
      "give the one its publisher lists with --sha256",
    );
    expect((await resolveModel(plain, { sha256: sha, fetch: hf({}, 200).get })).sha256).toBe(sha);
    await expect(
      resolveModel("tiny", {
        sha256: "b".repeat(64),
        fetch: hf({ "x-linked-etag": `"${sha}"` }).get,
      }),
    ).rejects.toThrow(`not the ${"b".repeat(64)} given`);
  });

  test("only Hugging Face's reply is trusted for a checksum", async () => {
    const claims = hf({ "x-linked-etag": `"${sha}"`, "x-repo-commit": "abcdef1" }, 200).get;
    await expect(resolveModel("https://example.com/ggml-x.bin", { fetch: claims })).rejects.toThrow(
      "--sha256",
    );
  });

  test("a page link is the file, and any branch is pinned to the commit checked", async () => {
    const { get, seen } = hf({ "x-linked-etag": `"${sha}"`, "x-repo-commit": "abcdef1" });
    const model = await resolveModel("https://huggingface.co/someone/bangla/blob/dev/ggml-bn.bin", {
      fetch: get,
    });
    expect(seen[0]?.url).toBe("https://huggingface.co/someone/bangla/resolve/dev/ggml-bn.bin");
    expect(model.url).toBe("https://huggingface.co/someone/bangla/resolve/abcdef1/ggml-bn.bin");
  });

  test("refuses plain http, a file not named like a model, and a missing one", async () => {
    const ok = hf({ "x-linked-etag": `"${sha}"` }).get;
    await expect(resolveModel("http://example.com/ggml-x.bin", { fetch: ok })).rejects.toThrow(
      "only https",
    );
    await expect(resolveModel("https://example.com/model.bin", { fetch: ok })).rejects.toThrow(
      "--as ggml-<name>.bin",
    );
    const named = { as: "ggml-bn.bin", sha256: sha, fetch: ok };
    expect((await resolveModel("https://example.com/model.bin", named)).file).toBe("ggml-bn.bin");
    await expect(resolveModel("nope", { fetch: hf({}, 404).get })).rejects.toThrow("HTTP 404");
  });
});
