import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

// Starts the built app with --smoke against the stub engine, or against the real one with --real.
// --packaged starts the app `bun run dist` built instead of the development one.
// Everything after those flags goes on to the app (for example --screenshot out.png).
const here = dirname(import.meta.dir);
const real = process.argv.includes("--real");
const packaged = process.argv.includes("--packaged");
const rest = process.argv.slice(2).filter((a) => a !== "--real" && a !== "--packaged");
const electron: string = createRequire(import.meta.url)("electron");
const home = mkdtempSync(join(tmpdir(), "mockingbird-smoke-"));

const env: Record<string, string | undefined> = { ...process.env, MOCKINGBIRD_HOME: home };
// An environment with this set would run Electron as plain Node, with no window.
delete env.ELECTRON_RUN_AS_NODE;
if (real) {
  env.MOCKINGBIRD_SCRIPTED = "1";
  delete env.MOCKINGBIRD_ENGINE;
} else {
  env.MOCKINGBIRD_ENGINE = JSON.stringify([
    process.execPath,
    resolve(here, "test", "stub-engine.ts"),
  ]);
}

// ponytail: GitHub's Ubuntu runners block the unprivileged namespaces Chromium's sandbox needs, so
// CI on Linux turns the sandbox off for this test only. The shipped app never does.
const flags = process.platform === "linux" && process.env.CI ? ["--no-sandbox"] : [];

// electron-builder names the folder mac-arm64 on Apple Silicon and plain mac on Intel.
const app = join(here, "out", process.arch === "arm64" ? "mac-arm64" : "mac");
const [exe, ...appArgs] = packaged
  ? [join(app, "mockingbird.app", "Contents", "MacOS", "mockingbird")]
  : [electron, here];
const child = spawn(exe as string, [...flags, ...appArgs, "--smoke", ...rest], {
  env,
  stdio: ["ignore", "pipe", "inherit"],
});
let out = "";
child.stdout.on("data", (d: Buffer) => {
  out += d;
  process.stdout.write(d);
});
const timer = setTimeout(() => child.kill("SIGKILL"), 120_000);
child.on("exit", (code) => {
  clearTimeout(timer);
  rmSync(home, { recursive: true, force: true });
  const ok =
    code === 0 &&
    out.includes("READY") &&
    out.includes("SHOW IN FOLDER REFUSED") &&
    out.includes("ENGINE GONE");
  console.log(ok ? "smoke: pass" : `smoke: FAIL (exit code ${code})`);
  process.exit(ok ? 0 : 1);
});
