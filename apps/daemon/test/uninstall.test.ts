import { describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openStore } from "@mockingbird/store";
import { type UninstallDeps, uninstall } from "../src/uninstall.ts";
import { clonePristine } from "../src/uninstall-clone.ts";

/** Real git, with an identity so test commits work anywhere. */
const git = (args: string[]) => {
  const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...args], {
    stderr: "ignore",
  });
  return r.exitCode === 0 ? r.stdout.toString().trim() : undefined;
};

/** A clone of a local origin, as the installer leaves it: everything pushed. */
function cloneAt(dir: string): string {
  const origin = `${dir}-origin.git`;
  git(["init", "-q", "--bare", "-b", "main", origin]);
  git(["clone", "-q", origin, dir]);
  writeFileSync(join(dir, ".gitignore"), "node_modules/\n.env\ndist/\ndist.new/\n.DS_Store\n");
  mkdirSync(join(dir, "apps", "web"), { recursive: true });
  writeFileSync(join(dir, "apps", "web", "package.json"), "{}");
  git(["-C", dir, "add", "."]);
  git(["-C", dir, "commit", "-q", "-m", "release"]);
  git(["-C", dir, "push", "-q", "origin", "main"]);
  mkdirSync(join(dir, "node_modules"));
  return dir;
}

const PROFILE =
  'alias ll="ls -l"\n\n# Added by the mockingbird installer\nexport PATH="$HOME/.local/bin:$PATH"\n';

/** A Mac after the curl install, inside a temp folder, and deps that record what they're asked. */
function installed({
  root,
  answer = () => "y",
}: {
  root?: string;
  answer?: (question: string) => string | null;
} = {}) {
  const home = mkdtempSync(join(tmpdir(), "mockingbird-uninstall-"));
  const mb = join(home, ".mockingbird");
  // Only ever a throwaway folder: nothing here may reach the real home.
  expect(home.startsWith(tmpdir())).toBe(true);
  mkdirSync(join(mb, "models"), { recursive: true });
  const store = openStore(join(mb, "data.db"));
  store.addTerms([{ term: "Catppuccin", heard: "cat puck" }]);
  store.close();
  const clone = cloneAt(join(home, "mockingbird"));
  mkdirSync(join(home, ".local", "bin"), { recursive: true });
  writeFileSync(
    join(home, ".local", "bin", "mockingbird"),
    "#!/bin/sh\n# Written by scripts/install.sh. Re-run it after moving the clone.\n",
  );
  writeFileSync(join(home, ".zshrc"), PROFILE);
  const calls: string[] = [];
  const logged: string[] = [];
  const deps: UninstallDeps = {
    home,
    mockingbirdHome: mb,
    root: root ?? clone,
    platform: "darwin",
    ask: (question) => {
      calls.push(`ask ${question}`);
      return answer(question);
    },
    log: (m) => logged.push(m),
    retire: () => {
      calls.push("retire");
      return [];
    },
    git,
    unpath: (folders) => !!calls.push(`unpath ${folders}`),
  };
  return { home, mb, clone, deps, calls, logged };
}

describe("uninstall", () => {
  test("a no removes nothing and stops nothing", async () => {
    const m = installed({ answer: () => null });
    expect(await uninstall([], m.deps)).toBe(0);
    expect(m.calls).toEqual(["ask Remove all of this? [y/N]"]);
    for (const p of [m.mb, m.clone]) expect(existsSync(p)).toBe(true);
    expect(m.logged.at(-1)).toBe("Nothing was removed.");
  });

  test("removes everything the curl install put there, keeping the user's words", async () => {
    const m = installed();
    expect(await uninstall([], m.deps)).toBe(0);
    for (const p of [m.mb, m.clone, join(m.home, ".local", "bin", "mockingbird")]) {
      expect(existsSync(p)).toBe(false);
    }
    expect(readFileSync(join(m.home, ".zshrc"), "utf8")).toBe('alias ll="ls -l"\n\n');
    expect(readFileSync(join(m.home, "mockingbird-dictionary.txt"), "utf8")).toBe(
      "cat puck => Catppuccin\n",
    );
    expect(m.calls).toContain("retire");
  });

  test("the PATH lines go from a profile, twice too, and no other byte changes", async () => {
    const m = installed();
    const lines = '\n# Added by the mockingbird installer\nexport PATH="$HOME/.local/bin:$PATH"\n';
    // An é in Latin-1, which isn't UTF-8.
    const before = Buffer.from([...Buffer.from("# caf"), 0xe9, 0x0a]);
    const after = Buffer.from([0xff, 0x0d, 0x0a]);
    const file = Buffer.concat([before, Buffer.from(lines), Buffer.from(lines), after]);
    writeFileSync(join(m.home, ".zshrc"), file);
    expect(await uninstall(["--yes"], m.deps)).toBe(0);
    expect(readFileSync(join(m.home, ".zshrc")).toString("hex")).toBe(
      Buffer.concat([before, Buffer.from("\n\n"), after]).toString("hex"),
    );
  });

  /** Every file and link under `dir`, with what's in it. */
  const all = (dir: string): string[] =>
    readdirSync(dir)
      .sort()
      .flatMap((name) => {
        const path = join(dir, name);
        const s = lstatSync(path);
        if (s.isSymbolicLink()) return [`${path} -> ${readlinkSync(path)}`];
        return s.isDirectory() ? all(path) : [`${path} ${readFileSync(path, "base64")}`];
      });

  test.each([
    ["inside the user's folder", false],
    ["on another path", true],
  ])("a home of the user's own, %s, is left as it is (#875)", async (_where, away) => {
    const m = installed();
    const drive = away ? mkdtempSync(join(tmpdir(), "mockingbird-drive-")) : join(m.home, "SSD");
    const models = mkdtempSync(join(tmpdir(), "mockingbird-models-"));
    writeFileSync(join(models, "ggml-mine.bin"), "weights");
    const put = (name: string) => {
      mkdirSync(join(drive, name, ".."), { recursive: true });
      writeFileSync(join(drive, name), name);
    };
    for (const name of [
      "footage/wedding.mov",
      "cache/segments/theirs.mp4",
      "recordings/take.m4a",
      "recordings/take.wav",
      "dictionary.txt",
      "data.db",
    ]) {
      put(name);
    }
    symlinkSync(models, join(drive, "models"), "junction");
    const before = [all(drive), all(models)];
    expect(await uninstall(["--yes"], { ...m.deps, mockingbirdHome: drive })).toBe(0);
    expect([all(drive), all(models)]).toEqual(before);
    for (const p of [m.clone, join(m.home, ".local", "bin", "mockingbird")]) {
      expect(existsSync(p)).toBe(false);
    }
    expect(m.logged.join("\n")).toMatch(/\(\d+ KB\) was left as it is/);
    expect(m.calls.some((c) => c.includes("recordings"))).toBe(false);
  });

  test("--yes asks nothing, and leaves a Homebrew or edited clone alone", async () => {
    const brew = installed({ root: "/opt/homebrew/Cellar/mockingbird/0.2.0/libexec" });
    expect(await uninstall(["--yes"], brew.deps)).toBe(0);
    expect(brew.calls.some((c) => c.startsWith("ask"))).toBe(false);
    expect(existsSync(join(brew.home, "mockingbird-dictionary.txt"))).toBe(true);
    expect(brew.logged.join("\n")).toContain("brew uninstall mockingbird");

    const edited = installed();
    writeFileSync(join(edited.clone, "notes.md"), "mine");
    await uninstall(["--yes"], edited.deps);
    expect(existsSync(edited.clone)).toBe(true);
    expect(existsSync(edited.mb)).toBe(false);
    expect(edited.logged.join("\n")).toContain("was left alone");
  });
});

describe("clonePristine", () => {
  const fresh = () => cloneAt(join(mkdtempSync(join(tmpdir(), "mockingbird-clone-")), "c"));

  test("an installer's clone, node_modules and all, is pristine", () => {
    expect(clonePristine(fresh(), git)).toBe(true);
    // What opening the workspace once builds, and what Finder leaves (#933).
    const opened = fresh();
    for (const made of ["apps/web/dist", "apps/web/dist.new"]) {
      mkdirSync(join(opened, made), { recursive: true });
      writeFileSync(join(opened, made, "index.html"), "page");
    }
    writeFileSync(join(opened, ".DS_Store"), "");
    expect(clonePristine(opened, git)).toBe(true);
  });

  // Real git, which is slow on Windows runners: over 5 s once.
  test("the user's git settings can't hide their work, and neither can a tag or a worktree", () => {
    const mine = (dir: string) => writeFileSync(join(dir, "notes.md"), "mine");
    const commit = (dir: string) => {
      mine(dir);
      git(["-C", dir, "add", "notes.md"]);
      git(["-C", dir, "commit", "-q", "-m", "mine"]);
    };
    const cases: Record<string, (dir: string) => void> = {
      "status.showUntrackedFiles": (dir) => {
        git(["-C", dir, "config", "status.showUntrackedFiles", "no"]);
        mine(dir);
      },
      "core.excludesFile": (dir) => {
        writeFileSync(join(dir, ".git", "mine"), "*.md\n");
        git(["-C", dir, "config", "core.excludesFile", join(dir, ".git", "mine")]);
        mine(dir);
      },
      "assume-unchanged": (dir) => {
        git(["-C", dir, "update-index", "--assume-unchanged", "apps/web/package.json"]);
        writeFileSync(join(dir, "apps", "web", "package.json"), "mine");
      },
      "a local tag": (dir) => {
        git(["-C", dir, "checkout", "-q", "--detach"]);
        commit(dir);
        git(["-C", dir, "tag", "mine"]);
        git(["-C", dir, "checkout", "-q", "main"]);
      },
      "a detached worktree": (dir) => {
        git(["-C", dir, "worktree", "add", "-q", "--detach", `${dir}-tree`]);
        commit(`${dir}-tree`);
      },
    };
    for (const [how, change] of Object.entries(cases)) {
      const dir = fresh();
      change(dir);
      expect({ how, pristine: clonePristine(dir, git) }).toEqual({ how, pristine: false });
    }
    // A release or staging build no branch has any more is still ours.
    const old = fresh();
    commit(old);
    for (const tag of ["v0.4.2", "staging-0a1b"]) git(["-C", old, "tag", tag]);
    git(["-C", old, "checkout", "-q", "v0.4.2"]);
    git(["-C", old, "branch", "-q", "-D", "main"]);
    expect(clonePristine(old, git)).toBe(true);
  }, 30_000);

  // Real git, slow on Windows as below.
  test("ignored files, a local commit or a stash are the user's work", () => {
    const ignored = fresh();
    writeFileSync(join(ignored, ".env"), "SECRET=1");
    expect(clonePristine(ignored, git)).toBe(false);

    const committed = fresh();
    writeFileSync(join(committed, "a.txt"), "a");
    git(["-C", committed, "add", "a.txt"]);
    git(["-C", committed, "commit", "-q", "-m", "mine"]);
    expect(clonePristine(committed, git)).toBe(false);

    const stashed = fresh();
    writeFileSync(join(stashed, ".gitignore"), "changed\n");
    git(["-C", stashed, "stash", "-q"]);
    expect(clonePristine(stashed, git)).toBe(false);

    expect(clonePristine("/nonexistent", git)).toBe(false);
  }, 20_000);
});

describe("uninstall stops before losing anything", () => {
  test("the colour notes are copied out beside the dictionary's words, and stay if they can't be", async () => {
    const noted = (answer?: (q: string) => string) => {
      const m = installed({ answer });
      const store = openStore(join(m.mb, "data.db"));
      store.keepColourNote({ said: "blue indoors", confirmed: true });
      store.close();
      return m;
    };
    const m = noted();
    expect(await uninstall([], m.deps)).toBe(0);
    expect(existsSync(m.mb)).toBe(false);
    expect(readFileSync(join(m.home, "mockingbird-dictionary.txt"), "utf8")).toContain("cat puck");
    expect(readFileSync(join(m.home, "mockingbird-color-notes.txt"), "utf8")).toMatch(
      /^1 \d{4}-\d\d-\d\d the user said: "blue indoors"\n$/,
    );
    // The folder is gone by the time the question is answered, so nothing can be written there.
    const full = noted();
    full.deps.home = join(full.home, "home");
    symlinkSync(full.home, full.deps.home, "junction");
    const { ask } = full.deps;
    full.deps.ask = (q) => {
      if (q.includes("colour notes")) unlinkSync(full.deps.home as string);
      return ask(q);
    };
    expect(await uninstall([], full.deps)).toBe(1);
    expect(full.logged.at(-1)).toContain("colour notes couldn't be copied out, so nothing was");
    expect(existsSync(join(full.mb, "data.db"))).toBe(true);
  });

  test("a dictionary that can't be read stops it before anything goes", async () => {
    const m = installed();
    writeFileSync(join(m.mb, "data.db"), "not a database");
    expect(await uninstall(["--yes"], m.deps)).toBe(1);
    expect(existsSync(join(m.mb, "data.db"))).toBe(true);
    expect(m.calls).not.toContain("retire");
  });

  test("a Fn setting that couldn't be given back stops it, keeping the backup", async () => {
    const m = installed();
    // What retireDictation leaves when `defaults write` fails.
    writeFileSync(join(m.mb, "fn-key.json"), '{"kind":"taken","value":2}');
    expect(await uninstall(["--yes"], m.deps)).toBe(1);
    expect(existsSync(join(m.mb, "fn-key.json"))).toBe(true);
    expect(m.logged.join("\n")).toContain("Fn couldn't be given back");
  });

  test("an old agent that can't be removed stops it", async () => {
    const m = installed();
    m.deps.retire = () => {
      throw new Error("EACCES");
    };
    expect(await uninstall(["--yes"], m.deps)).toBe(1);
    expect(existsSync(m.mb)).toBe(true);
    expect(m.logged.join("\n")).toContain("couldn't be removed, so nothing else was");
  });

  test("a dictionary.txt that can't be imported stops it too", async () => {
    const m = installed();
    // A folder by that name: it can't be read as text.
    mkdirSync(join(m.mb, "dictionary.txt"));
    expect(await uninstall(["--yes"], m.deps)).toBe(1);
    expect(existsSync(join(m.mb, "dictionary.txt"))).toBe(true);
    expect(m.calls).not.toContain("retire");
  });

  test("keeps words not imported yet, and never overwrites an earlier copy", async () => {
    const m = installed();
    writeFileSync(join(m.mb, "dictionary.txt"), "Nirjhar\n");
    writeFileSync(join(m.home, "mockingbird-dictionary.txt"), "from last time\n");
    await uninstall(["--yes"], m.deps);
    expect(readFileSync(join(m.home, "mockingbird-dictionary.txt"), "utf8")).toBe(
      "from last time\n",
    );
    expect(readFileSync(join(m.home, "mockingbird-dictionary-2.txt"), "utf8")).toBe(
      "cat puck => Catppuccin\nNirjhar\n",
    );
  });

  test("a dictionary copy's name taken by a link to nowhere is left, and the next one used", async () => {
    const m = installed();
    symlinkSync(join(m.home, "gone"), join(m.home, "mockingbird-dictionary.txt"), "junction");
    expect(await uninstall(["--yes"], m.deps)).toBe(0);
    expect(readFileSync(join(m.home, "mockingbird-dictionary-2.txt"), "utf8")).toBe(
      "cat puck => Catppuccin\n",
    );
  });

  // A folder that can't be written to keeps what's in it; root and Windows would remove it anyway.
  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "if the data folder can't go, the command and code stay to run it again",
    async () => {
      const m = installed();
      writeFileSync(join(m.mb, "models", "ggml-tiny.bin.part"), "x");
      chmodSync(join(m.mb, "models"), 0o500);
      try {
        expect(await uninstall(["--yes"], m.deps)).toBe(1);
      } finally {
        chmodSync(join(m.mb, "models"), 0o700);
      }
      expect(existsSync(m.clone)).toBe(true);
      expect(existsSync(join(m.home, ".local", "bin", "mockingbird"))).toBe(true);
      expect(m.logged.join("\n")).toContain("so you can run this again");
    },
  );
});
