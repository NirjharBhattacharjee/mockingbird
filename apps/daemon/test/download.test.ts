import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  MODEL_FILES,
  type ModelFile,
  progressLine,
  pullFile,
  pullModels,
  sha256Of,
} from "../src/install/download.ts";

/** Where pullFile keeps an unfinished download of `model`: named for its checksum. */
const partOf = (model: ModelFile) => `model.bin.${model.sha256.slice(0, 12)}.part`;

const tempDir = () => mkdtempSync(join(tmpdir(), "mockingbird-pull-"));

const sha256 = (text: string) => new Bun.CryptoHasher("sha256").update(text).digest("hex");

const modelOf = (content: string): ModelFile => ({
  name: "Model",
  file: "model.bin",
  url: "https://example.invalid/model.bin",
  sha256: sha256(content),
});

/** A fetch that serves `body` and counts its calls. */
function serving(body: string, status = 200) {
  const calls: string[] = [];
  const get = (async (url: string) => {
    calls.push(url);
    return new Response(status === 200 ? body : null, { status });
  }) as unknown as typeof fetch;
  return { get, calls };
}

describe("pullFile", () => {
  test("removes partials an older pull left for another version, and keeps others' (#225)", async () => {
    const dir = tempDir();
    writeFileSync(join(dir, "model.bin.part"), "old");
    writeFileSync(join(dir, partOf(modelOf("older weights"))), "old");
    writeFileSync(join(dir, "other.bin.part"), "someone else's");
    const { get } = serving("weights");
    expect(await pullFile(modelOf("weights"), dir, { fetch: get })).toBe(true);
    expect(readdirSync(dir).sort()).toEqual(["model.bin", "other.bin.part"]);
    // Already downloaded: an old partial still goes.
    writeFileSync(join(dir, "model.bin.part"), "old");
    expect(await pullFile(modelOf("weights"), dir, { fetch: get })).toBe(false);
    expect(readdirSync(dir).sort()).toEqual(["model.bin", "other.bin.part"]);
  });

  test("downloads a missing model and checks it", async () => {
    const dir = tempDir();
    const { get, calls } = serving("weights");
    expect(await pullFile(modelOf("weights"), dir, { fetch: get })).toBe(true);
    expect(readFileSync(join(dir, "model.bin"), "utf8")).toBe("weights");
    expect(calls).toEqual(["https://example.invalid/model.bin"]);
  });

  test("leaves a model with the right checksum alone", async () => {
    const dir = tempDir();
    writeFileSync(join(dir, "model.bin"), "weights");
    const { get, calls } = serving("weights");
    expect(await pullFile(modelOf("weights"), dir, { fetch: get })).toBe(false);
    expect(calls).toEqual([]);
  });

  test("replaces a corrupt model", async () => {
    const dir = tempDir();
    writeFileSync(join(dir, "model.bin"), "truncated");
    const { get } = serving("weights");
    expect(await pullFile(modelOf("weights"), dir, { fetch: get })).toBe(true);
    expect(readFileSync(join(dir, "model.bin"), "utf8")).toBe("weights");
  });

  test("a download that doesn't match is thrown away, not kept", async () => {
    const dir = tempDir();
    const { get } = serving("something else");
    await expect(pullFile(modelOf("weights"), dir, { fetch: get })).rejects.toThrow(
      "expected checksum",
    );
    expect(existsSync(join(dir, "model.bin"))).toBe(false);
    expect(existsSync(join(dir, partOf(modelOf("weights"))))).toBe(false);
  });

  test("reports the bytes as they arrive, against the size the server gave", async () => {
    const seen: [number, number][] = [];
    const get = (async () =>
      new Response("weights", { headers: { "content-length": "7" } })) as unknown as typeof fetch;
    await pullFile(modelOf("weights"), tempDir(), {
      fetch: get,
      onProgress: (d, t) => seen.push([d, t]),
    });
    expect(seen.at(-1)).toEqual([7, 7]);
  });

  test("continues an interrupted download instead of starting over", async () => {
    const dir = tempDir();
    writeFileSync(join(dir, partOf(modelOf("weights"))), "wei");
    const asked: (string | null)[] = [];
    const seen: [number, number][] = [];
    const get = (async (_url: string, init?: RequestInit) => {
      const range = new Headers(init?.headers).get("range");
      asked.push(range);
      return new Response("ghts", { status: 206, headers: { "content-length": "4" } });
    }) as unknown as typeof fetch;
    expect(
      await pullFile(modelOf("weights"), dir, {
        fetch: get,
        onProgress: (d, t) => seen.push([d, t]),
      }),
    ).toBe(true);
    expect(asked).toEqual(["bytes=3-"]);
    expect(readFileSync(join(dir, "model.bin"), "utf8")).toBe("weights");
    expect(seen.at(-1)).toEqual([7, 7]);
  });

  test("starts over when the server sends the whole file instead of the rest", async () => {
    const dir = tempDir();
    writeFileSync(join(dir, partOf(modelOf("weights"))), "wei");
    const { get } = serving("weights");
    expect(await pullFile(modelOf("weights"), dir, { fetch: get })).toBe(true);
    expect(readFileSync(join(dir, "model.bin"), "utf8")).toBe("weights");
  });

  test("a part too long to continue is thrown away and the file fetched again", async () => {
    const dir = tempDir();
    writeFileSync(join(dir, partOf(modelOf("weights"))), "garbage, longer than the model");
    const asked: (string | null)[] = [];
    const get = (async (_url: string, init?: RequestInit) => {
      const range = new Headers(init?.headers).get("range");
      asked.push(range);
      return range ? new Response(null, { status: 416 }) : new Response("weights");
    }) as unknown as typeof fetch;
    expect(await pullFile(modelOf("weights"), dir, { fetch: get })).toBe(true);
    expect(asked).toEqual(["bytes=30-", null]);
    expect(readFileSync(join(dir, "model.bin"), "utf8")).toBe("weights");
  });

  test("a finished download that was never renamed is kept, not fetched again", async () => {
    const dir = tempDir();
    writeFileSync(join(dir, partOf(modelOf("weights"))), "weights");
    const { get, calls } = serving("weights");
    expect(await pullFile(modelOf("weights"), dir, { fetch: get })).toBe(true);
    expect(calls).toEqual([]);
    expect(readFileSync(join(dir, "model.bin"), "utf8")).toBe("weights");
  });

  test("an HTTP error says so, and a 404 isn't tried again", async () => {
    const { get, calls } = serving("", 404);
    await expect(pullFile(modelOf("weights"), tempDir(), { fetch: get })).rejects.toThrow(
      "HTTP 404",
    );
    expect(calls).toHaveLength(1);
  });

  test("a checksum mismatch isn't tried again", async () => {
    const { get, calls } = serving("something else");
    await expect(pullFile(modelOf("weights"), tempDir(), { fetch: get })).rejects.toThrow(
      "expected checksum",
    );
    expect(calls).toHaveLength(1);
  });

  test("a 429 is tried again, like a 5xx", async () => {
    let n = 0;
    const get = (async () =>
      ++n === 1
        ? new Response(null, { status: 429 })
        : new Response("weights")) as unknown as typeof fetch;
    expect(
      await pullFile(modelOf("weights"), tempDir(), { fetch: get, wait: async () => {} }),
    ).toBe(true);
    expect(n).toBe(2);
  });

  test("a 5xx is tried again after a wait (#214)", async () => {
    const dir = tempDir();
    const waits: number[] = [];
    let n = 0;
    const get = (async () =>
      ++n === 1
        ? new Response(null, { status: 504 })
        : new Response("weights")) as unknown as typeof fetch;
    expect(
      await pullFile(modelOf("weights"), dir, {
        fetch: get,
        wait: async (ms) => void waits.push(ms),
      }),
    ).toBe(true);
    expect(readFileSync(join(dir, "model.bin"), "utf8")).toBe("weights");
    expect(waits).toEqual([2000]);
  });

  test("gives up after three tries", async () => {
    const waits: number[] = [];
    const { get, calls } = serving("", 503);
    await expect(
      pullFile(modelOf("weights"), tempDir(), {
        fetch: get,
        wait: async (ms) => void waits.push(ms),
      }),
    ).rejects.toThrow("HTTP 503");
    expect(calls).toHaveLength(3);
    expect(waits).toEqual([2000, 4000]);
  });

  test("a dropped connection is continued from where it stopped", async () => {
    const dir = tempDir();
    const asked: (string | null)[] = [];
    const get = (async (_url: string, init?: RequestInit) => {
      const range = new Headers(init?.headers).get("range");
      asked.push(range);
      if (range) return new Response("ghts", { status: 206 });
      // Sends "wei", then the connection drops.
      const body = (async function* () {
        yield new TextEncoder().encode("wei");
        throw new Error("socket closed");
      })();
      return { ok: true, status: 200, headers: new Headers(), body };
    }) as unknown as typeof fetch;
    const wait = async () => {};
    expect(await pullFile(modelOf("weights"), dir, { fetch: get, wait })).toBe(true);
    expect(asked).toEqual([null, "bytes=3-"]);
    expect(readFileSync(join(dir, "model.bin"), "utf8")).toBe("weights");
  });

  test("a fetch that throws (a timeout, no network) is tried again", async () => {
    const dir = tempDir();
    let n = 0;
    const get = (async () => {
      if (++n === 1) throw new Error("The operation timed out.");
      return new Response("weights");
    }) as unknown as typeof fetch;
    expect(await pullFile(modelOf("weights"), dir, { fetch: get, wait: async () => {} })).toBe(
      true,
    );
    expect(n).toBe(2);
  });
});

describe("pullModels", () => {
  test("downloads every model file, and leaves the ones already there", async () => {
    const home = tempDir();
    const files = [modelOf("weights"), { ...modelOf("vad"), name: "VAD", file: "vad.onnx" }];
    writeFileSync(join(home, "vad.onnx"), "vad");
    const server = serving("weights");
    expect(
      await pullModels({ home, files, modelsDir: home, fetch: server.get, log: () => {} }),
    ).toBe(0);
    expect(server.calls).toHaveLength(1);
    expect(readFileSync(join(home, "model.bin"), "utf8")).toBe("weights");
  });

  test("a download of unknown size still leaves the line when it finishes", async () => {
    const lines: string[] = [];
    await pullModels({
      home: tempDir(),
      files: [modelOf("weights")],
      fetch: serving("weights").get,
      log: () => {},
      progress: (line) => lines.push(line),
    });
    expect(lines.at(-1)).toBe("");
  });

  test("pins every model it downloads", () => {
    for (const m of MODEL_FILES) expect(m.sha256).toMatch(/^[0-9a-f]{64}$/);
  });
});

// A real server and the real fetch, so the header arrives as it would (#1111).
describe("after a 429", () => {
  /** The waits and the log of a pull whose every try is refused with `retryAfter`. */
  async function refused(retryAfter?: string) {
    let calls = 0;
    const server = Bun.serve({
      port: 0,
      fetch: () => {
        calls++;
        const headers: Record<string, string> = retryAfter ? { "retry-after": retryAfter } : {};
        return new Response(null, { status: 429, headers });
      },
    });
    const waits: number[] = [];
    const logged: string[] = [];
    try {
      const error = await pullFile({ ...modelOf("weights"), url: server.url.href }, tempDir(), {
        wait: async (ms) => void waits.push(ms / 1000),
        log: (line) => logged.push(line),
      }).catch((e: Error) => e.message);
      return { calls, waits, error, log: logged.join("\n") };
    } finally {
      server.stop(true);
    }
  }

  test("with no Retry-After, waits 20 then 40 s and says so", async () => {
    const { calls, waits, log } = await refused();
    expect([calls, waits]).toEqual([3, [20, 40]]);
    expect(log).toContain("HTTP 429; trying again in 20 s");
  });

  test("waits the seconds Retry-After gives", async () => {
    expect((await refused("50")).waits).toEqual([50, 50]);
  });

  test("waits until the date Retry-After gives", async () => {
    const { waits } = await refused(new Date(Date.now() + 50_000).toUTCString());
    expect(waits).toHaveLength(2);
    for (const s of waits) expect(s).toBeWithin(45, 51);
  });

  test("an absurd Retry-After ends the pull at once, naming the limit", async () => {
    const { calls, waits, error } = await refused("999999999");
    expect([calls, waits]).toEqual([1, []]);
    expect(error).toContain("waits 120 s at most");
    const endless = (await refused("9".repeat(400))).error;
    expect(endless).toContain("waits 120 s at most");
    expect(endless).not.toContain("Infinity");
  });

  test("an unreadable or past Retry-After counts as none", async () => {
    expect((await refused("soon")).waits).toEqual([20, 40]);
    expect((await refused("Thu, 01 Jan 1970 00:00:00 GMT")).waits).toEqual([20, 40]);
  });
});

describe("progressLine", () => {
  test("shows each running download with a bar, and drops finished ones", () => {
    expect(
      progressLine([
        { name: "Whisper", done: 540e6, total: 1081e6 },
        { name: "VAD", done: 2e6, total: 2e6 },
        { name: "Other", done: 0.3e9, total: 2.5e9 },
      ]),
    ).toBe("Whisper ████░░░░ 0.5/1.1 GB   Other █░░░░░░░ 0.3/2.5 GB");
  });

  test("small files in MB, an unknown size as bytes so far", () => {
    expect(progressLine([{ name: "VAD", done: 1e6, total: 2e6 }])).toBe("VAD ████░░░░ 1/2 MB");
    expect(progressLine([{ name: "Whisper", done: 30e6, total: 0 }])).toBe("Whisper 30 MB");
  });

  test("empty once everything has finished", () => {
    expect(progressLine([{ name: "VAD", done: 2e6, total: 2e6 }])).toBe("");
  });
});

test("sha256Of matches a known digest", async () => {
  const path = join(tempDir(), "abc");
  writeFileSync(path, "abc");
  expect(await sha256Of(path)).toBe(
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  );
});
