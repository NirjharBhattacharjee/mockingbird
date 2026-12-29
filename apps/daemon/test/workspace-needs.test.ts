import { afterEach, expect, spyOn, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { scripted } from "@mockingbird/agents";
import type { State } from "@mockingbird/wire";
import { type Running, type ServerOptions, startServer } from "../src/workspace/server.ts";
import { until } from "./workspace-setup.ts";

/** The server notices a git that's missing, too old or won't start, and says so (#1361). */

const PATH = process.env.PATH;
const git = Bun.which("git") ?? "";
const dirs: string[] = [];
const servers: Running[] = [];
const temp = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-needs-")));
  dirs.push(d);
  return d;
};
afterEach(async () => {
  for (const s of servers.splice(0)) await s.stop();
  process.env.PATH = PATH;
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

async function start(o: ServerOptions = {}) {
  const s = await startServer({ home: temp(), port: 0, agents: [scripted()], ...o });
  servers.push(s);
  const headers = { authorization: `Bearer ${s.token}`, "content-type": "application/json" };
  const at = `http://127.0.0.1:${s.port}/api`;
  const state = async () => (await (await fetch(`${at}/state`, { headers })).json()) as State;
  const post = async (path: string, body: unknown = {}) => {
    const r = await fetch(at + path, { method: "POST", headers, body: JSON.stringify(body) });
    return { status: r.status, error: ((await r.json()) as { error?: string }).error };
  };
  return { s, state, post };
}

// Made-up gits are shell scripts.
const unix = test.skipIf(process.platform === "win32");

test("with a git that works, nothing is needed", async () => {
  const { state } = await start();
  expect("needs" in (await state())).toBe(false);
});

unix(
  "one put on the PATH while the server runs is found with no restart",
  async () => {
    const bin = temp();
    process.env.PATH = bin;
    const { s, state, post } = await start();
    const needs = (await state()).needs;
    expect(needs?.said).toStartWith("Projects and versions need");
    // What needs git is refused in the same words; the list and the settings still answer.
    const refused = await post("/projects", { name: "Film" });
    expect(refused).toEqual({ status: 400, error: needs?.said });
    const told: State[] = [];
    const ws = new WebSocket(`ws://127.0.0.1:${s.port}/api/ws`, {
      headers: { authorization: `Bearer ${s.token}` },
    } as never);
    ws.onmessage = (m) => told.push(JSON.parse(String(m.data)).state);
    await until(async () => told.length === 1);
    expect(told[0]?.needs).toEqual(needs);
    symlinkSync(git, join(bin, "git"));
    const from = performance.now();
    await until(async () => told.length === 2, 10_000);
    expect(performance.now() - from).toBeLessThan(10_000);
    expect(told[1]).not.toHaveProperty("needs");
    ws.close();
    expect((await post("/projects", { name: "Film" })).status).toBe(200);
  },
  30_000,
);

unix(
  "a git that never answers holds no request while it's looked at",
  async () => {
    const bin = temp();
    const asked = join(temp(), "asked");
    writeFileSync(join(bin, "git"), `#!/bin/sh\necho x >> "${asked}"\nexec /bin/sleep 60\n`, {
      mode: 0o755,
    });
    process.env.PATH = [bin].join(delimiter);
    const sync = spyOn(Bun, "spawnSync");
    try {
      const { state, post } = await start(); // looks once, for the ten seconds it's given
      const looks = async () => (await Bun.file(asked).text()).trim().split("\n").length;
      expect(await looks()).toBe(1);
      await until(async () => (await looks()) === 2, 8000);
      for (let i = 0; i < 20; i++) {
        const from = performance.now();
        expect((await state()).needs?.reason).toBe("broken");
        expect(performance.now() - from).toBeLessThan(100);
      }
      const from = performance.now();
      expect((await post("/projects", { name: "Slow" })).error).toContain("won't start");
      expect(performance.now() - from).toBeLessThan(500);
      expect(sync).not.toHaveBeenCalled();
    } finally {
      sync.mockRestore();
    }
  },
  40_000,
);

// The tools are only ever a Mac's.
const mac = test.skipIf(process.platform !== "darwin");

mac("Apple's installer opens from the desktop app's own window, once in two minutes", async () => {
  process.env.PATH = temp();
  let opened = 0;
  let works = false;
  const openInstaller = async () => {
    opened++;
    return works;
  };
  const { state, post } = await start({ ownWindow: true, openInstaller });
  expect((await state()).needs).toMatchObject({
    reason: "tools",
    install: true,
    said: "Projects and versions need Apple's command line tools, which aren't on this Mac.",
  });
  expect((await post("/needs/install")).error).toContain("didn't open");
  works = true;
  expect((await post("/needs/install")).status).toBe(200);
  expect(await post("/needs/install")).toEqual({
    status: 409,
    error: "Apple's installer is already open on this Mac.",
  });
  expect(opened).toBe(2);
});

mac("a server whose link was printed in a terminal has no button, and opens nothing", async () => {
  process.env.PATH = temp();
  let opened = 0;
  const { state, post } = await start({ openInstaller: async () => ++opened > 0 });
  const needs = (await state()).needs;
  expect(needs).not.toHaveProperty("install");
  expect(needs?.said).toEndWith("Run `xcode-select --install` in Terminal there.");
  expect((await post("/needs/install")).status).toBe(403);
  expect(opened).toBe(0);
});

test("with git there, there's nothing to install", async () => {
  const { post } = await start({ ownWindow: true, openInstaller: async () => true });
  expect((await post("/needs/install")).status).toBe(409);
});
