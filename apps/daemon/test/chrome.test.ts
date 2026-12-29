import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CHROME_VERSION, findChrome, pinnedChrome, pullChrome } from "../src/install/chrome.ts";

const tempDir = () => mkdtempSync(join(tmpdir(), "mockingbird-pull-"));

/** A fetch that serves `body` and counts its calls. */
function serving(body: string, status = 200) {
  const calls: string[] = [];
  const get = (async (url: string) => {
    calls.push(url);
    return new Response(status === 200 ? body : null, { status });
  }) as unknown as typeof fetch;
  return { get, calls };
}

describe("Chrome", () => {
  test("is pinned per OS in ~/.mockingbird/bin, and not for Linux on Arm", () => {
    const pin = pinnedChrome("/home", "darwin-arm64");
    // join, so the expected path has the separators of the OS running the test.
    expect(pin?.program).toBe(
      join(
        "/home",
        "bin",
        `chrome-headless-shell-${CHROME_VERSION}`,
        "chrome-headless-shell-mac-arm64",
        "chrome-headless-shell",
      ),
    );
    expect(pin?.zip.url).toContain(`/${CHROME_VERSION}/mac-arm64/`);
    expect(pin?.zip.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(pinnedChrome("/home", "darwin-x64")?.zip.sha256).not.toBe(pin?.zip.sha256);
    expect(pinnedChrome("/home", "linux-x64")?.zip.url).toEndWith(
      "/linux64/chrome-headless-shell-linux64.zip",
    );
    expect(pinnedChrome("/home", "win32-x64")?.program).toEndWith("chrome-headless-shell.exe");
    expect(pinnedChrome("/home", "linux-arm64")).toBeUndefined();
  });

  test("MOCKINGBIRD_CHROME wins; the pinned one counts once it's there", () => {
    const home = tempDir();
    // A program that runs, standing in for Chrome; a path that isn't one doesn't count.
    expect(findChrome({ MOCKINGBIRD_CHROME: process.execPath }, home)).toBe(process.execPath);
    expect(findChrome({ MOCKINGBIRD_CHROME: "/no/chrome" }, home)).toBeUndefined();
    expect(findChrome({ MOCKINGBIRD_CHROME: home }, home)).toBeUndefined();
    expect(findChrome({}, home)).toBeUndefined();
    const program = pinnedChrome(home)?.program;
    if (!program) return; // a platform with no pin yet
    mkdirSync(join(program, ".."), { recursive: true });
    writeFileSync(program, "");
    expect(findChrome({}, home)).toBe(program);
  });

  test("pull downloads nothing when it's there, and clears out other versions", async () => {
    const home = tempDir();
    const pin = pinnedChrome(home);
    if (!pin) return;
    mkdirSync(join(pin.program, ".."), { recursive: true });
    writeFileSync(pin.program, "");
    const old = join(home, "bin", "chrome-headless-shell-1.0.0.0");
    mkdirSync(old);
    const half = `${old}.zip.0123456789ab.part`; // a download that was stopped (#1359)
    writeFileSync(half, "");
    const { get, calls } = serving("");
    expect(await pullChrome({ home, fetch: get, log: () => {}, fonts: [] })).toBe(0);
    expect(calls).toEqual([]);
    expect([old, half].filter(existsSync)).toEqual([]);
    expect(existsSync(pin.program)).toBe(true);
  });

  test("a licence that won't download is said, and the pull still succeeds (#276)", async () => {
    const home = tempDir();
    const pin = pinnedChrome(home);
    if (!pin) return;
    mkdirSync(join(pin.program, ".."), { recursive: true });
    writeFileSync(pin.program, "");
    const said: string[] = [];
    const get = (async () => new Response("gone", { status: 404 })) as unknown as typeof fetch;
    const licence = {
      name: "x licence",
      file: "x.txt",
      url: "https://example.invalid/x",
      sha256: "0".repeat(64),
    };
    expect(
      await pullChrome({
        home,
        fetch: get,
        log: (m) => said.push(m),
        fonts: [],
        licences: [licence],
      }),
    ).toBe(0);
    expect(said.join("\n")).toContain("licences didn't download");
  });

  test("one pull at a time; a lock left by a pull that died is taken over", async () => {
    const home = tempDir();
    const pin = pinnedChrome(home);
    if (!pin) return;
    mkdirSync(join(pin.program, ".."), { recursive: true });
    writeFileSync(pin.program, "");
    const lock = join(home, "bin", ".chrome-pull.lock");
    const said: string[] = [];
    const { get, calls } = serving("");
    writeFileSync(lock, String(process.pid));
    expect(await pullChrome({ home, fetch: get, log: (m) => said.push(m), fonts: [] })).toBe(1);
    expect(said.join("\n")).toContain(`pid ${process.pid}`);
    expect(existsSync(lock)).toBe(true);

    const gone = Bun.spawnSync(["true"]).pid; // exited, so not running
    writeFileSync(lock, String(gone));
    expect(await pullChrome({ home, fetch: get, log: () => {}, fonts: [] })).toBe(0);
    expect(existsSync(lock)).toBe(false);
    expect(calls).toEqual([]);
  });
});
