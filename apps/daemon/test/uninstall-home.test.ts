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
import { dirname, join } from "node:path";
import { openStore, openWorkspace } from "@mockingbird/store";
import { type UninstallDeps, uninstall } from "../src/uninstall.ts";
import { removeFromPath } from "../src/uninstall-path.ts";

const temp = (what: string) => mkdtempSync(join(tmpdir(), `mockingbird-${what}-`));
const put = (path: string, text = "x") => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};

/** What the engine fetches or makes again. */
const OURS = [
  "models/ggml-large-v3-q5_0.bin",
  "models/ggml-small.en-q5_1.bin",
  "models/silero_vad.onnx",
  "models/modnet.onnx.07c308cf0fc7.part",
  "bin/chrome-headless-shell-1.2.3/chrome",
  "bin/bun-1.4.2/bun",
  "cache/segments/a.mp4",
  "cache/words/a.json",
  "fonts/Anton-Regular.ttf",
  "fonts/licences/anton.txt",
  "logs/install-models.log",
  "luts-pending/match-0123456789ab.cube",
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
    git: (args) => (args.includes("for-each-ref") ? "refs/tags/v1" : ""),
    unpath: (folder) => unpathed.push(folder),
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
      /1 conversation, and the list of your projects: .*workspace\.db \(\d+ KB\)/,
      /1 thread, with its edit and renders: .*threads \(1 KB\)/,
      /1 uploaded file: /,
      /1 font of yours: /,
      /1 LUT of yours: /,
      /1 recording: /,
      /a speech model of yours: .*ggml-my-own\.bin/,
      /not mockingbird's: .*taxes\.pdf/,
      /not mockingbird's: .*new-cache/,
    ]) {
      expect(left).toMatch(what);
    }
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

describe("on Windows (#878)", () => {
  test("leaves the running programs, takes bin out of the PATH and names both folders", async () => {
    const m = used();
    expect(await uninstall(["--yes"], { ...m.deps, platform: "win32" })).toBe(0);
    expect(m.there(OURS)).toEqual(OURS.filter((f) => f.startsWith("bin/")));
    expect(existsSync(m.root)).toBe(true);
    expect(m.unpathed).toEqual([join(m.mb, "bin")]);
    expect(m.said()).toContain(
      `by hand once this has finished: ${join(m.mb, "bin")} and ${m.root}`,
    );
    expect(m.said()).not.toMatch(/brew|Mac\b|System Settings/);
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
      const path = "%USERPROFILE%\\go\\bin;;C:\\José\\bin;C:\\Users\\me\\.mockingbird\\bin;C:\\x\\";
      reg("add", `HKCU\\${key}`, "/v", "Path", "/t", "REG_EXPAND_SZ", "/d", path, "/f");
      try {
        removeFromPath("c:\\users\\me\\.mockingbird\\bin\\", key);
        const after = reg("query", `HKCU\\${key}`, "/v", "Path");
        expect(after).toContain("REG_EXPAND_SZ");
        expect(after).toMatch(/%USERPROFILE%\\go\\bin;;C:\\Jos.+\\bin;C:\\x\\/);
        expect(after).not.toContain(".mockingbird");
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
      expect(m.there(OURS)).toEqual([]);
      expect(m.there(THEIRS)).toEqual(THEIRS);
      expect(r.said).toContain("claude mcp remove --scope user mockingbird");
      expect(existsSync(ran)).toBe(false);
      for (const c of configs) expect(readFileSync(join(m.home, c), "utf8")).toBe("mockingbird");
    },
    30_000,
  );
});
