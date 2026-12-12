import { expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PLUGIN } from "../src/guide.ts";

// plugin/launch is sh-only; Windows runs launch.cmd and launch.ps1 (#202).
const sh = process.platform === "win32" ? test.skip : test;

const SHORT_PATH = "/usr/bin:/bin";

function stub(dir: string, name: string, body: string) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, name);
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
}

function launch(home: string, stdin = "") {
  const r = Bun.spawnSync(["sh", join(PLUGIN, "launch")], {
    stdin: Buffer.from(stdin),
    env: { HOME: home, PATH: SHORT_PATH },
  });
  return r.stdout.toString().trim();
}

sh("the launcher adds the installers' folders after a bare PATH (#522)", () => {
  const home = mkdtempSync(join(tmpdir(), "mb-launch-"));
  // Only in ~/.local/bin, never on the bare PATH, so it runs only if that folder is added.
  stub(join(home, ".local", "bin"), "mockingbird", 'echo "$PATH"');
  const path = launch(home);
  expect(path).toBe(`${SHORT_PATH}:${home}/.local/bin:/opt/homebrew/bin:/usr/local/bin`);
});

sh("the launcher keeps the user's own mockingbird ahead of the added folders (#522)", () => {
  const home = mkdtempSync(join(tmpdir(), "mb-launch-"));
  const mine = join(home, "mine");
  stub(join(home, ".local", "bin"), "mockingbird", "echo installer");
  stub(mine, "mockingbird", "echo mine");
  const r = Bun.spawnSync(["sh", join(PLUGIN, "launch")], {
    env: { HOME: home, PATH: `${mine}:${SHORT_PATH}` },
  });
  expect(r.stdout.toString().trim()).toBe("mine");
});

sh("the not-installed text gives the install.sh line, not brew (#522)", () => {
  const home = mkdtempSync(join(tmpdir(), "mb-launch-"));
  const request = {
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: "install_mockingbird" },
  };
  const reply = JSON.parse(launch(home, `${JSON.stringify(request)}\n`));
  const text: string = reply.result.content[0].text;
  expect(text).toContain("releases/latest/download/install.sh | bash");
  expect(text).not.toContain("brew install");
});
