import { afterEach, describe, expect, spyOn, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import {
  agentPath,
  gitAny,
  gitPath,
  gitsHere,
  heard,
  lastMissing,
  look,
  type Missing,
  missingGit,
  type Ran,
  watchGit,
  withGit,
} from "../src/program.ts";
import { NoGit } from "../src/told.ts";

/** Which git runs, and what's said when none can (#1361). */

const dirs: string[] = [];
const PATH = process.env.PATH;
afterEach(() => {
  process.env.PATH = PATH;
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const temp = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-program-")));
  dirs.push(d);
  return d;
};
/** A made-up program called `name` in a folder of its own; its path. */
const made = (sh: string, name = "git") => {
  const at = join(temp(), name);
  writeFileSync(at, `#!/bin/sh\n${sh}\n`, { mode: 0o755 });
  return at;
};
const says = (version: string) => made(`echo "git version ${version}"`);
const LICENCE = "You have not agreed to the Xcode license agreements.";

/** Runs a program for real, and notes it. */
const running =
  (ran: string[] = []) =>
  (argv: string[]): Ran => {
    ran.push(argv.join(" "));
    const r = Bun.spawnSync(argv, { stderr: "pipe", env: process.env });
    return { code: r.exitCode, out: `${r.stdout}${r.stderr}` };
  };
const on = (platform: string, ...gits: string[]) => look(running(), { platform, gits });
const TOOLS =
  "Projects and versions need Apple's command line tools, which aren't on the Mac that runs mockingbird. Run `xcode-select --install` in Terminal there.";

// Made-up gits are shell scripts.
describe.skipIf(process.platform === "win32")("each git that can't be used", () => {
  test("is said by its reason, word for word", () => {
    const broken =
      "Projects and versions need a program called Git, and the one on this computer won't start. Run `mockingbird doctor` to see why.";
    const need =
      "Projects and versions need a free program called Git, which isn't on this computer.";
    const cases: [string, string[], Missing["reason"], string][] = [
      ["darwin", [], "tools", TOOLS],
      [
        "darwin",
        [made(`echo "${LICENCE}" >&2; exit 69`)],
        "licence",
        "Projects and versions need Apple's command line tools, and their licence hasn't been accepted on this Mac. Run `sudo xcodebuild -license` in Terminal.",
      ],
      ["win32", [], "none", `${need} Run \`winget install Git.Git\` in PowerShell.`],
      [
        "linux",
        [],
        "none",
        `${need} Install it with your system's package manager, for example \`sudo apt install git\`.`,
      ],
      [
        "linux",
        [says("2.25.1")],
        "old",
        "Projects and versions need Git 2.29 or later. This computer has 2.25. There's a newer one at git-scm.com.",
      ],
      [
        "win32",
        [says("2.28.0.windows.1")],
        "old",
        "Projects and versions need Git 2.29 or later. This computer has 2.28. Run `winget upgrade Git.Git` in PowerShell.",
      ],
      ["linux", [made("echo 'bad image' >&2; exit 1")], "broken", broken],
      ["linux", [made("echo hello")], "broken", broken],
      ["darwin", [made("kill -9 $$")], "broken", broken],
      // Not Apple's words about its licence, only a path with that word in it.
      ["darwin", [made("echo '/opt/license-tools/git: bad image' >&2; exit 1")], "broken", broken],
    ];
    for (const [platform, gits, reason, said] of cases) {
      expect(on(platform, ...gits)).toMatchObject({ reason, said });
    }
  });

  test("one that never answers is broken, and is given ten seconds", () => {
    let given = 0;
    const got = look(
      (_, ms) => {
        given = ms;
        return { code: 1, out: "", timedOut: true };
      },
      { platform: "linux", gits: ["/slow/git"] },
    );
    expect(given).toBe(10_000);
    expect(got).toMatchObject({ reason: "broken" });
    expect((got as Missing).why).toBe("/slow/git: it took over 10 s to say its version");
  });

  test("is passed over for a later one that counts, and the first one's reason is given", () => {
    const [old, bad, good] = [says("2.28.1"), made("exit 1"), says("2.29.0")];
    expect(on("linux", old, bad, good)).toBe(good);
    expect(on("linux", old, bad)).toMatchObject({ reason: "old" });
    expect(on("linux", bad, old)).toMatchObject({ reason: "broken" });
    const next = says("3.0.0.windows.1");
    expect(on("win32", next)).toBe(next);
  });

  test("Apple's stand-in is never run without the tools behind it, by any name", () => {
    const ran = join(temp(), "ran");
    const apples = made(`echo x > "${ran}"; echo "git version 2.50.1 (Apple Git-155)"`);
    const other = join(temp(), "git");
    symlinkSync(apples, other);
    const tools = temp();
    const select = made(`echo "${tools}"`, "xcode-select");
    const good = says("2.52.0");
    const own = join(temp(), "CommandLineTools");
    const mac = (...gits: string[]) =>
      look(running(), { platform: "darwin", apples, gits, tools: own });
    process.env.PATH = `${join(select, "..")}:${PATH}`;
    // An upgrade of macOS emptied the folder that's chosen, or it was an Xcode that's been deleted.
    for (const git of [apples, other]) expect(mac(git)).toMatchObject({ reason: "tools" });
    expect((mac(apples) as Missing).fix).toContain("xcode-select --reset");
    expect(mac(apples, good)).toBe(good);
    // Apple's installer fills its own folder and leaves the choice as it was.
    mkdirSync(join(own, "usr", "bin"), { recursive: true });
    symlinkSync(good, join(own, "usr", "bin", "git"));
    expect(mac(apples)).toBe(join(own, "usr", "bin", "git"));
    rmSync(own, { recursive: true });
    writeFileSync(
      select,
      "#!/bin/sh\necho 'error: unable to get active developer directory' >&2; exit 2\n",
    );
    expect(mac(other)).toMatchObject({ reason: "tools", said: TOOLS });
    expect(existsSync(ran)).toBe(false);
    writeFileSync(select, `#!/bin/sh\necho "${tools}"\n`);
    mkdirSync(join(tools, "usr", "bin"), { recursive: true });
    writeFileSync(join(tools, "usr", "bin", "git"), "");
    expect(mac(apples)).toBe(apples);
    expect(existsSync(ran)).toBe(true);
  });

  test("an old one still serves `uninstall`", () => {
    const old = says("2.25.1");
    process.env.PATH = join(old, "..");
    expect(gitAny()).toBe(old);
    expect(() => gitPath()).toThrow(NoGit);
    process.env.PATH = temp();
    expect(gitAny()).toBeUndefined();
  });

  test("a found one is remembered, and forgotten once it can't be started", () => {
    const [first, second] = [says("2.40.0"), says("2.41.0")];
    process.env.PATH = [first, second].map((g) => join(g, "..")).join(delimiter);
    const runs = spyOn(Bun, "spawnSync");
    try {
      expect(gitPath()).toBe(first);
      expect(gitPath()).toBe(first);
      expect(runs).toHaveBeenCalledTimes(1);
    } finally {
      runs.mockRestore();
    }
    rmSync(first);
    const at = withGit((git) => {
      Bun.spawnSync([git, "--version"]);
      return git;
    });
    expect(at).toBe(second);
    // A computer that's short of something says nothing about git.
    const busy = Object.assign(new Error("EAGAIN"), { code: "EAGAIN" });
    expect(() =>
      withGit(() => {
        throw busy;
      }),
    ).toThrow(busy);
    expect(gitPath()).toBe(second);
    // Apple's own word that it can't run any more, though it starts.
    writeFileSync(second, `#!/bin/sh\necho "${LICENCE}" >&2; exit 69\n`);
    heard(second, "error: pathspec 'a' did not match");
    expect(missingGit()).toBeUndefined();
    heard(
      second,
      `${LICENCE} Please run 'sudo xcodebuild -license' from within a Terminal window.`,
    );
    expect(missingGit()?.reason).toBe(process.platform === "darwin" ? "licence" : "broken");
  });

  test("a missing one is remembered for five seconds, then looked for again", () => {
    const bin = temp();
    process.env.PATH = bin;
    let now = performance.now();
    const clock = spyOn(performance, "now").mockImplementation(() => now);
    try {
      expect(missingGit()).toBeDefined();
      symlinkSync(says("2.40.0"), join(bin, "git"));
      now += 4000;
      expect(missingGit()).toBeDefined();
      now += 1500;
      expect(missingGit()).toBeUndefined();
    } finally {
      clock.mockRestore();
    }
  });
});

test("on Windows, the folders Git for Windows is put in are looked in after the PATH", () => {
  const [onPath, programs, own] = [temp(), temp(), temp()];
  const cmd = (top: string) => join(top, "Git", "cmd");
  const gits = [onPath, cmd(programs), cmd(join(own, "Programs"))].map((dir) => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "git.exe"), "", { mode: 0o755 });
    return join(dir, "git.exe");
  });
  // A folder can stand on the PATH in quotes there.
  const env = {
    PATH: [`"${onPath}"`, `"${onPath}"`].join(delimiter),
    ProgramFiles: programs,
    LOCALAPPDATA: own,
  };
  expect(gitsHere("win32", env)).toEqual(gits);
  expect(gitsHere("win32", { ...env, PATH: "" })).toEqual(gits.slice(1));
  expect(gitsHere("win32", { PATH: "" })).toEqual([]);
  expect(gitsHere("linux", { ...env, PATH: "" })).toEqual([]);
});

// Made-up gits are shell scripts.
describe.skipIf(process.platform === "win32")("the PATH an agent gets", () => {
  /** A Mac whose `xcode-select -p` answers `tools`, with Apple's git first and another after it. */
  const mac = (tools: Ran, git: "other" | "apples" | "none" = "other", platform = "darwin") => {
    const [apples, other] = [says("2.39.0"), says("2.44.0")];
    const before = temp();
    const rest = [before, join(apples, ".."), join(other, "..")];
    process.env.PATH = rest.join(delimiter);
    const chosen = { apples, other, none: "" }[git];
    const o = { platform, apples, tools: temp(), run: () => tools };
    return { got: agentPath(chosen, o), rest, other: join(other, "..") };
  };
  const none = { code: 2, out: "xcode-select: error: unable to get active developer directory" };

  test("has the working git's folder first where Apple's git is only their stand-in (#1399)", () => {
    const { got, rest, other } = mac(none);
    expect(got?.split(delimiter)).toEqual([other, ...rest.filter((d) => d !== other)]);
  });

  test("is left as it is everywhere else", () => {
    // The tools are there, so Apple's git is a git.
    const tools = temp();
    mkdirSync(join(tools, "usr/bin"), { recursive: true });
    writeFileSync(join(tools, "usr/bin/git"), "");
    expect(mac({ code: 0, out: tools }, "apples").got).toBeUndefined();
    expect(mac({ code: 0, out: tools }).got).toBeUndefined();
    // No git works at all: there's no folder to put first.
    expect(mac(none, "none").got).toBeUndefined();
    expect(mac(none, "other", "linux").got).toBeUndefined();
    // Another git is first, so Apple's is never reached and isn't asked about.
    const [first, apples] = [says("2.44.0"), says("2.39.0")];
    const run = () => {
      throw new Error("asked about Apple's tools");
    };
    const o = { platform: "darwin", apples, gits: [first, apples], run };
    expect(agentPath(first, o)).toBeUndefined();
  });
});

// Made-up gits are shell scripts.
describe.skipIf(process.platform === "win32")("while a server runs", () => {
  const stops: (() => void)[] = [];
  afterEach(() => {
    for (const stop of stops.splice(0)) stop();
  });
  /** A server's watch, looking every 50 ms; how often it said something changed. */
  const watch = async (ms = 5000) => {
    let told = 0;
    stops.push(await watchGit(() => told++, { every: 50, ms }));
    return () => told;
  };
  const until = async (check: () => boolean) => {
    const end = Date.now() + 5000;
    while (!check()) {
      if (Date.now() > end) throw new Error(`waited 5 s for ${check}`);
      await Bun.sleep(5);
    }
  };
  /** Starts `git` as a request does. */
  const used = () =>
    withGit((git) => {
      Bun.spawnSync([git, "--version"]);
      return git;
    });
  const onPath = (...gits: string[]) => {
    process.env.PATH = gits.map((g) => join(g, "..")).join(delimiter);
  };

  test("a git that goes is followed by the next on the PATH, and no page hears of it", async () => {
    const [first, second] = [says("2.40.0"), says("2.41.0")];
    onPath(first, second);
    const told = await watch();
    expect(used()).toBe(first);
    rmSync(first); // as an update does for a moment
    expect(used()).toBe(second);
    await Bun.sleep(150);
    expect(lastMissing()).toBeUndefined();
    expect(told()).toBe(0);
  });

  test("a page told by a request that there's none hears when there is one again", async () => {
    const only = says("2.40.0");
    onPath(only);
    const told = await watch();
    rmSync(only);
    // Found out by a request, and there again before the server's own next look.
    expect(used).toThrow(NoGit);
    expect(lastMissing()).toBeDefined();
    symlinkSync(says("2.41.0"), only);
    await until(() => told() === 1);
    expect(lastMissing()).toBeUndefined();
    expect(used()).toBe(only);
  });

  test("what Apple says of its own git is looked into, and nothing is said till then", async () => {
    const git = says("2.40.0");
    onPath(git);
    const told = await watch();
    writeFileSync(git, `#!/bin/sh\necho "${LICENCE}" >&2; exit 69\n`);
    heard(git, `${LICENCE} Please run 'sudo xcodebuild -license' from within a Terminal window.`);
    expect(lastMissing()).toBeUndefined();
    await until(() => told() === 1);
    expect(lastMissing()?.reason).toBe(process.platform === "darwin" ? "licence" : "broken");
  });

  test("three gits that hang hold the start up for as long as two", async () => {
    onPath(...[1, 2, 3].map(() => made("exec /bin/sleep 60")));
    const started = spyOn(Bun, "spawn");
    try {
      await watch(200);
      expect(started.mock.results.map((r) => r.type)).toEqual(["return", "return", "throw"]);
    } finally {
      started.mockRestore();
    }
    expect(lastMissing()?.reason).toBe("broken");
  });
});
