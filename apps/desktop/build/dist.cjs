// Runs electron-builder for `bun run dist`, whatever the shell: nothing is signed or published.
// A certificate or identity in the caller's environment must not sign a build, so those variables
// are removed (setting one inline in package.json would not work in Windows' cmd).
const { spawnSync } = require("node:child_process");

const env = { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: "false" };
for (const name of [
  "CSC_LINK",
  "CSC_KEY_PASSWORD",
  "CSC_NAME",
  "WIN_CSC_LINK",
  "WIN_CSC_KEY_PASSWORD",
]) {
  delete env[name];
}
// Run by node, not by the bun that runs this script: under bun, the AppImage tool's download log
// ended up in the JSON electron-builder reads back, and the Linux build failed. No shell, so no
// .cmd shim on Windows.
// `bun run` puts its own `node` first on the PATH, so ask what this one is.
const probe = spawnSync("node", ["-p", "process.versions.bun"], { encoding: "utf8" });
if (probe.error || probe.status !== 0 || probe.stdout.trim() !== "undefined") {
  console.error(
    "`bun run dist` needs Node.js (any current version) on the PATH, and `node` here is " +
      (probe.error ? `missing (${probe.error.message})` : "Bun posing as it") +
      ". Install Node from https://nodejs.org and try again.",
  );
  process.exit(1);
}
const cli = require.resolve("electron-builder/cli.js");
const r = spawnSync("node", [cli, "--publish", "never", ...process.argv.slice(2)], {
  env,
  stdio: "inherit",
});
if (r.error) {
  console.error(`electron-builder didn't run: ${r.error.message}`);
  process.exit(1);
}
process.exit(r.status ?? 1);
