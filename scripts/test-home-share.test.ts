// #844: an integration run's throwaway home links the real models, Chrome and
// fonts, and removing it must never reach them. Everything here runs against a
// fake home of dummy files in a temp folder, on macOS, Linux and Windows (CI
// runs `bun test` on all three), junctions included.
import { afterEach, expect, test } from "bun:test";
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { removeHome, shareInto } from "./test-home-share.ts";

const made: string[] = [];
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), "mb-share-test-"));
  made.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A fake real home: shared folders, and the data that must never be shared. */
function fakeReal() {
  const real = temp();
  const put = (path: string, text: string) => {
    mkdirSync(join(real, path, ".."), { recursive: true });
    writeFileSync(join(real, path), text);
  };
  put("models/m.bin", "model");
  put("bin/chrome/x", "chrome");
  put("bin/chrome/lib/y", "lib");
  put("fonts/f.ttf", "font");
  put("models/m.bin.0123456789ab.part", "half");
  put("models/x.tmp", "tmp");
  put("bin/chrome.part/z", "unpacking");
  put("data.db", "database");
  put("workspace.db", "workspace");
  put("cache/segments/s.mp4", "segment");
  put("logs/l.log", "log");
  put("recordings/r.wav", "recording");
  return real;
}

/** Every file under a folder with its size, mtime and content: what "unchanged" means. */
function snapshot(dir: string, base = dir): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return [`${relative(base, path)}/`, ...snapshot(path, base)];
    const { size, mtimeMs } = statSync(path);
    return [`${relative(base, path)} ${size} ${mtimeMs} ${readFileSync(path, "utf8")}`];
  });
}

test("the shared files read through, and nothing else is there", () => {
  const real = fakeReal();
  const home = temp();
  shareInto(real, home);
  expect(readFileSync(join(home, "models", "m.bin"), "utf8")).toBe("model");
  expect(readFileSync(join(home, "bin", "chrome", "lib", "y"), "utf8")).toBe("lib");
  expect(readFileSync(join(home, "fonts", "f.ttf"), "utf8")).toBe("font");
  expect(readdirSync(home).sort()).toEqual(["bin", "fonts", "models"]);
});

test("fonts are copies, since a page may not read a link out of the home (#1038)", () => {
  const real = fakeReal();
  const before = snapshot(real);
  const home = temp();
  shareInto(real, home);
  const font = join(home, "fonts", "f.ttf");
  expect(realpathSync(font)).toBe(join(realpathSync(home), "fonts", "f.ttf"));
  writeFileSync(font, "scribbled");
  expect(snapshot(real)).toEqual(before);
});

test("a font's copy is as new as the run, so macOS's nightly clean-up leaves it (#1157)", () => {
  const real = fakeReal();
  const font = join(real, "fonts", "f.ttf");
  // Bun clones a file only over 128 KB, and a clone is what keeps the old dates.
  writeFileSync(font, Buffer.alloc(200_000));
  const old = new Date("2026-01-01T00:00:00Z");
  utimesSync(font, old, old);
  const before = Date.now() - 5000;
  const home = temp();
  shareInto(real, home);
  const { atimeMs, mtimeMs } = statSync(join(home, "fonts", "f.ttf"));
  expect(Math.min(atimeMs, mtimeMs)).toBeGreaterThan(before);
  expect(statSync(font).mtimeMs).toBe(old.getTime());
});

test("a download still on its way in isn't shared, so resuming it can't append to the real one", () => {
  const real = fakeReal();
  const before = snapshot(real);
  const home = temp();
  shareInto(real, home);
  expect(readdirSync(join(home, "models")).sort()).toEqual(["m.bin"]);
  expect(readdirSync(join(home, "bin"))).toEqual(["chrome"]);
  // What pullOnce does to resume: open the .part and append.
  appendFileSync(join(home, "models", "m.bin.0123456789ab.part"), "more");
  expect(snapshot(real)).toEqual(before);
});

test("a link inside the real home is followed to its file or folder", () => {
  const real = fakeReal();
  const elsewhere = temp();
  writeFileSync(join(elsewhere, "far.bin"), "far");
  mkdirSync(join(elsewhere, "dir"));
  writeFileSync(join(elsewhere, "dir", "g.ttf"), "g");
  symlinkSync(join(elsewhere, "far.bin"), join(real, "models", "far.bin"));
  symlinkSync(join(elsewhere, "dir"), join(real, "fonts", "dir"), "junction");
  symlinkSync(join(real, "models"), join(real, "models", "loop"), "junction");
  symlinkSync(join(real, "models", "gone"), join(real, "models", "dangling"));
  const home = temp();
  shareInto(real, home);
  expect(readFileSync(join(home, "models", "far.bin"), "utf8")).toBe("far");
  expect(readFileSync(join(home, "fonts", "dir", "g.ttf"), "utf8")).toBe("g");
  expect(existsSync(join(home, "models", "dangling"))).toBe(false);
  removeHome(home);
  expect(readFileSync(join(elsewhere, "far.bin"), "utf8")).toBe("far");
  expect(readFileSync(join(elsewhere, "dir", "g.ttf"), "utf8")).toBe("g");
});

test("a test that leaves a read-only folder behind doesn't fail the removal", () => {
  const home = temp();
  mkdirSync(join(home, "locked", "inner"), { recursive: true });
  writeFileSync(join(home, "locked", "inner", "f"), "x");
  chmodSync(join(home, "locked", "inner"), 0o500);
  chmodSync(join(home, "locked"), 0o000);
  removeHome(home);
  expect(existsSync(home)).toBe(false);
});

test("a file a run adds, or renames over a shared one, stays in the throwaway", () => {
  const real = fakeReal();
  const before = snapshot(real);
  const home = temp();
  shareInto(real, home);
  writeFileSync(join(home, "models", "pulled.bin"), "downloaded");
  writeFileSync(join(home, "models", "m.tmp"), "replacement");
  renameSync(join(home, "models", "m.tmp"), join(home, "models", "m.bin"));
  expect(readFileSync(join(home, "models", "m.bin"), "utf8")).toBe("replacement");
  expect(snapshot(real)).toEqual(before);
});

test("removing the home leaves the real one as it was", () => {
  const real = fakeReal();
  const before = snapshot(real);
  const home = temp();
  shareInto(real, home);
  removeHome(home);
  expect(existsSync(home)).toBe(false);
  expect(snapshot(real)).toEqual(before);
});

// A test may link a whole folder, as some web tests do; on Windows a junction.
test("removing the home doesn't follow a folder link or junction into the real home", () => {
  const real = fakeReal();
  const before = snapshot(real);
  const home = temp();
  shareInto(real, home);
  symlinkSync(join(real, "models"), join(home, "linked-models"), "junction");
  symlinkSync(real, join(home, "linked-all"), "junction");
  expect(readFileSync(join(home, "linked-models", "m.bin"), "utf8")).toBe("model");
  removeHome(home);
  expect(existsSync(home)).toBe(false);
  expect(snapshot(real)).toEqual(before);
});

test("an integration run's home shares the models, and is gone after", () => {
  const fake = temp();
  const real = join(fake, ".mockingbird");
  const models = join(real, "models");
  mkdirSync(join(real, "bin", "chrome"), { recursive: true });
  mkdirSync(models);
  writeFileSync(join(models, "m.bin"), "model");
  writeFileSync(join(real, "bin", "chrome", "x"), "chrome");
  writeFileSync(join(real, "data.db"), "database");
  const before = snapshot(real);
  const { MOCKINGBIRD_HOME: _h, ...env } = process.env;
  const run = Bun.spawnSync(
    [process.execPath, "test", join(import.meta.dir, "test-home-share.probe.ts")],
    {
      cwd: join(import.meta.dir, ".."),
      env: { ...env, MOCKINGBIRD_INTEGRATION: "1", HOME: fake, USERPROFILE: fake },
    },
  );
  const out = run.stderr.toString();
  expect(out).toContain("1 pass");
  expect(run.exitCode).toBe(0);
  const home = /HOME=(.*)/.exec(out)?.[1] as string;
  expect(out).toContain("LISTING=bin,models");
  expect(existsSync(home)).toBe(false);
  expect(snapshot(real)).toEqual(before);
});

test("a caller's own MOCKINGBIRD_HOME wins in an integration run", () => {
  const fake = temp();
  const own = temp();
  const run = Bun.spawnSync(
    [process.execPath, "test", join(import.meta.dir, "test-home-share.probe.ts")],
    {
      cwd: join(import.meta.dir, ".."),
      env: {
        ...process.env,
        MOCKINGBIRD_INTEGRATION: "1",
        MOCKINGBIRD_HOME: own,
        HOME: fake,
        USERPROFILE: fake,
      },
    },
  );
  // The probe fails its first check there: the home isn't a throwaway of ours.
  expect(run.stderr.toString()).toContain("mb-test-home-");
  expect(run.exitCode).not.toBe(0);
  expect(readdirSync(own)).toEqual([]);
});
