import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initProject, newThread, removeThread, saveVersion, threads } from "../src/index.ts";
import { holders, removeDir } from "../src/remove.ts";

/** Deleting a thread while something still holds its folder (#700). */

const dirs: string[] = [];
const temp = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-remove-")));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

test("a thread a process is still working in is deleted once that process exits", async () => {
  const dir = join(temp(), "Trip");
  mkdirSync(dir);
  writeFileSync(join(dir, "project.json"), "{}");
  initProject(dir);
  saveVersion(dir);
  const idea = newThread(dir, "idea", join(temp(), "threads"));
  // On Windows a process's working folder can't be deleted while it runs.
  const child = Bun.spawn([process.execPath, "-e", "console.log('ready'); await Bun.sleep(2000)"], {
    cwd: idea,
    stdout: "pipe",
  });
  const reader = child.stdout.getReader();
  await reader.read();
  reader.releaseLock();

  await removeThread(dir, "idea");
  expect(existsSync(idea)).toBe(false);
  expect(threads(dir).map((t) => t.name)).toEqual(["main"]);
  await child.exited;
}, 20_000);

test("a folder still held after every try says so, and any other error isn't retried", async () => {
  let calls = 0;
  const busy = () => {
    calls++;
    throw Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" });
  };
  await expect(removeDir("C:/held", busy, 3)).rejects.toThrow(
    /Couldn't delete C:\/held: EBUSY.*\n.+/,
  );
  expect(calls).toBe(3);

  calls = 0;
  const missing = () => {
    calls++;
    throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
  };
  await expect(removeDir("C:/gone", missing)).rejects.toThrow("ENOENT");
  expect(calls).toBe(1);
});

test("looking up who holds a folder is given up when it hangs or fails (#1324)", () => {
  const run = (script: string) => [process.execPath, "-e", script];
  const started = performance.now();
  expect(holders("C:/held", run("await Bun.sleep(15_000)"), 300)).toBe(
    "Something still has it open.",
  );
  expect(performance.now() - started).toBeLessThan(5000);
  expect(holders("C:/held", run("process.exit(1)"))).toBe("Something still has it open.");
  expect(holders("C:/held", run("console.log('42', process.env.MB_DIR)"))).toBe(
    "Still running there: 42 C:/held",
  );
});
