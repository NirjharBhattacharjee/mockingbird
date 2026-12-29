import { describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type ModelFile, pullFile, pullFiles } from "../src/install/download.ts";
import { clearOldBuilds, WHISPER_BUILD } from "../src/install/whisper.ts";

/** A download says there's no room, and old builds go after an update (#1359). */

const dir = () => mkdtempSync(join(tmpdir(), "mb-downloads-"));
const model = (bytes?: number): ModelFile => ({
  name: "Model",
  file: "model.bin",
  url: "https://example.invalid/model.bin",
  sha256: new Bun.CryptoHasher("sha256").update("weights").digest("hex"),
  ...(bytes && { bytes }),
});

/** A fetch that serves "weights", saying its length or not, and counts its calls. */
function serving(length?: number) {
  const calls: string[] = [];
  const get = (async (url: string) => {
    calls.push(url);
    return new Response("weights", {
      headers: length === undefined ? {} : { "content-length": String(length) },
    });
  }) as unknown as typeof fetch;
  return { get, calls };
}

describe("room on the disk", () => {
  test("too little is said before anything is written, with both numbers", async () => {
    const at = dir();
    const { get, calls } = serving(1_100_000_000);
    const pulled = pullFiles([model()], at, { fetch: get, free: async () => 3e8, log: () => {} });
    await expect(pulled).rejects.toThrow(
      "There isn't room on the disk for model.bin: it needs 1.2 GB free, and there's 300 MB. Free some space, then run this again.",
    );
    expect(calls.length).toBe(1); // trying again wouldn't make room
    expect(readdirSync(at)).toEqual([]);
  });

  test("the pinned size is used when the server gives no length", async () => {
    const { get } = serving();
    const pulled = pullFile(model(5e8), dir(), { fetch: get, free: async () => 1e8 });
    await expect(pulled).rejects.toThrow("it needs 600 MB free");
  });

  test("a disk that won't say, or has enough, downloads as before", async () => {
    for (const free of [undefined, 1e12]) {
      const { get } = serving(7);
      expect(await pullFile(model(), dir(), { fetch: get, free: async () => free })).toBe(true);
    }
    // And the real one.
    expect(await pullFile(model(), dir(), { fetch: serving(7).get })).toBe(true);
  });

  test("a disk that fills part way says so, once, and keeps what arrived", async () => {
    const write = spyOn(fs, "writeFileSync").mockImplementation(() => {
      throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" });
    });
    const at = dir();
    const { get, calls } = serving(7);
    try {
      await expect(pullFile(model(), at, { fetch: get, wait: async () => {} })).rejects.toThrow(
        "The disk filled up while downloading model.bin. Free some space, then run this again.",
      );
    } finally {
      write.mockRestore();
    }
    expect(calls.length).toBe(1);
    expect(readdirSync(at)).toEqual([`model.bin.${model().sha256.slice(0, 12)}.part`]);
  });
});

test("older whisper.cpp builds go, but the one before and anything else stays", () => {
  const bin = dir();
  const system = "linux-x64";
  const now = Number(WHISPER_BUILD.slice(1));
  const folders = [
    `whisper-cpp-b100-${system}`,
    `whisper-cpp-b200-${system}`,
    `whisper-cpp-b300-${system}`, // the one before: a mockingbird still running has it
    `whisper-cpp-${WHISPER_BUILD}-${system}`,
    `whisper-cpp-b${now + 1}-${system}`,
    "whisper-cpp-b100-linux-arm64", // another computer's, in a shared home
    "whisper-cpp-mine",
  ];
  for (const name of folders) mkdirSync(join(bin, name));
  const theirs = dir();
  if (process.platform !== "win32") symlinkSync(theirs, join(bin, `whisper-cpp-b50-${system}`));
  clearOldBuilds(bin, system);
  const left = readdirSync(bin).filter((n) => n !== `whisper-cpp-b50-${system}`);
  expect(left.sort()).toEqual(folders.slice(2).sort());
  expect(existsSync(resolve(theirs))).toBe(true);
});

test("the build MOCKINGBIRD_WHISPER_SERVER names stays", () => {
  const bin = dir();
  const names = ["whisper-cpp-b100-linux-x64", "whisper-cpp-b200-linux-x64"];
  for (const name of names) mkdirSync(join(bin, name));
  const was = process.env.MOCKINGBIRD_WHISPER_SERVER;
  process.env.MOCKINGBIRD_WHISPER_SERVER = join(bin, names[0] as string, "whisper-server");
  try {
    clearOldBuilds(bin, "linux-x64");
  } finally {
    if (was === undefined) delete process.env.MOCKINGBIRD_WHISPER_SERVER;
    else process.env.MOCKINGBIRD_WHISPER_SERVER = was;
  }
  expect(readdirSync(bin).sort()).toEqual(names);
});

test("the workspace server's start clears the temp folder, after it's answering, with no project yet", () => {
  const temp = dir();
  const stale = join(temp, "mockingbird-render-Abc123");
  mkdirSync(stale);
  const old = new Date(Date.now() - 3 * 86_400_000);
  fs.utimesSync(stale, old, old);
  const server = resolve(import.meta.dir, "../src/workspace/server.ts");
  const options = { home: join(temp, "home"), page: temp, agents: [] };
  const script = `
    const { startServer } = await import(${JSON.stringify(server)});
    const { url, token, stop } = await startServer(${JSON.stringify(options)});
    const headers = { authorization: "Bearer " + token };
    const { status } = await fetch(new URL("/api/state", url), { headers });
    console.log(status, require("node:fs").existsSync(${JSON.stringify(stale)}));
    await Bun.sleep(3000);
    await stop();
  `;
  const run = Bun.spawnSync([process.execPath, "-e", script], {
    env: { ...process.env, TMPDIR: temp, TEMP: temp, TMP: temp },
  });
  expect(run.stdout.toString().trim()).toBe("200 true"); // it answers, and nothing's gone yet
  expect(existsSync(stale)).toBe(false);
});
