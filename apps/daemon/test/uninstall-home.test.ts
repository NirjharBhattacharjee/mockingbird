// What `mockingbird uninstall` may delete, and what it keeps (#855 #877 #878 #933).
// Every home here is a throwaway one: never run uninstall on a real one.
import { describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { openStore, openWorkspace } from "@mockingbird/store";
import { isPinned, sampleOf, sha256Of } from "../src/install/download.ts";
import { type UninstallDeps, uninstall } from "../src/uninstall.ts";
import { tooBig } from "../src/uninstall-home.ts";
import { removeFromPath } from "../src/uninstall-path.ts";

const temp = (what: string) => mkdtempSync(join(tmpdir(), `mockingbird-${what}-`));
const put = (path: string, text = "x") => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};

/** Finished models the engine picks by itself, known by what's in them. */
const MODELS = ["models/ggml-large-v3-q5_0.bin", "models/silero_vad.onnx"];
/** What the engine fetches or makes again. */
const OURS = [
  ...MODELS,
  "models/modnet.onnx.07c308cf0fc7.part",
  "bin/chrome-headless-shell-1.2.3/chrome",
  "bin/bun-1.4.2/bun",
  "cache/segments/a.mp4",
  "cache/waves/a.wave",
  "cache/words/a.json",
  "fonts/Anton-Regular.ttf",
  "fonts/licences/anton.txt",
  "logs/install-models.log",
  "luts-pending/match-0123456789ab.cube",
  "turns/turn-0.lock",
  "turns/turn-0f8b1c2d-3e4f-4a5b-8c6d-7e8f90a1b2c3.lock",
  ".DS_Store",
];
/** The user's own work. */
const THEIRS = [
  "uploads/abc/footage.mp4",
  "threads/p/t/videos/v/project-render-1.mp4",
  "fonts/user/My.ttf",
  "luts/mine.cube",
  "recordings/2026-10-15-1430.m4a",
  "calibration/1.wav",
  "models/ggml-my-own.bin",
  // An official name, which anybody can give a model of their own.
  "models/ggml-medium.bin",
];
/** Files nobody thought of. */
const UNKNOWN = ["taxes.pdf", "cache/new-cache/a", "bin/my-tool", "fonts/Mine.ttf"];

/** A used install in a throwaway home, and deps that touch nothing outside it. */
function used(answer: (question: string) => string | null = () => "y") {
  const home = temp("uninstall");
  const mb = join(home, ".mockingbird");
  const root = join(home, "mockingbird");
  const shim = join(home, ".local", "bin", "mockingbird");
  for (const f of [...OURS, ...THEIRS, ...UNKNOWN]) put(join(mb, f));
  put(join(root, "package.json"));
  put(shim, "#!/bin/sh\n# Written by scripts/install.sh.\n");
  const store = openStore(join(mb, "data.db"));
  store.addTerms([{ term: "Catppuccin" }]);
  store.close();
  const ws = openWorkspace(join(mb, "workspace.db"));
  ws.addThread({
    id: "t",
    projectId: "p",
    name: "t",
    dir: join(mb, "threads", "p", "t"),
    title: "A talk",
    agent: "claude",
  });
  ws.close();
  const logged: string[] = [];
  const unpathed: string[] = [];
  const deps: UninstallDeps = {
    home,
    mockingbirdHome: mb,
    root,
    platform: "darwin",
    ask: answer,
    log: (m) => logged.push(m),
    retire: () => [],
    // A pristine clone, as far as uninstall can tell.
    git: () => "",
    unpath: (folders) => !!unpathed.push(...folders),
    // By name here: the real ones are up to 1 GB.
    fetched: (path) => MODELS.includes(`models/${basename(path)}`),
  };
  const there = (files: string[]) => files.filter((f) => existsSync(join(mb, f)));
  return { home, mb, root, shim, deps, there, unpathed, said: () => logged.join("\n") };
}

const locked = process.platform === "win32" || process.getuid?.() === 0;

describe("the user's work", () => {
  test.each<[string, string[], (q: string) => string | null]>([
    ["--yes", ["--yes"], () => "n"],
    ["just Enter", [], (q) => (q.startsWith("Remove") ? "y" : "")],
    ["a stdin that closes", [], (q) => (q.startsWith("Remove") ? "y" : null)],
    ["an answer that isn't one", [], (q) => (q.startsWith("Remove") ? "y" : "nevermind")],
  ])("stays where it is and is named, with %s (#855)", async (_how, args, answer) => {
    const m = used(answer);
    expect(await uninstall(args, m.deps)).toBe(0);
    expect(m.there(OURS)).toEqual([]);
    expect(m.there([...THEIRS, ...UNKNOWN])).toEqual([...THEIRS, ...UNKNOWN]);
    expect(existsSync(join(m.mb, "data.db"))).toBe(false);
    expect(readFileSync(join(m.home, "mockingbird-dictionary.txt"), "utf8")).toBe("Catppuccin\n");
    const ws = openWorkspace(join(m.mb, "workspace.db"));
    expect(ws.threads().length).toBe(1);
    ws.close();
    // The command and the code still go.
    for (const p of [m.root, m.shim]) expect(existsSync(p)).toBe(false);
    const left = m.said().split("uninstalled. Left on this computer:")[1] ?? "";
    for (const what of [
      /1 conversation: .*workspace\.db \(\d+ KB\)/,
      /1 thread, with its edit and renders: .*threads \(1 KB\)/,
      /1 uploaded file: /,
      /1 font of yours: /,
      /1 LUT of yours: /,
      /1 recording: /,
      /a speech model you added: .*ggml-my-own\.bin.*\n {4}Delete it by hand if you don't want it\./,
      /a speech model you added: .*ggml-medium\.bin.*\n {4}Delete it by hand if you don't want it\./,
      /not mockingbird's: .*taxes\.pdf/,
      /not mockingbird's: .*new-cache/,
    ]) {
      expect(left).toMatch(what);
    }
  });

  test("in projects elsewhere is named and stays, even when the list of them goes (#1362)", async () => {
    const m = used((q) => (q.startsWith("Keep your own work") ? "n" : "y"));
    // The native one, as a project's folder is kept: Windows' temp folder has a short name too.
    const at = (name: string) => join(realpathSync.native(m.home), name);
    const [film, old, gone] = [at("Film"), at("Old"), at("Gone")] as const;
    const ws = openWorkspace(join(m.mb, "workspace.db"));
    for (const dir of [film, old, gone]) ws.addProject({ id: dir, name: "a", dir });
    ws.archiveProject(old, true);
    ws.close();
    for (const dir of [film, old]) put(join(dir, "footage", "a.mov"));
    expect(await uninstall([], m.deps)).toBe(0);
    expect(existsSync(join(m.mb, "workspace.db"))).toBe(false);
    for (const dir of [film, old]) expect(existsSync(join(dir, "footage", "a.mov"))).toBe(true);
    const left = m.said().split("uninstalled. Left on this computer:")[1] ?? "";
    for (const dir of [film, old]) expect(left).toContain(`\n    ${dir}`);
    expect(left).not.toContain(gone);
  });

  test("goes on a clear no to keeping it, and what isn't mockingbird's still stays", async () => {
    const m = used((q) => (q.startsWith("Keep your own work") ? "n" : "y"));
    const footage = temp("footage");
    put(join(footage, "wedding.mov"));
    symlinkSync(footage, join(m.mb, "threads", "p", "t", "footage"), "junction");
    expect(await uninstall([], m.deps)).toBe(0);
    expect(m.there(THEIRS)).toEqual([]);
    expect(existsSync(join(m.mb, "workspace.db"))).toBe(false);
    expect(m.there(UNKNOWN)).toEqual(UNKNOWN);
    expect(existsSync(join(footage, "wedding.mov"))).toBe(true);
  });

  test("a home with none of it goes whole", async () => {
    const m = used();
    for (const f of [...THEIRS, ...UNKNOWN]) rmSync(join(m.mb, f));
    for (const f of ["", "-wal", "-shm"]) rmSync(join(m.mb, `workspace.db${f}`), { force: true });
    for (const f of ["threads", "uploads", "cache/new-cache"])
      rmSync(join(m.mb, f), { recursive: true });
    mkdirSync(join(m.mb, "uploads"));
    expect(await uninstall(["--yes"], m.deps)).toBe(0);
    expect(existsSync(m.mb)).toBe(false);
  });

  test("a project inside the home stays, even in a folder that would go", async () => {
    const m = used((q) => (q.startsWith("Keep your own work") ? "n" : "y"));
    const ws = openWorkspace(join(m.mb, "workspace.db"));
    for (const [id, dir] of [
      ["a", "cache/words/film"],
      ["b", "uploads/film"],
    ] as const) {
      put(join(m.mb, dir, "videos", "v", "project.json"));
      ws.addProject({ id, name: id, dir: realpathSync(join(m.mb, dir)) });
    }
    ws.archiveProject("b", true);
    ws.close();
    expect(await uninstall([], m.deps)).toBe(0);
    for (const dir of ["cache/words/film", "uploads/film"])
      expect(existsSync(join(m.mb, dir, "videos", "v", "project.json"))).toBe(true);
    expect(m.said()).toMatch(/a project: .*words/);
  });

  test("with workspace.db unreadable, a folder that holds a project still stays", async () => {
    const m = used((q) => (q.startsWith("Keep your own work") ? "n" : "y"));
    writeFileSync(join(m.mb, "workspace.db"), "not a database");
    const film = "cache/words/film/videos/v/project.json";
    put(join(m.mb, film));
    // A thread holds the same, and is the user's own work, which they said to delete.
    put(join(m.mb, "threads/p/t/videos/v/project.json"));
    expect(await uninstall([], m.deps)).toBe(0);
    expect(m.there([film, "threads"])).toEqual([film]);
  });

  test("a workspace with nothing in it isn't listed as the user's work", async () => {
    const m = used();
    const ws = openWorkspace(join(m.mb, "workspace.db"));
    ws.deleteThread("t");
    ws.close();
    expect(await uninstall(["--yes"], m.deps)).toBe(0);
    expect(m.said()).not.toContain("conversation");
    expect(existsSync(join(m.mb, "workspace.db"))).toBe(false);
  });

  test("a model is the engine's by what's in it, not by its name and size", async () => {
    const file = join(temp("models"), "ggml-large-v3-q5_0.bin");
    const weights = Buffer.alloc(3_000_000, 7);
    writeFileSync(file, weights);
    const pin = { name: "", file: basename(file), url: "", sha256: "", bytes: weights.length };
    const big = { ...pin, sample: sampleOf(file) };
    const small = { ...pin, sha256: await sha256Of(file) };
    for (const p of [big, small]) expect(isPinned(file, [p])).toBe(true);
    expect(isPinned(file)).toBe(false);
    // Tuned: as long, and other numbers.
    writeFileSync(file, weights.fill(8, 1_000_000, 2_000_000));
    for (const p of [big, small]) expect(isPinned(file, [p])).toBe(false);
  });

  test.skipIf(locked)(
    "a folder that can't be read is kept and named, and the rest goes",
    async () => {
      const m = used();
      for (const name of ["logs", "recordings"]) chmodSync(join(m.mb, name), 0);
      try {
        expect(await uninstall(["--yes"], m.deps)).toBe(0);
      } finally {
        for (const name of ["logs", "recordings"]) chmodSync(join(m.mb, name), 0o700);
      }
      const kept = ["logs/install-models.log", "recordings/2026-10-15-1430.m4a"];
      expect(m.there(kept)).toEqual(kept);
      expect(m.there(MODELS)).toEqual([]);
      const left = m.said().split("Left on this computer:")[1] ?? "";
      const hand = String.raw`\n {4}Delete it by hand if you don't want it\.\n`;
      expect(left).toMatch(new RegExp(`a folder that can't be read: .*logs${hand}`));
      expect(left).toMatch(
        new RegExp(`recordings, in a folder that can't be read: .*recordings${hand}`),
      );
    },
  );

  test.skipIf(locked)("a shell file that can't be read stops it, and says what to do", async () => {
    const m = used();
    put(join(m.home, ".zshrc"));
    chmodSync(join(m.home, ".zshrc"), 0);
    expect(await uninstall(["--yes"], m.deps)).toBe(1);
    expect(m.there([...OURS, ...THEIRS])).toEqual([...OURS, ...THEIRS]);
    expect(m.said()).toMatch(/nothing was removed: .*\.zshrc.*permission to read it/);
  });

  test("a home that's a whole drive, or holds the user's folder, isn't added up", () => {
    const home = temp("home");
    const mine = join(home, "SSD");
    mkdirSync(mine);
    expect(tooBig("/", home)).toBe(true);
    expect(tooBig(realpathSync(home), home)).toBe(true);
    expect(tooBig(realpathSync(mine), home)).toBe(false);
  });

  test.skipIf(locked)("a dictionary that can't be copied out stops it", async () => {
    const m = used();
    chmodSync(m.home, 0o500);
    try {
      expect(await uninstall(["--yes"], m.deps)).toBe(1);
    } finally {
      chmodSync(m.home, 0o700);
    }
    expect(m.there([...OURS, ...THEIRS, "data.db"])).toEqual([...OURS, ...THEIRS, "data.db"]);
    for (const p of [m.root, m.shim]) expect(existsSync(p)).toBe(true);
    expect(m.said()).toContain("couldn't be copied out, so nothing was removed");
  });
});

describe("links", () => {
  test("a folder or model that's a link stays, with what's behind it", async () => {
    const m = used((q) => (q.startsWith("Keep your own work") ? "n" : "y"));
    const drive = temp("drive");
    for (const name of ["cache", "uploads"]) {
      renameSync(join(m.mb, name), join(drive, name));
      symlinkSync(join(drive, name), join(m.mb, name), "junction");
    }
    renameSync(join(m.mb, "bin/chrome-headless-shell-1.2.3"), join(drive, "chrome"));
    symlinkSync(join(drive, "chrome"), join(m.mb, "bin/chrome-headless-shell-1.2.3"), "junction");
    expect(await uninstall([], m.deps)).toBe(0);
    const kept = ["cache/segments/a.mp4", "uploads/abc/footage.mp4"];
    for (const f of [...kept, "chrome/chrome"]) expect(existsSync(join(drive, f))).toBe(true);
    expect(m.there(kept)).toEqual(kept);
    const left = m.said().split("Left on this computer:")[1] ?? "";
    for (const name of ["cache", "uploads", "chrome-headless-shell-1.2.3"])
      expect(left).toMatch(new RegExp(`a link: .*${name} -> .*${drive.split(/[\\/]/).pop()}`));
  });

  test("a ~/.mockingbird that's a link is left whole, and said so", async () => {
    const m = used();
    const drive = join(temp("drive"), "mb");
    renameSync(m.mb, drive);
    symlinkSync(drive, m.mb, "junction");
    expect(await uninstall(["--yes"], m.deps)).toBe(0);
    for (const f of [...OURS, ...THEIRS, "data.db"]) expect(existsSync(join(drive, f))).toBe(true);
    expect(m.said()).toMatch(/\.mockingbird, a link to .*mb, \(\d+ KB\) was left as it is/);
  });

  test("a MOCKINGBIRD_HOME that links to ~/.mockingbird removes what's there, not the link", async () => {
    const m = used();
    const link = join(m.home, "mb-link");
    symlinkSync(m.mb, link, "junction");
    expect(await uninstall(["--yes"], { ...m.deps, mockingbirdHome: link })).toBe(0);
    expect(m.there(OURS)).toEqual([]);
    expect(m.there(THEIRS)).toEqual(THEIRS);
    expect(m.said()).toContain(`${link}, your link to ${m.mb}`);
  });
});

test.skipIf(locked)("what couldn't go keeps the command, and a second run finishes", async () => {
  const m = used();
  const stuck = join(m.mb, "cache", "segments");
  chmodSync(stuck, 0o500);
  try {
    expect(await uninstall(["--yes"], m.deps)).toBe(1);
  } finally {
    chmodSync(stuck, 0o700);
  }
  expect(m.said()).toContain("partly uninstalled");
  // All three are needed to run it again.
  for (const p of [m.root, m.shim, join(m.mb, "bin/bun-1.4.2/bun")])
    expect(existsSync(p)).toBe(true);
  expect(await uninstall(["--yes"], m.deps)).toBe(0);
  for (const p of [m.root, m.shim]) expect(existsSync(p)).toBe(false);
  expect(m.there(OURS)).toEqual([]);
  // The words were copied out once.
  expect(existsSync(join(m.home, "mockingbird-dictionary-2.txt"))).toBe(false);
});

test("with the workspace open, it removes nothing and says to close it", async () => {
  const m = used();
  const ws = openWorkspace(join(m.mb, "workspace.db"));
  try {
    expect(await uninstall(["--yes"], m.deps)).toBe(1);
  } finally {
    ws.close();
  }
  expect(m.there(OURS)).toEqual(OURS);
  expect(m.said()).toContain("Quit the mockingbird app, or press Ctrl+C");
});

test("a workspace opened while a question waits stops it too", async () => {
  let ws: ReturnType<typeof openWorkspace> | undefined;
  const m = used((q) => {
    if (q.startsWith("Keep your own work")) ws = openWorkspace(join(m.mb, "workspace.db"));
    return q.startsWith("Keep your own work") ? "n" : "y";
  });
  let retired = false;
  const retire = () => {
    retired = true;
    return [];
  };
  try {
    expect(await uninstall([], { ...m.deps, retire })).toBe(1);
  } finally {
    ws?.close();
  }
  expect(retired).toBe(false);
  expect(m.there([...OURS, ...THEIRS])).toEqual([...OURS, ...THEIRS]);
  expect(m.said()).toContain("so nothing was removed. Quit the mockingbird app");
});

describe("on Windows (#878)", () => {
  test("leaves the running programs, takes bin out of the PATH and names both folders", async () => {
    const m = used();
    expect(await uninstall(["--yes"], { ...m.deps, platform: "win32" })).toBe(0);
    expect(m.there(OURS)).toEqual(OURS.filter((f) => f.startsWith("bin/")));
    expect(existsSync(m.root)).toBe(true);
    expect(m.unpathed).toContain(join(m.mb, "bin"));
    // The user's own tool is in bin, so only mockingbird's are named.
    const hand = m.said().split("by hand once this has finished: ")[1]?.split("\n")[0] ?? "";
    for (const name of ["bun-1.4.2", "chrome-headless-shell-1.2.3"])
      expect(hand).toContain(join(m.mb, "bin", name));
    expect(hand).toEndWith(`and ${m.root}`);
    expect(hand).not.toContain("my-tool");
    expect(hand).not.toContain(`${join(m.mb, "bin")},`);
    // Not in its words: the temp folder's random name can end in "Mac".
    expect(m.said().replaceAll(m.home, "~")).not.toMatch(/brew|Mac\b|System Settings/);
  });

  test("names bin itself when all in it is mockingbird's, and only its own in a home of the user's", async () => {
    const m = used();
    rmSync(join(m.mb, "bin/my-tool"));
    await uninstall(["--yes"], { ...m.deps, platform: "win32" });
    expect(m.said()).toContain(`finished: ${join(m.mb, "bin")} and ${m.root}`);

    const own = used();
    const drive = join(own.home, "drive");
    renameSync(own.mb, drive);
    await uninstall(["--yes"], { ...own.deps, mockingbirdHome: drive, platform: "win32" });
    const hand = own.said().split("by hand once this has finished: ")[1]?.split("\n")[0] ?? "";
    expect(hand).toContain(join(drive, "bin", "bun-1.4.2"));
    expect(hand).not.toContain(`${join(drive, "bin")} `);
  });

  test("the PATH entry goes by each way its folder is spelled, and isn't said to be gone when it wasn't there", async () => {
    const m = used();
    const link = join(m.home, "mb-link");
    symlinkSync(m.mb, link, "junction");
    const deps = { ...m.deps, mockingbirdHome: link, platform: "win32" as const };
    await uninstall(["--yes"], deps);
    for (const dir of [m.mb, link]) expect(m.unpathed).toContain(join(dir, "bin"));
    expect(m.said()).not.toContain("wasn't in your PATH");
    const none = used();
    await uninstall(["--yes"], { ...none.deps, platform: "win32", unpath: () => false });
    expect(none.said()).toContain("bin wasn't in your PATH");
  });

  test("a file in use stops it before the PATH changes", async () => {
    const m = used();
    const unpath = () => {
      throw new Error("PowerShell exited with 1");
    };
    expect(await uninstall(["--yes"], { ...m.deps, platform: "win32", unpath })).toBe(1);
    expect(m.said()).toContain("in your PATH: PowerShell exited with 1");
    expect(m.said()).toContain("run this again");
  });

  test.skipIf(process.platform !== "win32")(
    "only the folder leaves the PATH, in a registry key of the test's own",
    () => {
      const key = `Software\\mockingbird-test-${process.pid}`;
      const reg = (...args: string[]) => Bun.spawnSync(["reg", ...args]).stdout.toString();
      const path =
        "%USERPROFILE%\\go\\bin;;C:\\José\\bin;C:\\Users\\me\\.mockingbird\\bin;C:\\mb\\bin;C:\\x\\";
      reg("add", `HKCU\\${key}`, "/v", "Path", "/t", "REG_EXPAND_SZ", "/d", path, "/f");
      try {
        const spelled = ["D:\\none\\bin", "c:\\users\\me\\.mockingbird\\bin\\", "C:/mb/bin"];
        expect(removeFromPath(spelled, key)).toBe(true);
        expect(removeFromPath(spelled, key)).toBe(false);
        const after = reg("query", `HKCU\\${key}`, "/v", "Path");
        expect(after).toContain("REG_EXPAND_SZ");
        expect(after).toMatch(/%USERPROFILE%\\go\\bin;;C:\\Jos.+\\bin;C:\\x\\/);
        expect(after).not.toMatch(/\.mockingbird|C:\\mb/);
      } finally {
        reg("delete", `HKCU\\${key}`, "/f");
      }
    },
    30_000,
  );
});

describe("the real command, in a throwaway home", () => {
  /** Runs `cli.ts uninstall` with nothing on the PATH but `path`, and every folder it reads in `m`. */
  const run = (m: ReturnType<typeof used>, args: string[], path = temp("path")) => {
    for (const p of [m.home, m.mb, m.root]) expect(p.startsWith(tmpdir())).toBe(true);
    const r = Bun.spawnSync(
      [process.execPath, join(import.meta.dir, "..", "src", "cli.ts"), "uninstall", ...args],
      {
        env: {
          PATH: path,
          // Windows' own, which Bun needs to start.
          SystemRoot: process.env.SystemRoot ?? "",
          HOME: m.home,
          USERPROFILE: m.home,
          MOCKINGBIRD_HOME: m.mb,
          MOCKINGBIRD_DIR: m.root,
          MOCKINGBIRD_ROOT: m.root,
        },
        stdin: "ignore",
      },
    );
    return { code: r.exitCode, said: r.stderr.toString() };
  };

  test("runs without zsh, and with no terminal removes nothing (#877)", () => {
    const m = used();
    const r = run(m, []);
    expect(r.said).toContain("Nothing was removed.");
    expect(r.code).toBe(0);
    expect(m.there(OURS)).toEqual(OURS);
  }, 30_000);

  test.skipIf(process.platform === "win32")(
    "finds its clone with a git too old for projects (#1361)",
    () => {
      const m = used();
      const git = Bun.which("git") ?? "";
      const inClone = (...args: string[]) => {
        const who = ["-c", "user.name=t", "-c", "user.email=t@t"];
        const r = Bun.spawnSync([git, ...who, ...args], { stderr: "pipe" });
        if (r.exitCode !== 0) throw new Error(r.stderr.toString());
      };
      const origin = join(temp("origin"), "origin.git");
      inClone("init", "-q", "--bare", origin);
      inClone("init", "-q", m.root);
      inClone("-C", m.root, "add", "-A");
      inClone("-C", m.root, "commit", "-q", "-m", "release");
      inClone("-C", m.root, "remote", "add", "origin", origin);
      inClone("-C", m.root, "push", "-q", "origin", "HEAD:main");
      const code = `the code: ${m.root}`;
      expect(run(m, []).said).not.toContain(code); // none to ask, so it may hold work
      const path = temp("path");
      const asked = join(temp("asked"), "asked");
      const old = `case "$1" in --version) echo "git version 2.25.1";; *) echo "$*" >> "${asked}"; exec "${git}" "$@";; esac`;
      put(join(path, "git"), `#!/bin/sh\n${old}\n`);
      chmodSync(join(path, "git"), 0o755);
      // `git submodule` is a shell script, which needs the system's own programs.
      expect(run(m, [], `${path}:/usr/bin:/bin`).said).toContain(code);
      expect(readFileSync(asked, "utf8")).toContain("status --porcelain");
    },
    30_000,
  );

  // Not on Windows, where --yes would open the real user's PATH.
  test.skipIf(process.platform === "win32")(
    "finishes without zsh or git, and neither starts an agent nor edits its settings (#933)",
    () => {
      const m = used();
      const path = temp("path");
      const ran = join(m.home, "agent-ran");
      for (const agent of ["claude", "codex", "gemini", "cursor"]) {
        put(join(path, agent), `#!/bin/sh\necho > '${ran}'\n`);
        chmodSync(join(path, agent), 0o755);
      }
      const configs = [".claude.json", ".cursor/mcp.json", ".codex/config.toml"];
      for (const c of configs) put(join(m.home, c), "mockingbird");
      const r = run(m, ["--yes"], path);
      expect(r.code).toBe(0);
      // The models here only have the names, so the real command keeps what could be the user's.
      expect(m.there(OURS)).toEqual(MODELS);
      expect(m.there(THEIRS)).toEqual(THEIRS);
      expect(r.said).toContain("claude mcp remove --scope user mockingbird");
      expect(existsSync(ran)).toBe(false);
      for (const c of configs) expect(readFileSync(join(m.home, c), "utf8")).toBe("mockingbird");
    },
    30_000,
  );
});
