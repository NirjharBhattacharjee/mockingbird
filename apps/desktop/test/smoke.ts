import { spawn } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { ENGINE_CLI } from "../src/root.ts";

// Starts the built app with --smoke against the stub engine, or against the real one with --real.
// --packaged starts the app `bun run dist` built instead of the development one.
// --app <path> starts that one instead: the app an installer put somewhere, or the AppImage. Its
// sandbox is always on.
// --lookup (with --packaged) leaves MOCKINGBIRD_ENGINE unset and gives the app a checkout whose engine
// is the stub, so the packed app's own search for the engine runs. --no-checkout gives it an empty
// one and expects its plain message and exit 1.
// Everything after those flags goes on to the app (for example --screenshot out.png).
const here = dirname(import.meta.dir);
const real = process.argv.includes("--real");
const packaged = process.argv.includes("--packaged");
const at = process.argv.indexOf("--app");
const installed = at > 0 ? process.argv[at + 1] : undefined;
if (at > 0 && !installed) throw new Error("--app needs the path of the app to start");
const lookup = process.argv.includes("--lookup");
const noCheckout = process.argv.includes("--no-checkout");
const own = ["--real", "--packaged", "--lookup", "--no-checkout"];
const rest = process.argv
  .filter((_, i) => i > 1 && (at < 0 || (i !== at && i !== at + 1)))
  .filter((a) => !own.includes(a));
const electron: string = createRequire(import.meta.url)("electron");
// Real, long path: the engine keeps a project's folder by it (macOS's /var is /private/var).
const home = realpathSync.native(mkdtempSync(join(tmpdir(), "mockingbird-smoke-")));

const env: Record<string, string | undefined> = { ...process.env, MOCKINGBIRD_HOME: home };
// An environment with this set would run Electron as plain Node, with no window.
delete env.ELECTRON_RUN_AS_NODE;
if (real) {
  env.MOCKINGBIRD_SCRIPTED = "1";
  env.MOCKINGBIRD_PROJECTS = join(home, "projects");
  delete env.MOCKINGBIRD_ENGINE;
  // What the file dialogs answer, and real files to drop on the page (#464). A tiny PNG header
  // is enough: a picture isn't read when it comes in.
  const folder = join(home, "picked");
  const files = join(home, "files");
  mkdirSync(folder);
  mkdirSync(files);
  const png = (name: string) => {
    const path = join(files, name);
    writeFileSync(path, Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10));
    return path;
  };
  env.MOCKINGBIRD_SMOKE_PICKS = JSON.stringify({
    folder,
    files: [png("added-1.png"), png("added-2.png")],
    drop: [png("dropped-1.png"), png("dropped-2.png")],
  });
} else if (lookup || noCheckout) {
  if (!packaged) throw new Error("--lookup and --no-checkout need --packaged");
  delete env.MOCKINGBIRD_ENGINE;
  const checkout = join(home, "checkout");
  mkdirSync(join(checkout, "apps", "daemon", "src"), { recursive: true });
  if (lookup) copyFileSync(resolve(here, "test", "stub-engine.ts"), join(checkout, ENGINE_CLI));
  env.MOCKINGBIRD_ROOT = checkout;
} else {
  env.MOCKINGBIRD_ENGINE = JSON.stringify([
    process.execPath,
    resolve(here, "test", "stub-engine.ts"),
  ]);
}

// ponytail: GitHub's Ubuntu runners block the unprivileged namespaces Chromium's sandbox needs, so
// CI on Linux turns the sandbox off for the packed folder and the development app only. The shipped
// app never does, and --app never does.
const flags = process.platform === "linux" && process.env.CI && !installed ? ["--no-sandbox"] : [];

// electron-builder leaves the packed app, before it makes an installer, in a folder named for the
// system (and for the Mac's chip).
const built = join(here, "out");
const packedApp = {
  darwin: join(
    built,
    process.arch === "arm64" ? "mac-arm64" : "mac",
    "mockingbird.app",
    "Contents",
    "MacOS",
    "mockingbird",
  ),
  win32: join(built, "win-unpacked", "mockingbird.exe"),
  linux: join(built, "linux-unpacked", "mockingbird"),
}[process.platform as string];
if (packaged && !packedApp) throw new Error(`no packaged app on ${process.platform}`);
const [exe, ...appArgs] = installed
  ? [resolve(installed)]
  : packaged
    ? [packedApp as string]
    : [electron, here];
const child = spawn(exe as string, [...flags, ...appArgs, "--smoke", ...rest], {
  env,
  stdio: ["ignore", "pipe", "pipe"],
});
let out = "";
let err = "";
child.stderr.on("data", (d: Buffer) => {
  err += d;
  process.stderr.write(d);
});
child.stdout.on("data", (d: Buffer) => {
  out += d;
  process.stdout.write(d);
});
const timer = setTimeout(() => child.kill("SIGKILL"), 120_000);
child.on("exit", (code) => {
  clearTimeout(timer);
  rmSync(home, { recursive: true, force: true });
  const ok = noCheckout
    ? code === 1 && err.includes("found none") && !err.includes("Module not found")
    : code === 0 &&
      out.includes("READY") &&
      out.includes("SHOW IN FOLDER REFUSED") &&
      out.includes("FULL SCREEN ALLOWED") &&
      out.includes("FRAME HAS NO BRIDGE") &&
      (!real || (out.includes("LIBRARY DROP") && out.includes("MESSAGE DROP"))) &&
      (!installed || out.includes("SANDBOX ON")) &&
      out.includes("PAGE CAME BACK") &&
      (process.platform !== "linux" || out.includes("CRASHED PAGE CAME BACK")) &&
      out.includes("ENGINE STARTED AGAIN") &&
      out.includes("ENGINE GONE");
  console.log(ok ? "smoke: pass" : `smoke: FAIL (exit code ${code})`);
  process.exit(ok ? 0 : 1);
});
