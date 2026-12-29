import { afterEach, beforeEach, describe, expect, type Mock, spyOn, test } from "bun:test";
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  askOnce,
  changesMany,
  eachObject,
  goBack,
  initProject,
  keep,
  libraryFolders,
  newThread,
  projectId,
  projectOf,
  removeThread,
  savedHolding,
  saveNow,
  saveVersion,
  Told,
  threads,
  unsaved,
  versions,
} from "../src/index.ts";
import { keptIn, noteKept } from "../src/kept.ts";
import { gitEnv } from "../src/steps.ts";
import { NoGit } from "../src/told.ts";

/** A git that can't answer is told as that, never read as "there's nothing" (#1355). */

const dirs: string[] = [];
let log: Mock<typeof console.error>;
beforeEach(() => {
  log = spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  log.mockRestore();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const temp = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-fails-")));
  dirs.push(d);
  return d;
};

/** Sets `vars` in the environment until the end of the block. */
function env(vars: Record<string, string>) {
  const was = Object.keys(vars).map((k) => [k, process.env[k]] as const);
  Object.assign(process.env, vars);
  return {
    [Symbol.dispose]() {
      for (const [k, v] of was) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    },
  };
}
/**
 * Every repository is another account's, to git. The computer's own settings are left out: GitHub's
 * machines have one that lets git read them all the same.
 */
const anothers = () =>
  env({
    GIT_TEST_ASSUME_DIFFERENT_OWNER: "1",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: join(temp(), "none"),
  });
/** `sh` as the computer's git. */
function gitIs(sh: string) {
  const bin = temp();
  writeFileSync(join(bin, "git"), `#!/bin/sh\n${sh}\n`, { mode: 0o755 });
  return env({ PATH: `${bin}:${process.env.PATH}` });
}
/** No git that runs: only one that fails as Apple's does with no tools, or none at all. */
function noGit(standIn = false) {
  const bin = temp();
  const sh = "#!/bin/sh\necho 'xcode-select: note: No developer tools were found.' >&2; exit 1\n";
  if (standIn) writeFileSync(join(bin, "git"), sh, { mode: 0o755 });
  return env({ PATH: bin });
}
/** A git the system stops at `what`, as when memory runs out, once it has run `after` times. */
function stoppedAt(what: string, after = 0) {
  const ran = join(temp(), "ran");
  const stop = `[ "$(cat "${ran}" 2>/dev/null | wc -l)" -ge ${after} ] && kill -9 $$; echo x >> "${ran}"`;
  return gitIs(`case "$*" in *"${what}"*) ${stop};; esac\nexec "${Bun.which("git")}" "$@"`);
}

/** git with nothing of ours between: what the user, or another program, did. */
const raw = (dir: string, ...args: string[]) => {
  const how = ["-c", "user.name=t", "-c", "user.email=t@t"];
  const r = Bun.spawnSync(["git", "-C", dir, ...how, ...args], { env: process.env });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
  return r.stdout.toString().trim();
};

/** A project with two versions, the first naming `logo.png`. */
function project() {
  const dir = join(temp(), "Film");
  mkdirSync(dir);
  initProject(dir);
  for (const path of ["logo.png", "other.png"]) {
    writeFileSync(join(dir, "project.json"), JSON.stringify({ path }));
    saveNow(dir, path);
  }
  return dir;
}
const objectOf = (dir: string, rev: string) => {
  const id = raw(dir, "rev-parse", rev);
  return join(dir, ".git", "objects", id.slice(0, 2), id.slice(2));
};
const READ = "mockingbird couldn't read the versions there.";

test("nothing saved yet is no versions, in two more runs, and nothing is found in it", async () => {
  const dir = temp();
  initProject(dir);
  const runs = spyOn(Bun, "spawnSync");
  try {
    expect(versions(dir)).toEqual([]);
    expect(runs).toHaveBeenCalledTimes(3);
  } finally {
    runs.mockRestore();
  }
  mkdirSync(join(dir, "videos"));
  expect(versions(join(dir, "videos"))).toEqual([]);
  expect(await savedHolding([dir, join(dir, "gone")], ["logo"])).toEqual([]);
  // Its versions were taken away by hand: there's none left to need anything.
  rmSync(join(dir, ".git"), { recursive: true });
  expect(await savedHolding([dir], ["logo"])).toEqual([]);
  expect(log).not.toHaveBeenCalled();
});

const DAMAGE: Record<string, (dir: string) => void> = {
  "a branch file a power cut emptied": (d) => truncateSync(join(d, ".git", "refs/heads/main")),
  "a branch file of zeros": (d) =>
    writeFileSync(join(d, ".git", "refs/heads/main"), `${"0".repeat(40)}\n`),
  "a branch file that's gone": (d) => rmSync(join(d, ".git", "refs/heads/main")),
  "a latest version that's gone": (d) => rmSync(objectOf(d, "HEAD"), { force: true }),
  "an older version that's gone": (d) => rmSync(objectOf(d, "HEAD~1"), { force: true }),
  "broken settings": (d) => appendFileSync(join(d, ".git", "config"), "\n[x"),
  "no HEAD": (d) => rmSync(join(d, ".git", "HEAD")),
};
for (const [what, damage] of Object.entries(DAMAGE)) {
  test(`with ${what}, a project's versions can't be read, and that's said`, async () => {
    const dir = project();
    damage(dir);
    expect(() => versions(dir)).toThrow(READ);
    await expect(savedHolding([dir], ["logo"])).rejects.toThrow(READ);
  });
}

test("a branch that's gone is told however git keeps them", () => {
  using _ = env({ GIT_DEFAULT_REF_FORMAT: "reftable" }); // a git from before 2.45 doesn't know it
  const dir = project();
  raw(dir, "update-ref", "-d", "refs/heads/main");
  expect(() => versions(dir)).toThrow(READ);
});

test("a thread whose project was moved has no versions to list; one whose project lost its own can't be read", () => {
  const dir = project();
  const thread = newThread(dir, "one", temp());
  renameSync(dir, `${dir} moved`);
  expect(versions(thread)).toEqual([]);
  renameSync(`${dir} moved`, dir);
  expect(versions(thread).length).toBe(2);
  rmSync(join(dir, ".git"), { recursive: true });
  for (const folder of [dir, thread]) expect(() => versions(folder)).toThrow(READ);
});

test("a file in an older version that can't be read may name anything", async () => {
  const dir = project();
  rmSync(objectOf(dir, "HEAD~1:project.json"), { force: true });
  expect(versions(dir).length).toBe(2);
  await expect(savedHolding([dir], ["logo"])).rejects.toThrow(READ);
});

test("another account's folder isn't read as empty, and is read again once it can be", async () => {
  const dir = project();
  const link = join(temp(), "link");
  mkdirSync(join(dir, "videos"));
  symlinkSync(join(dir, "videos"), link, "junction");
  {
    using _ = anothers();
    expect(() => versions(dir)).toThrow(Told);
    for (const at of [dir, link]) {
      await expect(savedHolding([at], ["logo"])).rejects.toThrow(Told);
    }
  }
  expect(versions(dir).length).toBe(2);
  expect((await savedHolding([dir], ["logo"])).length).toBe(1);
});

test("a failure isn't kept as git's answer in an `askOnce`, and its own no is", () => {
  const dir = project();
  askOnce(() => {
    {
      using _ = anothers();
      expect(() => versions(dir)).toThrow(READ);
    }
    expect(versions(dir).length).toBe(2);
  });
  raw(dir, "config", "--unset", "mockingbird.id");
  const runs = spyOn(Bun, "spawnSync");
  try {
    askOnce(() => expect([projectId(dir), projectId(dir)]).toEqual(["", ""]));
    expect(runs).toHaveBeenCalledTimes(1);
  } finally {
    runs.mockRestore();
  }
});

test("a thread's note of its last keep isn't taken for none when git can't say", () => {
  const dir = project();
  const thread = newThread(dir, "one", temp());
  const note = (id: string) => noteKept(thread, { id, videos: [], clips: {} });
  const [now = ""] = versions(dir).map((v) => v.id);
  note(now);
  expect(keptIn(thread)?.id).toBe(now);
  {
    using _ = anothers();
    expect(() => keptIn(thread)).toThrow(READ);
  }
  // One the thread hasn't got, and one that isn't there at all: no note, as before.
  writeFileSync(join(dir, "look.css"), "a");
  saveNow(dir);
  note(versions(dir)[0]?.id ?? "");
  expect(keptIn(thread)).toBeUndefined();
  note("a".repeat(40));
  expect(keptIn(thread)).toBeUndefined();
});

test("a project git won't read is said to be that, never no project, and one that's nobody's is still none", () => {
  const dir = project();
  mkdirSync(join(dir, "footage"));
  const thread = newThread(dir, "one", temp());
  const theirs = temp();
  raw(theirs, "init", "-q");
  raw(theirs, "config", "mockingbird.project", "false");
  raw(theirs, "config", "other.project", "true");
  expect(libraryFolders(thread)).toEqual([join(dir, "footage")]);
  using _ = anothers();
  for (const folder of [dir, join(dir, "footage"), thread]) {
    expect(() => saveNow(folder)).toThrow(READ);
    expect(saveVersion(folder)).toBeUndefined(); // the edit is made already, and stays made
    expect(libraryFolders(folder)).toEqual([]); // a page there is drawn all the same
  }
  expect(() => newThread(dir, "two", temp())).toThrow(Told);
  log.mockClear();
  for (const folder of [temp(), theirs]) {
    expect(saveNow(folder)).toBeUndefined();
    expect(libraryFolders(folder)).toEqual([]);
  }
  expect(log).not.toHaveBeenCalled();
});

describe.skipIf(process.platform === "win32")("with git stopped on the way", () => {
  /** A project and its thread, each with an edit no version has. */
  function typed() {
    const dir = project();
    const thread = newThread(dir, "one", temp());
    const [mine, its] = [join(dir, "project.json"), join(thread, "project.json")];
    writeFileSync(its, JSON.stringify({ path: "thread.png" }));
    writeFileSync(mine, JSON.stringify({ path: "typed just now.png" }));
    const was = [mine, its].map((f) => readFileSync(f, "utf8"));
    const same = () => expect([mine, its].map((f) => readFileSync(f, "utf8"))).toEqual(was);
    return { dir, thread, first: versions(dir).at(-1)?.id ?? "", same };
  }
  const NOTHING = "Your latest changes couldn't be saved, so nothing was changed.";

  for (const what of ["rev-parse --show-toplevel", "config --get mockingbird.project"]) {
    test(`an edit that wasn't saved isn't written over (${what})`, () => {
      const { dir, thread, first, same } = typed();
      {
        using _ = stoppedAt(what, 1); // the first asks whether it's a project
        expect(() => goBack(dir, first)).toThrow(NOTHING);
      }
      same();
      {
        using _ = stoppedAt(what);
        expect(() => keep(thread, "Mine")).toThrow(NOTHING);
      }
      same();
    });
  }

  test("a version isn't brought back in part, and a thread isn't said to have changed nothing", () => {
    const { dir, thread, first, same } = typed();
    {
      using _ = stoppedAt("ls-tree");
      expect(() => goBack(dir, first)).toThrow("couldn't be brought back, so nothing was changed.");
    }
    same();
    for (const what of ["log --format= --name-status", "status --porcelain"]) {
      using _ = stoppedAt(what);
      expect(() => keep(thread, "Mine")).toThrow(READ);
      same();
    }
    using _ = stoppedAt("status --porcelain");
    expect(() => unsaved(dir)).toThrow(READ);
  });

  test("keeping never puts an older copy over a video the thread didn't touch", () => {
    const dir = project();
    const video = (top: string, name: string) => join(top, "videos", name, "project.json");
    const write = (file: string, path: string) => {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify({ path }));
    };
    for (const name of ["one", "two"]) write(video(dir, name), "first.png");
    saveNow(dir);
    const thread = newThread(dir, "one", temp());
    write(video(thread, "one"), "the thread's.png");
    saveNow(thread);
    write(video(dir, "two"), "newer.png");
    saveNow(dir);
    // Each time it asks for the project's latest version.
    for (const after of [0, 1]) {
      using _ = stoppedAt("rev-parse -q --verify HEAD", after);
      try {
        keep(thread, "Mine");
      } catch {}
      expect(readFileSync(video(dir, "two"), "utf8")).toContain("newer.png");
    }
  });

  test("a thread that can't be made whole is taken back, and one half deleted leaves nothing", async () => {
    const dir = project();
    mkdirSync(join(dir, "footage"));
    writeFileSync(join(dir, "footage", "a.mp4"), "a clip");
    const home = temp();
    const held = () => raw(dir, "for-each-ref", "refs/heads");
    const was = held();
    const id = "config --get mockingbird.id";
    for (const what of [id, "rev-parse -q --verify HEAD", "ls-tree", 'ls-files -z "*.json"']) {
      using _ = stoppedAt(what.replaceAll('"', ""));
      expect(() => newThread(dir, "one", home)).toThrow(Told);
    }
    expect(held()).toBe(was);
    expect(threads(dir).length).toBe(1);
    const thread = newThread(dir, "one", home); // its name is free
    {
      using _ = stoppedAt("rev-parse -q --verify refs/heads/one");
      await expect(removeThread(dir, "one")).rejects.toThrow(READ);
    }
    expect(existsSync(join(thread, "project.json"))).toBe(true);
    await removeThread(dir, "one");
    expect(held()).toBe(was);
    expect(readFileSync(join(dir, "footage", "a.mp4"), "utf8")).toBe("a clip");
  });

  test("a change that can't be read isn't said to be only that a file changed", () => {
    const dir = project();
    const [to = "", from = ""] = versions(dir).map((v) => v.id);
    const pair: [string, string][] = [[from.slice(0, 12), to]]; // named short, it's read by itself
    {
      using _ = stoppedAt(" show ");
      expect(changesMany(dir, pair)).toEqual([undefined]);
    }
    expect(changesMany(dir, pair)[0]?.length).toBe(1);
  });
});

describe("a folder that's in git already", () => {
  /** The user's own repository with settings of its own, and a folder in it. */
  function theirs() {
    const dir = temp();
    raw(dir, "init", "-q");
    for (const [k, v] of [
      ["core.hooksPath", "mine"],
      ["user.name", "Me"],
    ] as const) {
      raw(dir, "config", k, v);
    }
    writeFileSync(join(dir, ".git", "info", "exclude"), "mine\n");
    mkdirSync(join(dir, "in", "side"), { recursive: true });
    return dir;
  }
  const had = (dir: string) =>
    ["config", "info/exclude"].map((f) => readFileSync(join(dir, ".git", f), "utf8"));

  const refused = (dir: string) => {
    const was = had(dir);
    for (const folder of [dir, join(dir, "in", "side")]) {
      expect(() => initProject(folder)).toThrow(/^That folder keeps versions already/);
    }
    expect(had(dir)).toEqual(was);
    expect(existsSync(join(dir, "in", "side", ".git"))).toBe(false);
  };

  test("is never taken over when git won't read it", () => {
    const dir = theirs();
    {
      using _ = anothers();
      refused(dir);
    }
    expect(() => initProject(dir)).toThrow("inside another repository");
    appendFileSync(join(dir, ".git", "config"), "\n[x");
    refused(dir);
  });

  // The superuser can look into any folder.
  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "nor when nobody else may look into its `.git`",
    () => {
      const dir = theirs();
      chmodSync(join(dir, ".git"), 0);
      try {
        expect(() => initProject(dir)).toThrow(/^That folder keeps versions already/);
      } finally {
        chmodSync(join(dir, ".git"), 0o755);
      }
    },
  );

  test.skipIf(process.platform === "win32")("nor with Apple's stand-in for git", () => {
    const dir = theirs();
    const was = had(dir);
    using _ = noGit(true);
    expect(() => initProject(dir)).toThrow(NoGit);
    expect(had(dir)).toEqual(was);
    const plain = temp();
    expect(() => initProject(plain)).toThrow(NoGit);
    expect(existsSync(join(plain, ".git"))).toBe(false);
  });

  test("but not one above where the user has told git to stop looking", () => {
    const dir = theirs();
    using _ = env({ GIT_CEILING_DIRECTORIES: dir });
    expect(initProject(join(dir, "in", "side"))).toBe(join(dir, "in", "side"));
    using _a = anothers();
    expect(() => initProject(dir)).toThrow(/^That folder keeps versions already/);
  });

  test("but a `.git` folder that's empty, or has only a tool's leftovers, is nobody's", () => {
    const dir = temp();
    mkdirSync(join(dir, ".git", "fsmonitor--daemon", "cookies"), { recursive: true });
    mkdirSync(join(dir, "in", ".git"), { recursive: true });
    expect(initProject(join(dir, "in"))).toBe(join(dir, "in"));
    rmSync(join(dir, "in"), { recursive: true });
    expect(initProject(dir)).toBe(dir);
  });

  test("nor is a leftover `.git` above, which git passes over, a reason to refuse a project below", () => {
    const dir = temp();
    mkdirSync(join(dir, ".git"));
    writeFileSync(join(dir, ".git", "config"), "[core]\n");
    mkdirSync(join(dir, "Movies", "Film"), { recursive: true });
    expect(initProject(join(dir, "Movies", "Film"))).toBe(join(dir, "Movies", "Film"));
    expect(readFileSync(join(dir, ".git", "config"), "utf8")).toBe("[core]\n");
  });
});

test.skipIf(process.platform === "win32")(
  "a git that stops without a word gave no answer",
  async () => {
    const dir = project();
    const real = Bun.which("git");
    using _ = gitIs(`case "$*" in *grep*) kill -9 $$;; *) exec "${real}" "$@";; esac`);
    await expect(savedHolding([dir], ["logo"])).rejects.toThrow(READ);
  },
);

test.skipIf(process.platform === "win32")(
  "a git that warns on every run, in the user's language, still answers",
  async () => {
    const dir = project();
    const thread = newThread(dir, "one", temp());
    noteKept(thread, { id: "a".repeat(40), videos: [], clips: {} });
    const warn =
      '[ "$LANGUAGE" = en ] && echo "warning: no access" >&2 || echo "Warnung: kein Zugriff" >&2';
    using _ = gitIs(`${warn}\nexec "${Bun.which("git")}" "$@"`);
    using _de = env({ LANGUAGE: "de", LANG: "de_DE.UTF-8" });
    expect((await savedHolding([dir], ["logo"])).length).toBe(1);
    expect(await savedHolding([dir], ["nobody"])).toEqual([]);
    expect(keptIn(thread)).toBeUndefined();
    expect(saveNow(dir)).toBeUndefined();
    const empty = temp();
    initProject(empty);
    expect(versions(empty)).toEqual([]);
    expect(await savedHolding([empty], ["logo"])).toEqual([]);
    expect(log).not.toHaveBeenCalled();
  },
);

test("git is looked for on the PATH as it is now, not as it was at the start", () => {
  const [dir, none] = [temp(), temp()];
  using _ = env({ PATH: none, ProgramFiles: none, LOCALAPPDATA: none });
  expect(projectOf(dir)).toBeUndefined();
  expect(() => initProject(dir)).toThrow(NoGit);
});

test("variables that point git elsewhere are left out of every run", async () => {
  const [dir, other] = [project(), temp()];
  raw(other, "init", "-q");
  using _ = env({
    GIT_DIR: join(other, ".git"),
    GIT_WORK_TREE: other,
    GIT_INDEX_FILE: join(other, "index"),
    GIT_TRACE: "1",
  });
  expect(versions(dir).map((v) => v.title)).toEqual(["other.png", "logo.png"]);
  expect((await savedHolding([dir], ["logo"])).length).toBe(1);
  expect(await savedHolding([dir], ["nobody"])).toEqual([]);
  let all = "";
  await eachObject(dir, (text) => {
    all += text;
  });
  expect(all).toContain("logo.png");
  const fresh = temp();
  expect(initProject(fresh)).toBe(fresh);
  expect(versions(fresh)).toEqual([]);
  expect(existsSync(join(other, "index"))).toBe(false);
});

test("settings the user gives git in the environment still count", () => {
  const dir = project();
  using _ = anothers();
  expect(() => versions(dir)).toThrow(READ);
  using _theirs = env({
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: "safe.directory",
    GIT_CONFIG_VALUE_0: "*",
  });
  expect(versions(dir).map((v) => v.title)).toEqual(["other.png", "logo.png"]);
});

test("a variable of ours is given once, whatever case Windows has another in", () => {
  using _ = env({ language: "de", git_optional_locks: "1" });
  const names = Object.keys(gitEnv({ GIT_OPTIONAL_LOCKS: "0" })).map((n) => n.toUpperCase());
  for (const name of ["LANGUAGE", "GIT_OPTIONAL_LOCKS"]) {
    expect(names.filter((n) => n === name)).toEqual([name]);
  }
});

test("a new project is the same whatever the computer's git is set to", () => {
  const home = temp();
  mkdirSync(join(home, "template"));
  const at = join(home, "template").replaceAll("\\", "/");
  writeFileSync(
    join(home, "config"),
    `[init]\n\ttemplateDir = "${at}"\n\tdefaultObjectFormat = sha256\n`,
  );
  using _ = env({ GIT_CONFIG_GLOBAL: join(home, "config"), GIT_DEFAULT_HASH: "sha256" });
  const dir = project();
  expect(projectId(dir)).toMatch(/^[0-9a-f]{8}$/);
  expect(versions(dir)[0]?.id).toMatch(/^[0-9a-f]{40}$/);
  expect(readFileSync(join(dir, ".git", "info", "exclude"), "utf8")).toContain(".*");
});
