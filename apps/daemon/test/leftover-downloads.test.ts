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

/** A fetch that serves "weights" or its end, saying its length or not, and counts its calls. */
function serving(length?: number, body = "weights") {
  const calls: string[] = [];
  const get = (async (url: string) => {
    calls.push(url);
    return new Response(body, {
      status: body === "weights" ? 200 : 206,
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
    await expect(pulled).rejects.toThrow("it needs 550 MB free");
  });

  test("the two numbers never read the same, and a small file needs little", async () => {
    const pulled = pullFile(model(), dir(), { fetch: serving(1e9).get, free: async () => 1.09e9 });
    await expect(pulled).rejects.toThrow("it needs 1.1 GB free, and there's 1.0 GB.");
    expect(await pullFile(model(), dir(), { fetch: serving(7).get, free: async () => 8 })).toBe(
      true,
    );
  });

  test("a partial needs room for the rest, or for less when it's started over", async () => {
    for (const [part, length, body, free] of [
      ["weig", 3, "hts", 4], // 206: three more bytes
      ["wrong", 7, "weights", 3], // 200: seven over the five that are there
    ] as const) {
      const at = dir();
      fs.writeFileSync(join(at, `model.bin.${model().sha256.slice(0, 12)}.part`), part);
      const { get } = serving(length, body);
      expect(await pullFile(model(), at, { fetch: get, free: async () => free })).toBe(true);
      expect(fs.readFileSync(join(at, "model.bin"), "utf8")).toBe("weights");
    }
  });

  test("a disk that won't say, or has enough, downloads as before", async () => {
    for (const free of [undefined, 1e12]) {
      const { get } = serving(7);
      expect(await pullFile(model(), dir(), { fetch: get, free: async () => free })).toBe(true);
    }
    // And the real one, which on a Mac is asked again when it says there's too little.
    expect(await pullFile(model(), dir(), { fetch: serving(7).get })).toBe(true);
    const huge = pullFile(model(), dir(), { fetch: serving(1e15).get });
    await expect(huge).rejects.toThrow("it needs 1000000.1 GB free, and there's ");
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

// The programs are stand-ins on the PATH a child starts with; Windows' unpacker is named by its path.
test.skipIf(process.platform === "win32")("a disk that fills while unpacking says so", () => {
  const at = dir();
  const stub = (name: string, said: string) =>
    fs.writeFileSync(join(at, name), `#!/bin/sh\necho "${said}" >&2; exit 1\n`, { mode: 0o755 });
  stub("unzip", "a.bin:  write error (disk full?).  Continue? (y/n/^C)");
  stub("tar", "a.bin: Write failed: No space left on device");
  const script = `
    const { unpack } = await import(${JSON.stringify(resolve(import.meta.dir, "../src/install/unpack.ts"))});
    for (const name of ["chrome.zip", "whisper.tar.gz"])
      try { unpack(name, "into"); } catch (error) { console.log(error.message); }
  `;
  const env = { ...process.env, PATH: `${at}:${process.env.PATH}` };
  const run = Bun.spawnSync([process.execPath, "-e", script], { cwd: at, env });
  expect(run.stdout.toString().trim().split("\n")).toEqual(
    ["chrome.zip", "whisper.tar.gz"].map(
      (name) => `The disk filled up while unpacking ${name}. Free some space, then run this again.`,
    ),
  );
});

/** An unpacked build, or one that hasn't got its program. */
function build(bin: string, name: string, program = "whisper-server") {
  mkdirSync(join(bin, name, "release"), { recursive: true });
  if (program) fs.writeFileSync(join(bin, name, "release", program), "");
}

test("older whisper.cpp builds go, but the one before and anything else stays", async () => {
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
    `whisper-cpp-b200-${system}.part`, // being unpacked
  ];
  for (const name of folders) build(bin, name);
  build(bin, `whisper-cpp-b400-${system}`, ""); // never whole, so not the one before
  build(bin, `whisper-cpp-b400-${system}.part`);
  const old = new Date(Date.now() - 3 * 86_400_000);
  for (const path of ["release/whisper-server", "release", ""]) {
    fs.utimesSync(join(bin, `whisper-cpp-b400-${system}.part`, path), old, old);
  }
  const theirs = dir();
  build(theirs, "theirs");
  symlinkSync(join(theirs, "theirs"), join(bin, `whisper-cpp-b350-${system}`), "junction");
  await clearOldBuilds(bin, system);
  const left = readdirSync(bin).filter((n) => n !== `whisper-cpp-b350-${system}`);
  expect(left.sort()).toEqual(folders.slice(2).sort());
  expect(readdirSync(join(theirs, "theirs", "release"))).toEqual(["whisper-server"]);
});

test("the build MOCKINGBIRD_WHISPER_SERVER names stays, however it's named", async () => {
  const bin = dir();
  const names = ["whisper-cpp-b100-linux-x64", "whisper-cpp-b200-linux-x64"];
  for (const name of names) build(bin, name);
  const other = join(dir(), "home");
  symlinkSync(bin, other, "junction");
  const was = process.env.MOCKINGBIRD_WHISPER_SERVER;
  process.env.MOCKINGBIRD_WHISPER_SERVER = join(
    ...[other, names[0] as string, "release", "whisper-server"],
  );
  try {
    await clearOldBuilds(bin, "linux-x64");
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
    const there = () => require("node:fs").existsSync(${JSON.stringify(stale)});
    console.log(status, there());
    for (const until = Date.now() + 15_000; there() && Date.now() < until; ) await Bun.sleep(20);
    await stop();
  `;
  const run = Bun.spawnSync([process.execPath, "-e", script], {
    env: { ...process.env, TMPDIR: temp, TEMP: temp, TMP: temp },
  });
  expect(run.stdout.toString().trim()).toBe("200 true"); // it answers, and nothing's gone yet
  expect(existsSync(stale)).toBe(false);
}, 30_000);
