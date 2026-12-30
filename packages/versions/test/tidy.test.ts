import {
  afterEach,
  beforeEach,
  describe,
  expect,
  type Mock,
  setSystemTime,
  spyOn,
  test,
} from "bun:test";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  initProject,
  newThread,
  removeThread,
  saveNow,
  threads,
  tidy,
  tidyDue,
  unsaved,
  versions,
} from "../src/index.ts";

/** What a deleted thread's versions held goes, and nothing else does, wherever it's stopped (#1362). */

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
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-tidy-")));
  dirs.push(d);
  return d;
};
const raw = (dir: string, ...args: string[]) => {
  const r = Bun.spawnSync(["git", "-C", dir, ...args], { env: process.env });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
  return r.stdout.toString().trim();
};
const json = (o: object) =>
  JSON.stringify({ clips: [{ id: "c1", path: "a.mp4", from: 0, to: 1 }], ...o });
/** git's id of a file that holds `text`, and whether `dir` still has it. */
const idOf = (text: string) =>
  createHash("sha1")
    .update(`blob ${Buffer.byteLength(text)}\0`)
    .update(text)
    .digest("hex");
const holds = (dir: string, text: string) =>
  Bun.spawnSync(["git", "-C", dir, "cat-file", "-e", idOf(text)]).exitCode === 0;

/** The real time, whatever a test's clock says. */
const now = Date.now;
/** Makes everything git keeps in `dir` `hours` old. */
function age(dir: string, hours = 2) {
  const t = new Date(now() - hours * 3_600_000);
  const objects = join(dir, ".git", "objects");
  for (const folder of readdirSync(objects))
    for (const f of readdirSync(join(objects, folder))) utimesSync(join(objects, folder, f), t, t);
}

const GONE = json({ note: "the deleted thread's" });
const STAGED = json({ note: "added, in no version" });
const AWAY = json({ note: "added, and its folder is away" });

/**
 * A project with a thread that was deleted, one with a file that's added but not saved, and one
 * whose folder is away with the same. `packed`: git has packed all of it since.
 */
async function made(packed = false) {
  const root = temp();
  const [dir, home] = [join(root, "Film"), join(root, "threads")];
  mkdirSync(dir);
  initProject(dir);
  writeFileSync(join(dir, "project.json"), json({}));
  saveNow(dir);
  const [one, away, gone] = ["one", "away", "gone"].map((n) => newThread(dir, n, home)) as [
    string,
    string,
    string,
  ];
  for (const t of [one, away, gone]) {
    writeFileSync(join(t, "project.json"), json({ note: `a version of ${t.slice(-4)}` }));
    saveNow(t);
  }
  writeFileSync(join(gone, "project.json"), GONE);
  saveNow(gone);
  for (const [t, text] of [
    [one, STAGED],
    [away, AWAY],
  ] as const) {
    writeFileSync(join(t, "project.json"), text);
    raw(t, "add", "project.json");
    writeFileSync(join(t, "project.json"), json({ note: "typed since" }));
  }
  renameSync(away, `${away} elsewhere`);
  await removeThread(dir, "gone");
  if (packed) raw(dir, "repack", "-q", "-a", "-d", "-k");
  const had = [dir, one].map((d) => versions(d).map((v) => v.id));
  /** Everything but the deleted thread's is as it was. */
  const whole = () => {
    expect([dir, one].map((d) => versions(d).map((v) => v.id))).toEqual(had);
    expect(threads(dir).map((t) => t.name)).toEqual(["main", "away", "one"].sort(byMain));
    expect([STAGED, AWAY].map((t) => holds(dir, t))).toEqual([true, true]);
    expect(raw(dir, "fsck", "--no-dangling")).toBe("");
    renameSync(`${away} elsewhere`, away);
    expect(raw(away, "show", ":project.json")).toBe(AWAY);
    expect(versions(away).length).toBe(2);
    expect(unsaved(away)).toBe(true);
    renameSync(away, `${away} elsewhere`);
  };
  const refs = raw(dir, "for-each-ref");
  /** That all there was is there, in a few runs of git, for a test that asks many times. */
  const sound = () => {
    expect(raw(dir, "for-each-ref")).toBe(refs);
    expect(raw(dir, "fsck", "--connectivity-only", "--no-dangling")).toBe("");
    expect([STAGED, AWAY].map((t) => holds(dir, t))).toEqual([true, true]);
  };
  return { dir, one, whole, sound };
}
/** What a deleted thread left in `dir`, over an hour ago. */
function leftIn(dir: string, packed: boolean) {
  const file = join(temp(), "file");
  writeFileSync(file, GONE);
  raw(dir, "hash-object", "-w", file);
  if (packed) raw(dir, "repack", "-q", "-a", "-d", "-k");
  age(dir);
}
const byMain = (a: string, b: string) => Number(b === "main") - Number(a === "main");
const an = (hours: number) => spyOn(Date, "now").mockReturnValue(now() + hours * 3_600_000);

for (const packed of [false, true]) {
  test(`a deleted thread's versions go once they're an hour old, and nothing of another's (${packed ? "packed" : "loose"})`, async () => {
    const { dir, whole } = await made(packed);
    expect(tidyDue(dir)).toBe(false); // it was deleted just now
    await tidy(dir);
    expect(holds(dir, GONE)).toBe(true);
    whole();
    expect(tidyDue(dir)).toBe(false);
    const later = an(2);
    expect(tidyDue(dir)).toBe(true);
    age(dir);
    await tidy(dir);
    later.mockRestore();
    expect(holds(dir, GONE)).toBe(false);
    whole();
    expect(log).not.toHaveBeenCalled();
  });
}

test("a project is tidied again only after another thread is deleted", async () => {
  const { dir, one } = await made();
  age(dir);
  await tidy(dir);
  expect(holds(dir, GONE)).toBe(false);
  const much = an(1000);
  try {
    expect(tidyDue(dir)).toBe(true); // the hour wasn't up, so once more
    await tidy(dir);
    expect(tidyDue(dir)).toBe(false);
  } finally {
    much.mockRestore();
  }
  writeFileSync(join(one, "look.css"), "a{}");
  await removeThread(dir, "one");
  expect(tidyDue(dir)).toBe(false);
  const later = an(2);
  expect(tidyDue(dir)).toBe(true);
  later.mockRestore();
  // From before this, or damaged: it's due.
  for (const text of ["", "x", `${Date.now() + 1e12}`]) {
    writeFileSync(join(dir, ".git", "mockingbird-tidy"), text);
    expect(tidyDue(dir)).toBe(true);
  }
  expect(tidyDue(join(dir, "gone"))).toBe(false);
});

test("what a stopped run was still writing is cleared once it's old", async () => {
  const { dir } = await made();
  age(dir);
  const packs = join(dir, ".git", "objects", "pack");
  const part = (name: string, hours: number) => {
    writeFileSync(join(packs, name), "half a pack");
    const t = new Date(Date.now() - hours * 3_600_000);
    utimesSync(join(packs, name), t, t);
  };
  const old = [`.tmp-12-pack-${"a".repeat(40)}.pack`, "tmp_pack_aBc123"];
  for (const name of old) part(name, 2);
  part(".tmp-13-pack-b.pack", 0);
  part("mine.txt", 2);
  rmSync(join(dir, ".git", "mockingbird-tidy"));
  await tidy(dir);
  const left = readdirSync(packs).filter((n) => !n.startsWith("pack-"));
  expect(left.sort()).toEqual([".tmp-13-pack-b.pack", "mine.txt"]);
  const later = an(2);
  expect(tidyDue(dir)).toBe(true); // for the young one
  later.mockRestore();
});

describe("nothing goes", () => {
  /** An old file nothing names, in `dir`'s git. */
  const loose = (dir: string) => {
    writeFileSync(join(dir, "loose.txt"), GONE);
    raw(dir, "hash-object", "-w", "loose.txt");
    age(dir);
  };

  test("in a repository mockingbird didn't make, a thread's folder, or a plain one inside a project", async () => {
    const theirs = temp();
    raw(theirs, "init", "-q");
    loose(theirs);
    await tidy(theirs);
    expect(holds(theirs, GONE)).toBe(true);
    const { dir, one } = await made();
    age(dir);
    mkdirSync(join(dir, "videos"));
    for (const inside of [one, join(dir, "videos"), join(dir, "not there")]) await tidy(inside);
    expect(holds(dir, GONE)).toBe(true);
  });

  test("where git keeps its files behind a link", async () => {
    const { dir } = await made();
    age(dir);
    const [objects, moved] = [join(dir, ".git", "objects"), join(temp(), "objects")];
    renameSync(objects, moved);
    symlinkSync(moved, objects, "junction");
    await tidy(dir);
    expect(holds(dir, GONE)).toBe(true);
  });

  test("while an open that stopped part way holds the threads aside", async () => {
    const { dir } = await made();
    age(dir);
    const [listed, aside] = ["worktrees", "mockingbird-worktrees-aside"].map((n) =>
      join(dir, ".git", n),
    ) as [string, string];
    renameSync(listed, aside);
    await tidy(dir);
    renameSync(aside, listed);
    expect([GONE, STAGED, AWAY].map((t) => holds(dir, t))).toEqual([true, true, true]);
  });

  const id = idOf(json({}));
  test.each([
    ["emptied a thread's branch", "refs/heads/one", ""],
    ["emptied the project's own", "refs/heads/main", ""],
    ["garbled what's about to be saved", "worktrees/one/index", "not an index at all"],
    // git itself would clear past this one
    ["lost a saved file", `objects/${id.slice(0, 2)}/${id.slice(2)}`, undefined],
  ])("when a power cut %s", async (_, file, left) => {
    const { dir } = await made();
    age(dir);
    const path = join(dir, ".git", file);
    if (left === undefined) rmSync(path);
    else writeFileSync(path, left);
    await tidy(dir);
    expect([GONE, STAGED].map((t) => holds(dir, t))).toEqual([true, true]);
    expect(log).toHaveBeenCalled();
    expect(readFileSync(join(dir, ".git", "mockingbird-tidy"), "utf8")).not.toContain("Infinity");
  });

  test("on a disk whose clock is hours behind, which makes what was saved just now look old", async () => {
    const { dir } = await made();
    age(dir);
    setSystemTime(new Date(now() + 2 * 3_600_000));
    try {
      await tidy(dir);
    } finally {
      setSystemTime();
    }
    expect(holds(dir, GONE)).toBe(true);
    expect(log.mock.calls.join()).toContain("disk is off");
    await tidy(dir);
    expect(holds(dir, GONE)).toBe(false);
  });

  test("to a thread whose branch was deleted some other way", async () => {
    const { dir, one } = await made();
    const was = versions(one).map((v) => v.id);
    raw(dir, "update-ref", "-d", "refs/heads/one");
    age(dir);
    await tidy(dir);
    raw(dir, "update-ref", "refs/heads/one", was[0] ?? "");
    expect(versions(one).map((v) => v.id)).toEqual(was);
    expect(raw(one, "show", ":project.json")).toBe(STAGED);
  });
});

describe.skipIf(process.platform === "win32")("with git ended part way", () => {
  /**
   * A git whose run number `at` is ended by the system: before it does anything, `ms` into it, or
   * once it's done but before it can say so. `at` 0 is the ones with `what` in them. Another `how`
   * is what to do instead.
   */
  function ended(at: number, how: string | number, what = "\u0001") {
    const bin = temp();
    const [n, hit] = [join(bin, "n"), join(bin, "hit")];
    const git = `"${Bun.which("git")}" "$@"`;
    const end =
      how === "before"
        ? "kill -9 $$"
        : how === "after"
          ? `${git}; kill -9 $$`
          : typeof how === "number"
            ? `${git} & sleep ${how / 1000}; kill -9 $!; kill -9 $$`
            : how;
    writeFileSync(
      join(bin, "git"),
      `#!/bin/sh\nn=$(($(cat "${n}" 2>/dev/null || echo 0)+1)); echo $n > "${n}"
now() { echo "$*" > "${hit}"; }
case "$*" in *"${what}"*) now "$@"; ${end};; esac
[ $n = ${at} ] && { now "$@"; ${end}; }\nexec ${git}\n`,
      { mode: 0o755 },
    );
    const path = process.env.PATH;
    process.env.PATH = `${bin}:${path}`;
    return {
      /** What was ended, if anything was. */
      hit: () => existsSync(hit) && readFileSync(hit, "utf8"),
      [Symbol.dispose]() {
        process.env.PATH = path;
      },
    };
  }

  for (const [packed, how] of [
    [false, "before"],
    [true, "after"],
    [true, 10],
  ] as const) {
    const when = typeof how === "number" ? `${how} ms into it` : `${how} it`;
    test(`whichever run it is, ${when}, nothing is lost and the next finishes (${packed ? "packed" : "loose"})`, async () => {
      const { dir, whole, sound } = await made(packed);
      const later = an(2);
      const seen: string[] = [];
      try {
        for (let at = 1; ; at++) {
          rmSync(join(dir, ".git", "mockingbird-tidy"), { force: true });
          leftIn(dir, packed);
          let hit: string | false;
          {
            using git = ended(at, how);
            await tidy(dir).catch(() => {}); // it couldn't say whether this is a project
            hit = git.hit();
          }
          sound();
          if (!hit) break;
          seen.push(hit);
          age(dir); // an hour or more later
          later.mockReturnValue(Date.now() + 2 * 3_600_000);
          expect([hit, holds(dir, GONE) && !tidyDue(dir)]).toEqual([hit, false]);
          await tidy(dir);
          expect([hit, holds(dir, GONE)]).toEqual([hit, false]);
        }
      } finally {
        later.mockRestore();
      }
      whole();
      for (const run of ["--show-toplevel", "fsck", "count-objects", "repack", "prune"]) {
        // Only what's in a pack has it written again.
        const had = packed || !["count-objects", "repack"].includes(run);
        expect([run, seen.some((s) => s.includes(run))]).toEqual([run, had]);
      }
    }, 60_000);
  }

  test("packing drops nothing by itself: a thread may be taking an old file up again", async () => {
    const { dir } = await made(true);
    age(dir);
    using _ = ended(0, "before", " prune ");
    await tidy(dir);
    expect(holds(dir, GONE)).toBe(true);
  });

  test("a thread deleted meanwhile isn't taken for tidied", async () => {
    const { dir } = await made();
    age(dir);
    const file = join(dir, ".git", "mockingbird-tidy");
    rmSync(file);
    const due = `${Date.now() + 3_600_000}`;
    using _ = ended(0, `echo ${due} > "${file}"; exec "${Bun.which("git")}" "$@"`, " prune ");
    await tidy(dir);
    expect(readFileSync(file, "utf8").trim()).toBe(due);
  });
});

const count = (dir: string, what: string) =>
  Number(new RegExp(`^${what}: (\\d+)$`, "m").exec(raw(dir, "count-objects", "-v"))?.[1]);

test("what stays takes no more room than it did", async () => {
  const dir = join(temp(), "Film");
  mkdirSync(dir);
  initProject(dir);
  const words = (v: number) =>
    Array.from({ length: 5000 }, (_, i) => ({ word: "again", start: i * 0.31 + v, end: i * v }));
  for (const v of [1, 2, 3]) {
    writeFileSync(join(dir, "project.json"), json({ words: words(v) }));
    writeFileSync(join(dir, "captions.srt"), JSON.stringify(words(v), null, 1));
    saveNow(dir);
  }
  leftIn(dir, true);
  const before = count(dir, "size-pack");
  await tidy(dir);
  expect([holds(dir, GONE), count(dir, "count"), count(dir, "packs")]).toEqual([false, 0, 1]);
  expect(count(dir, "size-pack")).toBeLessThanOrEqual(before);
});

test("nothing is written again where nothing was let go, nor packed for what's in no pack", async () => {
  const { dir, one } = await made();
  await tidy(dir);
  age(dir);
  const files = () => readdirSync(join(dir, ".git", "objects"), { recursive: true }).sort();
  const later = an(2);
  try {
    await tidy(dir); // the deleted thread's go one by one
    expect([holds(dir, GONE), count(dir, "packs")]).toEqual([false, 0]);
    const had = files();
    rmSync(join(dir, ".git", "mockingbird-tidy"));
    rmSync(join(dir, ".git", "mockingbird-tidy-how"));
    expect(tidyDue(dir)).toBe(true);
    await tidy(dir);
    expect(files()).toEqual(had);
    expect(existsSync(join(dir, ".git", "mockingbird-tidy-how"))).toBe(false); // it had no use for it
    expect(tidyDue(dir)).toBe(false);
  } finally {
    later.mockRestore();
  }
  expect(versions(one).length).toBe(2);
});

test("thousands of files are packed by a tidy, and never by git itself after a save", async () => {
  const { dir, one } = await made();
  await tidy(dir);
  // git goes by how many ids begin with 17: as many as 6,900 files have.
  const texts = [];
  for (let n = 0; texts.length < 28; n++) if (idOf(`${n}`).startsWith("17")) texts.push(`${n}`);
  for (const text of texts) writeFileSync(join(dir, `${text}.txt`), text);
  raw(dir, "add", "-f", "--", ...texts.map((t) => `${t}.txt`));
  raw(dir, "-c", "gc.auto=0", "commit", "-q", "--no-verify", "-m", "many");
  // Were git to do it, it would be done when the save is.
  for (const key of ["gc.autoDetach", "maintenance.autoDetach"]) raw(dir, "config", key, "false");
  writeFileSync(join(dir, "project.json"), json({ note: "one more" }));
  saveNow(dir);
  expect(count(dir, "packs")).toBe(0);
  expect(tidyDue(dir)).toBe(true);
  await tidy(dir);
  expect([count(dir, "packs"), tidyDue(dir)]).toEqual([1, false]);
  expect(versions(one).length).toBe(2);
  expect([GONE, STAGED, AWAY].map((t) => holds(dir, t))).toEqual([true, true, true]); // all young
  expect(raw(dir, "show", `HEAD:${texts[0]}.txt`)).toBe(texts[0] as string);
  expect(raw(dir, "fsck", "--no-dangling")).toBe("");
});
