import { afterEach, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { edit } from "@mockingbird/timeline";
import { git } from "../src/git.ts";
import { linked } from "../src/holds.ts";
import {
  goBack,
  initProject,
  keep,
  newThread,
  saveNow,
  saveVersion,
  unsaved,
  versions,
} from "../src/index.ts";

/**
 * A linked folder leads out of the project: nothing in it is versioned, written or deleted
 * (#865). Here it's a junction on Windows and a symlink elsewhere.
 */

setDefaultTimeout(20_000);

const dirs: string[] = [];
const temp = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-linked-")));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const write = (dir: string, name: string, text: string) => {
  mkdirSync(dirname(join(dir, name)), { recursive: true });
  writeFileSync(join(dir, name), text);
};
const change = (dir: string, said: string, video = "Film") => {
  const file = join(dir, "videos", video, "project.json");
  mkdirSync(dirname(file), { recursive: true });
  edit(file, [{ op: "add", type: "text", text: said, from: 0, to: 1 }]);
};
const held = (dir: string) =>
  git(dir, ["ls-tree", "-r", "-z", "--name-only", "HEAD"]).out.split("\0").filter(Boolean).sort();
/** Every file under `dir` and what it holds. */
const all = (dir: string) =>
  Object.fromEntries(
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => [e.name, readFileSync(join(e.parentPath, e.name), "utf8")]),
  );

function project() {
  const dir = join(temp(), "Shots");
  change(dir, "start");
  initProject(dir);
  saveVersion(dir);
  return { dir, home: join(temp(), "threads") };
}

/** Moves the folder `name` out of `dir` and leaves a link to it. Returns where it went. */
function moveOut(dir: string, name: string) {
  const away = join(temp(), "away");
  renameSync(join(dir, name), away);
  symlinkSync(away, join(dir, name), "junction");
  return away;
}

test("which linked folder a file is reached through", () => {
  const top = temp();
  const away = temp();
  write(away, "deep/page.html", "x");
  write(top, "videos/Film/project.json", "{}");
  symlinkSync(away, join(top, "videos", "Away"), "junction");
  const over = linked(top);
  expect(over("videos/Away/deep/page.html")).toBe("videos/Away");
  expect(over("videos/Away/gone.json")).toBe("videos/Away");
  expect(over("videos/Away/")).toBe("videos/Away"); // as git lists a repository in there
  for (const n of [
    "videos/Film/project.json",
    "videos/Film/",
    "videos/Away",
    "page.html",
    "no/x",
  ]) {
    expect(over(n)).toBeUndefined();
  }
});

test("a git that walks into a linked folder, as on Windows, is kept from saving what's there", () => {
  const { dir } = project();
  const away = temp();
  write(away, "project.json", "{}");
  symlinkSync(away, join(dir, "videos", "Away"), "junction");
  change(dir, "more");
  const { spawnSync } = Bun;
  const at = "videos/Away/project.json";
  const spy = spyOn(Bun, "spawnSync").mockImplementation(((cmd: string[], o: object) => {
    const r = spawnSync(cmd, o);
    const says = cmd.includes("status");
    if (cmd.includes("add") && cmd.includes("-A")) {
      const id = spawnSync(["git", "-C", dir, "hash-object", "-w", join(away, "project.json")]);
      const entry = `100644,${id.stdout.toString().trim()},${at}`;
      const index = ["update-index", "--add", "--cacheinfo", entry];
      expect(spawnSync(["git", "-C", dir, ...index]).exitCode).toBe(0);
    }
    if ((!cmd.includes("-o") && !says) || r.stdout.includes("Away")) return r;
    const more = Buffer.from(`${says ? "?? " : ""}${at}\0`);
    return { ...r, exitCode: r.exitCode, stdout: Buffer.concat([r.stdout, more]) };
  }) as never);
  try {
    expect(saveNow(dir)).toBe('Text "more" added at 0:00.0');
    expect(unsaved(dir)).toBe(false);
  } finally {
    spy.mockRestore();
  }
  expect(held(dir)).toEqual(["videos/Film/project.json"]);
  expect(unsaved(dir)).toBe(false);
});

test("a video whose folder became a link leaves the versions, and going back to it changes nothing", () => {
  const { dir } = project();
  change(dir, "clip", "Trip");
  write(dir, "videos/Trip/planet.cpp", "v1");
  saveVersion(dir);
  const [had] = versions(dir);
  const away = moveOut(dir, join("videos", "Trip"));
  write(away, "planet.cpp", "changed since");
  rmSync(join(away, "project.json"));
  const before = all(away);
  saveVersion(dir);
  expect(held(dir)).toEqual(["videos/Film/project.json"]);
  const errors = spyOn(console, "error").mockImplementation(() => {});
  try {
    expect(() => goBack(dir, had?.id ?? "")).toThrow("so nothing was changed");
  } finally {
    errors.mockRestore();
  }
  expect(all(away)).toEqual(before);
  expect(lstatSync(join(dir, "videos", "Trip")).isSymbolicLink()).toBe(true);
});

test("a deeper linked folder is left as it is by going back, which brings the rest", () => {
  const { dir } = project();
  write(dir, "videos/Film/pages/a.html", "v1");
  write(dir, "videos/Film/b.html", "v1");
  saveVersion(dir);
  const [had] = versions(dir);
  const away = moveOut(dir, join("videos", "Film", "pages"));
  write(away, "a.html", "changed since");
  write(dir, "videos/Film/b.html", "v2");
  saveVersion(dir);
  goBack(dir, had?.id ?? "");
  expect(readFileSync(join(dir, "videos/Film/b.html"), "utf8")).toBe("v1");
  expect(all(away)).toEqual({ "a.html": "changed since" });
  expect(held(dir)).toEqual(["videos/Film/b.html", "videos/Film/project.json"]);
});

test("keeping never writes or deletes through a video's linked folder in the project", () => {
  const { dir, home } = project();
  write(dir, "videos/Film/page.html", "the project's");
  saveVersion(dir);
  const t = newThread(dir, "one", home);
  change(t, "the thread's");
  rmSync(join(t, "videos/Film/page.html"));
  const away = moveOut(dir, join("videos", "Film"));
  const before = all(away);
  const errors = spyOn(console, "error").mockImplementation(() => {});
  try {
    expect(() => keep(t, "One")).toThrow("so nothing was changed");
  } finally {
    errors.mockRestore();
  }
  expect(all(away)).toEqual(before);
  expect(lstatSync(join(dir, "videos", "Film")).isSymbolicLink()).toBe(true);
  expect(existsSync(join(t, "videos/Film/page.html"))).toBe(false);
});
