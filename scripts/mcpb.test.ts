// The bundle packed, unpacked and started the way Claude Desktop does it
// (docs/MCPB.md §7). scripts/mcpb.integration.test.ts renders through it.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call, hello, home, installBundle, type Server, shim, talk, WIN } from "./mcpb-harness.ts";

let server: Server;
const temps: string[] = [];

afterAll(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

beforeAll(async () => {
  const tmp = mkdtempSync(join(tmpdir(), "mb-mcpb-test-"));
  temps.push(tmp);
  server = await installBundle(tmp);
});

// A mockingbird the launcher finds outside the PATH would answer instead.
const installedHere =
  !WIN && ["/opt/homebrew/bin/mockingbird", "/usr/local/bin/mockingbird"].some(existsSync);

// Its PowerShell start takes 4-6 s on a Windows runner, and has taken over 30 s (#653).
const COLD_POWERSHELL_MS = 90_000;

test.skipIf(installedHere)(
  "without mockingbird it offers only install_mockingbird",
  async () => {
    const replies = await talk(server, home(temps).env, hello);
    expect(replies.get(1).result.serverInfo.name).toBe("mockingbird");
    expect(replies.get(2).result.tools.map((t: { name: string }) => t.name)).toEqual([
      "install_mockingbird",
    ]);
  },
  COLD_POWERSHELL_MS,
);

test("with the installer's shim it starts this checkout's engine", async () => {
  const { dir, env } = home(temps);
  shim(dir);
  const replies = await talk(server, env, [...hello, call(3, "status")]);
  const tools = replies.get(2).result.tools.map((t: { name: string }) => t.name);
  expect(tools).toContain("render");
  expect(tools).not.toContain("install_mockingbird");
  expect(replies.get(3).result.isError).toBeFalsy();
  expect(replies.get(3).result.content[0].text).toContain("ffmpeg");
}, 60_000);
