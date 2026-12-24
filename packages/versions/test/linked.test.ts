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
  keeping,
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

test("going back leaves a video whose folder became a link, brings the rest and says so", () => {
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
  const back = () => goBack(dir, had?.id ?? "");
  // Nothing but the linked video differs: refused, with what to do.
  expect(back).toThrow(
    '"videos/Trip" is a link to another folder, and mockingbird doesn\'t write through one. Remove it, or put the real folder back in place, then go back again.',
  );
  const film = join(dir, "videos/Film/project.json");
  const was = readFileSync(film, "utf8");
  change(dir, "later");
  expect(back()).toEndWith(', but not "videos/Trip", linked to another folder');
  expect(versions(dir)[0]?.title).toStartWith("Went back to: ");
  expect(readFileSync(film, "utf8")).toBe(was);
  expect(all(away)).toEqual(before);
  expect(lstatSync(join(dir, "videos", "Trip")).isSymbolicLink()).toBe(true);
  // What the sentence says to do works.
  rmSync(join(dir, "videos", "Trip"));
  expect(back()).not.toContain("but not");
  expect(readFileSync(join(dir, "videos/Trip/planet.cpp"), "utf8")).toBe("v1");
});

test("a deeper linked folder is left as it is by going back, which brings the rest and says so", () => {
  const { dir } = project();
  write(dir, "videos/Film/pages/a.html", "v1");
  write(dir, "videos/Film/b.html", "v1");
  saveVersion(dir);
  const [had] = versions(dir);
  const away = moveOut(dir, join("videos", "Film", "pages"));
  write(dir, "videos/Film/b.html", "v2");
  saveVersion(dir);
  expect(goBack(dir, had?.id ?? "")).not.toContain("but not"); // it holds what that version did
  write(away, "a.html", "changed since");
  write(dir, "videos/Film/b.html", "v2");
  saveVersion(dir);
  expect(goBack(dir, had?.id ?? "")).toContain('but not "videos/Film/pages"');
  expect(readFileSync(join(dir, "videos/Film/b.html"), "utf8")).toBe("v1");
  expect(all(away)).toEqual({ "a.html": "changed since" });
  expect(held(dir)).toEqual(["videos/Film/b.html", "videos/Film/project.json"]);
});

/** A project with a page in the video, and a thread of it. */
function withPages() {
  const { dir, home } = project();
  write(dir, "videos/Film/pages/a.html", "v1");
  saveVersion(dir);
  return { dir, t: newThread(dir, "one", home), page: "videos/Film/pages/a.html" };
}

/** Keeping `t` is refused for `why`, says so beforehand, and changes nothing in the project. */
function refused(dir: string, t: string, why: string) {
  const [files, log] = [all(dir), versions(dir).length];
  const k = keeping(t).keeping;
  expect(k).toEqual({ canKeep: false, current: false, refused: expect.stringContaining(why) });
  expect(() => keep(t, "One")).toThrow(k.refused);
  expect([all(dir), versions(dir).length]).toEqual([files, log]);
}

test("keeping is refused for a video whose folder in the project is a link, until it isn't", () => {
  const { dir, t, page } = withPages();
  change(t, "the thread's");
  rmSync(join(t, page));
  const away = moveOut(dir, join("videos", "Film"));
  const before = all(away);
  refused(dir, t, 'the folder "videos/Film" in the project is a link to another folder');
  expect(all(away)).toEqual(before);
  expect(lstatSync(join(dir, "videos", "Film")).isSymbolicLink()).toBe(true);
  rmSync(join(dir, "videos", "Film"));
  renameSync(away, join(dir, "videos", "Film"));
  keep(t, "One");
  expect(existsSync(join(dir, page))).toBe(false);
});

test("keeping is refused when a page the thread changed is behind a deeper link in the project", () => {
  const { dir, t, page } = withPages();
  const away = moveOut(dir, join("videos", "Film", "pages"));
  change(t, "the thread's"); // the page isn't the thread's change: it's no reason to refuse
  expect(keeping(t).keeping.canKeep).toBe(true);
  write(t, page, "the thread's");
  const why = 'the folder "videos/Film/pages" in the project is a link to another folder';
  refused(dir, t, why); // unsaved
  saveVersion(t);
  refused(dir, t, why);
  expect(all(away)).toEqual({ "a.html": "v1" });
  rmSync(join(dir, "videos", "Film", "pages"));
  expect(keep(t, "One")).toBe("Kept: One");
  expect(readFileSync(join(dir, page), "utf8")).toBe("the thread's");
  expect(keeping(t).keeping).toEqual({ canKeep: false, current: true });
});

test("a page the linked folder has already, as the thread changed it, is no reason to refuse", () => {
  const { dir, t, page } = withPages();
  const away = moveOut(dir, join("videos", "Film", "pages"));
  write(t, page, "the same");
  write(away, "a.html", "the same");
  change(t, "the thread's");
  expect(keep(t, "One")).toBe("Kept: One");
  expect(all(away)).toEqual({ "a.html": "the same" });
});

test("keeping is refused when the thread's own folder became a link, and takes no page away", () => {
  const { dir, t, page } = withPages();
  const away = moveOut(t, join("videos", "Film", "pages"));
  const why = 'the folder "videos/Film/pages" in this thread is a link to another folder';
  refused(dir, t, why);
  saveVersion(t);
  refused(dir, t, why);
  expect(readFileSync(join(dir, page), "utf8")).toBe("v1");
  rmSync(join(t, "videos", "Film", "pages"));
  renameSync(away, join(t, "videos", "Film", "pages"));
  change(t, "the thread's");
  expect(keep(t, "One")).toBe("Kept: One");
  expect(readFileSync(join(dir, page), "utf8")).toBe("v1");
});

test("a clip that's a link the agent made is kept as the file it leads to", () => {
  const { dir, home } = project();
  const t = newThread(dir, "one", home);
  const away = temp();
  write(away, "clip.mp4", "the clip");
  write(dir, "videos/Film/taken.mp4", "the project's");
  for (const name of ["clip.mp4", "taken.mp4"]) {
    symlinkSync(join(away, "clip.mp4"), join(t, "videos", "Film", name), "file");
    edit(join(t, "videos/Film/project.json"), [
      { op: "add", type: "insert", path: name, from: 0, to: 1 },
    ]);
  }
  expect(keep(t, "One")).toBe("Kept: One");
  const film = join(dir, "videos/Film");
  const { inserts } = JSON.parse(readFileSync(join(film, "project.json"), "utf8"));
  expect(inserts.length).toBe(2);
  for (const { path } of inserts) expect(readFileSync(join(film, path), "utf8")).toBe("the clip");
  expect(readFileSync(join(film, "taken.mp4"), "utf8")).toBe("the project's");
});
