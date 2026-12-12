// The bundle packed, unpacked and started the way Claude Desktop does it,
// with the loader functions from @anthropic-ai/mcpb that its README says
// Claude for macOS and Windows use (docs/MCPB.md §7).
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { getMcpConfigForManifest, unpackExtension } from "@anthropic-ai/mcpb";
import { pack } from "./mcpb.ts";

const ROOT = join(import.meta.dir, "..");
const WIN = process.platform === "win32";
let server: { command: string; args: string[] };
const temps: string[] = [];

afterAll(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

beforeAll(async () => {
  const tmp = mkdtempSync(join(tmpdir(), "mb-mcpb-test-"));
  temps.push(tmp);
  const bundle = join(tmp, "mockingbird.mcpb");
  await pack("v1.2.3", bundle);
  // Desktop's extension folder has a space in it, which `cmd /c` has to survive.
  const dir = join(tmp, "with space");
  expect(await unpackExtension({ mcpbPath: bundle, outputDir: dir, silent: true })).toBe(true);
  const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  expect(manifest.version).toBe("1.2.3");
  const config = await getMcpConfigForManifest({
    manifest,
    extensionPath: dir,
    systemDirs: {},
    userConfig: {},
    pathSeparator: sep,
  });
  if (!config) throw new Error("no MCP config for this manifest");
  server = { command: config.command, args: config.args ?? [] };
});

/** A home with nothing installed, and the env the server starts with. */
function home(): { dir: string; env: Record<string, string | undefined> } {
  const dir = mkdtempSync(join(tmpdir(), "mb-mcpb-home-"));
  temps.push(dir);
  const env = WIN
    ? {
        ...process.env,
        USERPROFILE: dir,
        HOME: dir,
        PATH: `${process.env.SystemRoot}\\System32;${process.env.SystemRoot}\\System32\\WindowsPowerShell\\v1.0`,
      }
    : { HOME: dir, PATH: "/usr/bin:/bin" };
  return { dir, env: { ...env, MOCKINGBIRD_HOME: join(dir, ".mockingbird") } };
}

/** Sends `requests` to the server and returns its replies by id, then stops it. */
async function talk(env: Record<string, string | undefined>, requests: object[]) {
  const p = Bun.spawn([server.command, ...server.args], {
    env,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  p.stdin.write(`${requests.map((m) => JSON.stringify(m)).join("\n")}\n`);
  p.stdin.flush();
  const want = requests.filter((r) => "id" in r).length;
  // biome-ignore lint/suspicious/noExplicitAny: JSON-RPC replies
  const replies = new Map<unknown, any>();
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of p.stdout) {
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      try {
        const m = JSON.parse(line);
        if (m.id !== undefined) replies.set(m.id, m);
      } catch {}
    }
    if (replies.size === want) break;
  }
  p.stdin.end();
  p.kill();
  if (replies.size < want) {
    throw new Error(`the server exited ${await p.exited}: ${await new Response(p.stderr).text()}`);
  }
  return replies;
}

const hello = [
  {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "test", version: "0" },
    },
  },
  { jsonrpc: "2.0", method: "notifications/initialized" },
  { jsonrpc: "2.0", id: 2, method: "tools/list" },
];

// A mockingbird the launcher finds outside the PATH would answer instead.
const installedHere =
  !WIN && ["/opt/homebrew/bin/mockingbird", "/usr/local/bin/mockingbird"].some(existsSync);

test.skipIf(installedHere)(
  "without mockingbird it offers only install_mockingbird",
  async () => {
    const replies = await talk(home().env, hello);
    expect(replies.get(1).result.serverInfo.name).toBe("mockingbird");
    expect(replies.get(2).result.tools.map((t: { name: string }) => t.name)).toEqual([
      "install_mockingbird",
    ]);
  },
  30_000,
);

test("with the installer's shim it starts this checkout's engine", async () => {
  const { dir, env } = home();
  const engine = join(ROOT, "apps", "daemon", "src", "cli.ts");
  if (WIN) {
    const bin = join(dir, ".mockingbird", "bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(
      join(bin, "mockingbird.cmd"),
      `@echo off\r\n"${process.execPath}" "${engine}" %*\r\n`,
    );
  } else {
    const bin = join(dir, ".local", "bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(
      join(bin, "mockingbird"),
      `#!/bin/sh\nexec "${process.execPath}" "${engine}" "$@"\n`,
      {
        mode: 0o755,
      },
    );
  }
  const replies = await talk(env, [
    ...hello,
    { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "status", arguments: {} } },
  ]);
  const tools = replies.get(2).result.tools.map((t: { name: string }) => t.name);
  expect(tools).toContain("render");
  expect(tools).not.toContain("install_mockingbird");
  expect(replies.get(3).result.isError).toBeFalsy();
  expect(replies.get(3).result.content[0].text).toContain("ffmpeg");
}, 60_000);
