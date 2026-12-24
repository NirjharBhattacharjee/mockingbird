import { expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { addToolDirs, findBun } from "../src/engine.ts";
import { ENGINE_CLI } from "../src/root.ts";

const temp = () => mkdtempSync(join(tmpdir(), "mb-engine-"));
const exe = process.platform === "win32" ? "bun.exe" : "bun";
/** A folder under `root` holding a file named as Bun. */
const fake = (root: string, ...dir: string[]) => {
  mkdirSync(join(root, ...dir), { recursive: true });
  writeFileSync(join(root, ...dir, exe), "");
  return join(root, ...dir);
};

test("the user's own PATH entries stay first, and a custom MOCKINGBIRD_HOME is used", () => {
  const user = temp();
  const home = temp();
  const bun = fake(home, "bin", "bun-1.4.2");
  const own = [join(user, "mine"), join(user, "also")];
  const env: NodeJS.ProcessEnv = { PATH: own.join(delimiter), MOCKINGBIRD_HOME: home };
  addToolDirs(env, user, "darwin");
  const dirs = (env.PATH as string).split(delimiter);
  expect(dirs.slice(0, 2)).toEqual(own);
  expect(dirs.slice(2)).toEqual([
    join(user, ".bun", "bin"),
    join(user, ".local", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    bun,
  ]);
  const once = env.PATH;
  addToolDirs(env, user, "darwin");
  expect(env.PATH).toBe(once);
});

test("Windows gets no Unix folders", () => {
  const user = temp();
  const env: NodeJS.ProcessEnv = { PATH: "" };
  addToolDirs(env, user, "win32");
  expect((env.PATH as string).split(delimiter)).toEqual([
    join(user, ".bun", "bin"),
    join(user, ".local", "bin"),
  ]);
});

test("a Bun that's too old or doesn't run isn't picked over a good one", () => {
  const home = temp();
  const bin = (name: string) => fake(home, "bin", name);
  const dirs = [bin("bun-1.3.9"), bin("bun-broken"), bin("bun-1.4.2"), bin("bun-1.10.0")];
  const versionOf = (bun: string) => {
    if (bun.includes("broken")) throw new Error("no");
    return `${/bun-([\d.]+)/.exec(bun)?.[1]}\n`;
  };
  expect(findBun(dirs.join(delimiter), versionOf)).toBe(join(dirs[2] as string, exe));
  expect(() => findBun(dirs[0], versionOf)).toThrow("is older");
  expect(() => findBun(temp(), versionOf)).toThrow("isn't installed");

  const slow = () => {
    throw Object.assign(new Error("spawn ETIMEDOUT"), { code: "ETIMEDOUT" });
  };
  expect(() => findBun(dirs[2], slow)).toThrow("took too long");

  // Newest first, and by number: 1.10 is after 1.4.
  const env: NodeJS.ProcessEnv = { MOCKINGBIRD_HOME: home };
  addToolDirs(env, temp());
  expect(findBun(env.PATH, versionOf)).toBe(join(dirs[3] as string, exe));
});

test("with the short PATH of an app opened from the Finder, the engine starts on the installer's Bun", async () => {
  const user = temp();
  const bunDir = join(user, ".mockingbird", "bin", "bun-1.4.2");
  mkdirSync(bunDir, { recursive: true });
  if (process.platform === "win32") copyFileSync(process.execPath, join(bunDir, exe));
  else symlinkSync(process.execPath, join(bunDir, exe));
  // An engine that only says what it was started with.
  const repo = temp();
  mkdirSync(join(repo, "apps", "daemon", "src"), { recursive: true });
  writeFileSync(
    join(repo, ENGINE_CLI),
    `console.log(JSON.stringify({ url: "http://127.0.0.1:1/?path=" + encodeURIComponent(process.env.PATH ?? "") }));
for await (const _ of process.stdin);`,
  );
  // Its own process, so its home folder is the test's and not this computer's.
  const engine = join(import.meta.dir, "..", "src", "engine.ts");
  const run = `const { startEngine } = await import(${JSON.stringify(engine)});
const started = await startEngine(${JSON.stringify(repo)});
console.log(started.url);
await started.stop();`;
  const env: Record<string, string | undefined> = { ...process.env, HOME: user, USERPROFILE: user };
  delete env.MOCKINGBIRD_HOME;
  delete env.MOCKINGBIRD_ENGINE;
  // Windows calls it Path.
  for (const key of Object.keys(env)) if (key.toUpperCase() === "PATH") delete env[key];
  env.PATH = process.platform === "win32" ? "C:\\Windows\\System32" : "/usr/bin:/bin";
  const child = Bun.spawn([process.execPath, "-e", run], { env, stdout: "pipe", stderr: "pipe" });
  const [out, err] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  expect(err).toBe("");
  const dirs = new URL(out.trim()).searchParams.get("path")?.split(delimiter);
  expect(dirs?.includes("/opt/homebrew/bin")).toBe(process.platform !== "win32");
  expect(dirs).toContain(bunDir);
}, 20_000);
