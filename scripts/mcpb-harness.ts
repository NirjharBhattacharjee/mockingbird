// Stands in for Claude Desktop in the bundle's tests (docs/MCPB.md §7): packs
// the bundle, unpacks it and works out its command with the loader functions
// from @anthropic-ai/mcpb that its README says Claude for macOS and Windows
// use, then speaks MCP to that command.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { getMcpConfigForManifest, unpackExtension } from "@anthropic-ai/mcpb";
import { pack } from "./mcpb.ts";

const ROOT = join(import.meta.dir, "..");
export const WIN = process.platform === "win32";

export type Server = { command: string; args: string[] };
export type Env = Record<string, string | undefined>;

/**
 * Unpacks the bundle into a folder with a space in its name and returns its command.
 * It packs one in `tmp`, unless MOCKINGBIRD_MCPB names a file already made (release.yml's).
 */
export async function installBundle(tmp: string): Promise<Server> {
  const made = process.env.MOCKINGBIRD_MCPB;
  const bundle = made || join(tmp, "mockingbird.mcpb");
  if (!made) await pack("v1.2.3", bundle);
  // Desktop's extension folder has a space in it, which `cmd /c` has to survive.
  const dir = join(tmp, "with space");
  if (!(await unpackExtension({ mcpbPath: bundle, outputDir: dir, silent: true }))) {
    throw new Error("the bundle didn't unpack");
  }
  const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  if (!made && manifest.version !== "1.2.3")
    throw new Error(`manifest version ${manifest.version}`);
  const config = await getMcpConfigForManifest({
    manifest,
    extensionPath: dir,
    systemDirs: {},
    userConfig: {},
    pathSeparator: sep,
  });
  if (!config) throw new Error("no MCP config for this manifest");
  return { command: config.command, args: config.args ?? [] };
}

/** A home with nothing installed, and the env the server starts with: a short PATH unless `path` is given. */
export function home(temps: string[], path?: string): { dir: string; env: Env } {
  const dir = mkdtempSync(join(tmpdir(), "mb-mcpb-home-"));
  temps.push(dir);
  const env = WIN
    ? {
        ...process.env,
        USERPROFILE: dir,
        HOME: dir,
        PATH:
          path ??
          `${process.env.SystemRoot}\\System32;${process.env.SystemRoot}\\System32\\WindowsPowerShell\\v1.0`,
      }
    : { HOME: dir, PATH: path ?? "/usr/bin:/bin" };
  return { dir, env: { ...env, MOCKINGBIRD_HOME: join(dir, ".mockingbird") } };
}

/** Puts the installer's shim in `dir` (a home), pointing at this checkout's engine. */
export function shim(dir: string): void {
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
      { mode: 0o755 },
    );
  }
}

/** Sends `requests` to the server and returns its replies by id, then stops it. */
export async function talk(server: Server, env: Env, requests: object[]) {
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

export const hello = [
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

/** A `tools/call` request. */
export const call = (id: number, name: string, args: object = {}) => ({
  jsonrpc: "2.0",
  id,
  method: "tools/call",
  params: { name, arguments: args },
});
