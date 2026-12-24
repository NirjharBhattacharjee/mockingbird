import { afterEach, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import {
  chmodSync,
  existsSync,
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
import {
  goBack,
  initProject,
  keep,
  keepChanges,
  keeping,
  newThread,
  saveNow,
  saveVersion,
  versions,
} from "../src/index.ts";

/** Going back and keeping never take a source off the disk, and one bad source stops nothing (#988). */

setDefaultTimeout(20_000); // many git runs each, on a machine that can be busy

const dirs: string[] = [];
const temp = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-disk-")));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const FILM = "videos/Film";
const write = (dir: string, name: string, text: string | Buffer) => {
  mkdirSync(dirname(join(dir, name)), { recursive: true });
  writeFileSync(join(dir, name), text);
};
const text = (dir: string, name: string) => readFileSync(join(dir, name), "utf8");
const change = (dir: string, said = "more", video = FILM) =>
  edit(join(dir, video, "project.json"), [{ op: "add", type: "text", text: said, from: 0, to: 1 }]);
const held = (dir: string) =>
  git(dir, ["ls-tree", "-r", "-z", "--name-only", "HEAD"]).out.split("\0").filter(Boolean).sort();
const said = (thread: string, main: string) =>
  keepChanges(thread, versions(main)[0]?.id ?? "root", versions(thread)[0]?.id ?? "").map(
    (c) => c.text,
  );
const BIG = Buffer.alloc((5 << 20) + 1, "x");

function project() {
  const dir = join(temp(), "Shots");
  mkdirSync(join(dir, FILM), { recursive: true });
  change(dir, "start");
  initProject(dir);
  saveVersion(dir);
  return { dir, home: join(temp(), "threads") };
}

test("going back past the version that first held a source leaves it on disk", () => {
  const { dir } = project();
  const [before] = versions(dir);
  write(dir, `${FILM}/look.ts`, "export {}");
  write(dir, `${FILM}/planet.cpp`, "1");
  write(dir, `${FILM}/page.html`, "a page");
  change(dir);
  saveVersion(dir);
  goBack(dir, before?.id ?? "");
  expect(text(dir, `${FILM}/look.ts`)).toBe("export {}");
  expect(text(dir, `${FILM}/planet.cpp`)).toBe("1");
  expect(existsSync(join(dir, FILM, "page.html"))).toBe(false); // the edit itself does go back
});

test("what's exported from a video is no source of it", () => {
  const { dir } = project();
  const [before] = versions(dir);
  const made = ["Film.fcpxml", "Film.otio", "Film.srt", "Film.vtt", "warm.cube", "warm.cdl"];
  for (const name of made) write(dir, `${FILM}/${name}`, "x");
  change(dir);
  saveVersion(dir);
  expect(held(dir)).toEqual([`${FILM}/project.json`]);
  goBack(dir, before?.id ?? "");
  for (const name of made) expect(existsSync(join(dir, FILM, name))).toBe(true);
});

test("a source renamed by letter case alone survives going back and keeping", () => {
  const { dir, home } = project();
  write(dir, `${FILM}/Planet.cpp`, "one");
  saveVersion(dir);
  const [first] = versions(dir);
  const t = newThread(dir, "one", home);
  for (const at of [dir, t]) {
    renameSync(join(at, FILM, "Planet.cpp"), join(at, FILM, "planet.cpp"));
    write(at, `${FILM}/planet.cpp`, "two");
    change(at, at === t ? "the thread's" : "the project's");
    saveVersion(at);
  }
  const there = () => readdirSync(join(dir, FILM)).filter((f) => /^planet\.cpp$/i.test(f));
  goBack(dir, first?.id ?? "");
  expect(there().length).toBeGreaterThan(0);
  keep(t, "One");
  expect(there().map((f) => text(dir, `${FILM}/${f}`))).toContain("two");
  expect(keeping(t).keeping.canKeep).toBe(false);
  // Deleted and made again under the other case, so the versions do hold both names.
  rmSync(join(t, FILM, "planet.cpp"));
  saveVersion(t);
  write(t, `${FILM}/PLANET.cpp`, "three");
  change(t, "third");
  keep(t, "Again");
  expect(there().map((f) => text(dir, `${FILM}/${f}`))).toContain("three");
  expect(keeping(t).keeping.canKeep).toBe(false);
});

test("a video whose name git quotes is among the changes a keep names", () => {
  const { dir, home } = project();
  const t = newThread(dir, "one", home);
  // Windows has none of these in a name; git quotes a non-ASCII one there only when told to.
  const name = process.platform === "win32" ? "Café" : 'Say "hi"\\\tnow';
  change(t, "new", `videos/${name}`);
  saveVersion(t);
  expect(said(t, dir).length).toBeGreaterThan(0);
});

test("a source the thread deleted stays the project's, and is said so", () => {
  for (const other of [false, true]) {
    const { dir, home } = project();
    write(dir, `${FILM}/planet.cpp`, "small");
    saveVersion(dir);
    const t = newThread(dir, "one", home);
    rmSync(join(t, FILM, "planet.cpp"));
    if (other) change(t); // an edit of its own as well
    saveVersion(t);
    expect(said(t, dir).join("\n")).not.toContain("removed");
    expect(keeping(t).keeping.canKeep).toBe(other);
    if (other) keep(t, "One");
    else expect(() => keep(t, "One")).toThrow("no edit of its own");
    expect(text(dir, `${FILM}/planet.cpp`)).toBe("small");
    expect(existsSync(join(t, FILM, "planet.cpp"))).toBe(false);
    expect(keeping(t).keeping).toEqual({ canKeep: false, current: other });
  }
});

test("one source git refuses doesn't keep the others out", () => {
  const { dir } = project();
  // A filter that has to work and doesn't, as git-lfs's without its program.
  git(dir, ["config", "filter.gone.clean", "false"]);
  git(dir, ["config", "filter.gone.required", "true"]);
  write(dir, `${FILM}/.gitattributes`, "scene.blend filter=gone\n");
  write(dir, `${FILM}/scene.blend`, "refused");
  write(dir, `${FILM}/planet.cpp`, "1");
  write(dir, `${FILM}/Makefile`, "planet:");
  change(dir);
  expect(saveNow(dir)).toContain("text added");
  expect(held(dir)).toEqual([`${FILM}/Makefile`, `${FILM}/planet.cpp`, `${FILM}/project.json`]);
  expect(text(dir, `${FILM}/scene.blend`)).toBe("refused");
});

test("a saved source that can't be read any more doesn't stop the save, and is never written over", () => {
  if (process.platform === "win32" || process.getuid?.() === 0) return; // every file can be read
  const { dir } = project();
  const at = join(dir, FILM, "planet.cpp");
  write(dir, `${FILM}/planet.cpp`, "old");
  saveVersion(dir);
  const [first] = versions(dir);
  writeFileSync(at, "in no version");
  chmodSync(at, 0o000);
  change(dir);
  expect(saveNow(dir)).toContain("text added");
  goBack(dir, first?.id ?? "");
  chmodSync(at, 0o644);
  expect(readFileSync(at, "utf8")).toBe("in no version");
});

test("a look anywhere in its video's folder is kept, by the limits any source has", () => {
  const { dir, home } = project();
  const t = newThread(dir, "one", home);
  const file = join(t, FILM, "project.json");
  const look = (at: string) => edit(file, [{ op: "set", look: { file: at, mood: "calm" } }]);
  write(t, `${FILM}/looks/night/look.ts`, "export {}");
  write(t, `${FILM}/looks/night/other.ts`, "not the look");
  look("looks/night/look.ts");
  saveVersion(t);
  keep(t, "One");
  expect(text(dir, `${FILM}/looks/night/look.ts`)).toBe("export {}");
  expect(held(newThread(dir, "two", home))).toEqual([
    `${FILM}/looks/night/look.ts`,
    `${FILM}/project.json`,
  ]);
  const outside = temp();
  write(outside, "look.ts", "private");
  symlinkSync(outside, join(t, FILM, "away"), "junction");
  write(t, `${FILM}/.looks/look.ts`, "hidden");
  write(t, `${FILM}/big/look.ts`, BIG);
  write(t, "elsewhere/look.ts", "outside the video");
  for (const at of ["away/look.ts", ".looks/look.ts", "big/look.ts", "../../elsewhere/look.ts"]) {
    look(at);
    saveVersion(t);
    expect(held(t)).toEqual([`${FILM}/looks/night/look.ts`, `${FILM}/project.json`]);
  }
});

test("a go back or a keep that fails leaves a source it only just took in on disk", () => {
  for (const how of ["back", "keep"] as const) {
    const { dir, home } = project();
    const t = newThread(dir, "one", home);
    write(t, `${FILM}/moon.cpp`, "the thread's");
    change(t, "the thread's");
    saveVersion(t);
    const [first] = versions(dir);
    change(dir);
    saveVersion(dir);
    const { spawnSync } = Bun;
    let commits = 0;
    const spy = spyOn(Bun, "spawnSync").mockImplementation(((cmd: string[], o: object) => {
      // The agent writes a source while this is under way, and the version can't be saved.
      if (cmd.includes("add") && cmd.includes("-A") && cmd[2] === dir) {
        if (commits++) write(dir, `${FILM}/planet.cpp`, "the only copy");
      }
      const broken = commits > 1 && cmd.includes("commit");
      return spawnSync(broken ? ["git", "no-such-command"] : cmd, o);
    }) as never);
    try {
      const run = () => (how === "back" ? goBack(dir, first?.id ?? "") : keep(t, "One"));
      expect(run).toThrow("nothing was changed");
    } finally {
      spy.mockRestore();
    }
    expect(text(dir, `${FILM}/planet.cpp`)).toBe("the only copy");
    expect(existsSync(join(dir, FILM, "moon.cpp"))).toBe(false); // what the keep brought
  }
});

test("going back never swaps a file or a link for the folder a source was in", () => {
  const { dir } = project();
  const file = join(dir, FILM, "project.json");
  write(dir, `${FILM}/looks/look.ts`, "export {}");
  edit(file, [{ op: "set", look: { file: "looks/look.ts", mood: "calm" } }]);
  saveVersion(dir);
  const [first] = versions(dir);
  rmSync(join(dir, FILM, "looks"), { recursive: true });
  write(dir, `${FILM}/looks`, BIG);
  change(dir);
  goBack(dir, first?.id ?? "");
  expect(readFileSync(join(dir, FILM, "looks")).length).toBe(BIG.length);
});

test("a source too big for a version on either side refuses the keep, which says which it is", () => {
  const { dir, home } = project();
  write(dir, `${FILM}/planet.cpp`, "small");
  saveVersion(dir);
  const t = newThread(dir, "one", home);
  write(t, `${FILM}/planet.cpp`, "the thread's");
  change(t);
  saveVersion(t);
  write(dir, `${FILM}/planet.cpp`, BIG);
  expect(said(t, dir)).toEqual(['Text "more" added at 0:00.0']);
  const why = `the project's own "${FILM}/planet.cpp" is over 5 MB`;
  expect(keeping(t).keeping.refused).toContain(why);
  expect(() => keep(t, "One")).toThrow(why);
  expect(readFileSync(join(dir, FILM, "planet.cpp")).length).toBe(BIG.length);
  // Moved out of the way, as the sentence says, the thread's is kept.
  renameSync(join(dir, FILM, "planet.cpp"), join(dir, FILM, "big.cpp"));
  keep(t, "One");
  expect(text(dir, `${FILM}/planet.cpp`)).toBe("the thread's");
  expect(keeping(t).keeping).toEqual({ canKeep: false, current: true });
  write(t, `${FILM}/planet.cpp`, BIG);
  for (const save of [() => {}, () => saveVersion(t)]) {
    save();
    expect(() => keep(t, "One")).toThrow(`"${FILM}/planet.cpp" in this thread is over 5 MB`);
  }
  expect(text(dir, `${FILM}/planet.cpp`)).toBe("the thread's");
});

test("a keep that can't be put back whole still takes away the sources it brought, and only those", () => {
  if (process.platform === "win32" || process.getuid?.() === 0) return; // every folder can be written
  const { dir, home } = project();
  write(dir, `${FILM}/pages/a.html`, "a");
  saveVersion(dir);
  const t = newThread(dir, "one", home);
  for (const n of ["moon.cpp", "sun.cpp"]) write(t, `${FILM}/${n}`, "the thread's");
  write(t, `${FILM}/pages/a.html`, "changed");
  change(t);
  saveVersion(t);
  const { spawnSync } = Bun;
  const errors = spyOn(console, "error").mockImplementation(() => {});
  const spy = spyOn(Bun, "spawnSync").mockImplementation(((cmd: string[], o: object) => {
    const r = spawnSync(cmd, o);
    // One of the files it brought is written again before the keep finds out it failed.
    if (cmd[2] === dir && cmd.includes("restore") && existsSync(join(dir, FILM, "sun.cpp"))) {
      write(dir, `${FILM}/sun.cpp`, "written meanwhile");
    }
    return r;
  }) as never);
  chmodSync(join(dir, FILM, "pages"), 0o555);
  try {
    expect(() => keep(t, "One")).toThrow("couldn't be put back as it was");
  } finally {
    spy.mockRestore();
    errors.mockRestore();
    chmodSync(join(dir, FILM, "pages"), 0o755);
  }
  expect(existsSync(join(dir, FILM, "moon.cpp"))).toBe(false);
  expect(text(dir, `${FILM}/sun.cpp`)).toBe("written meanwhile");
});
