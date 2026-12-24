import { dlopen, FFIType } from "bun:ffi";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { box, boxEnv, boxed, closeRoot, openRoot } from "./box.ts";
import { checkBox, SEES } from "./check.ts";
import { startScript } from "./judge.ts";

/** What a program in the box can reach (#1025). No agent runs here, only small programs. */
describe.skipIf(!existsSync("/usr/bin/sandbox-exec"))("the box", () => {
  let dir = "";
  let root = "";
  beforeAll(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), "mb-box-")));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  /** Opens a folder for `use` and closes it, whatever happens. */
  const inBox = async (use: () => Promise<void>) => {
    root = openRoot();
    try {
      await use();
    } finally {
      closeRoot(root);
    }
    expect(existsSync(dirname(root))).toBe(false);
  };
  /** Runs `command` in the box and gives what it printed. */
  const does = (command: string[]) => {
    const p = Bun.spawnSync([...box(root, [dirname(process.execPath)]), ...command], {
      ...{ cwd: root, env: boxEnv(root), stdin: "ignore", stderr: "ignore" },
    });
    return p.stdout.toString().trim();
  };
  const sh = (code: string, ...args: string[]) => does(["/bin/sh", "-c", code, "sh", ...args]);
  const ttyOf = (pid: number) =>
    Bun.spawnSync(["/bin/ps", "-o", "tty=", "-p", String(pid)])
      .stdout.toString()
      .trim();
  /** Starts a program with a terminal of its own, as a user's shell has one. */
  const inTerminal = (command: string[]) => {
    const p = Bun.spawn(command, { terminal: { data() {} } });
    return Object.assign(p, {
      over() {
        p.kill("SIGKILL");
        p.terminal?.close();
      },
    });
  };
  const until = async (ready: () => unknown) => {
    for (let n = 0; n < 200 && !ready(); n++) await Bun.sleep(25);
    expect(!!ready()).toBe(true);
  };

  test("it has no terminal, though the run was started from one", async () => {
    await inBox(async () => {
      const p = inTerminal(["/bin/sh", "-c", '"$@"; :', "sh", ...box(root), "/bin/sleep", "60"]);
      try {
        await until(() => boxed(root).length);
        const plain = inTerminal(["/bin/sleep", "60"]);
        await until(() => ttyOf(plain.pid).startsWith("ttys"));
        plain.over();
        expect(boxed(root).map(ttyOf)).toEqual(["??"]);
      } finally {
        p.over();
      }
    });
  }, 30_000);

  test("it writes to nothing in /dev but these, and to no other terminal", async () => {
    const other = inTerminal(["/bin/sleep", "60"]);
    try {
      await until(() => ttyOf(other.pid).startsWith("ttys"));
      await inBox(async () => {
        // The three that stand for a program's own input and output are links into `fd`.
        const names = readdirSync("/dev").filter((n) => !/^(fd|std(in|out|err))$/.test(n));
        expect(names).toContain(ttyOf(other.pid));
        const can = (how: string) =>
          sh(`for n in "$@"; do [ ${how} "/dev/$n" ] && echo "$n"; done`, ...names).split("\n");
        const these = ["dtracehelper", "null", "random", "urandom", "zero"];
        expect(can("-w").filter((n) => !these.includes(n))).toEqual([]);
        expect(can("-r").filter((n) => !these.includes(n))).toEqual([]);
        expect(sh("echo x > /dev/null && head -c 3 /dev/zero | wc -c")).toBe("3");
      });
    } finally {
      other.over();
    }
  }, 30_000);

  test("the runner follows nothing the box puts in its folder", async () => {
    const outside = join(dir, "outside");
    writeFileSync(outside, "as it was");
    await inBox(async () => {
      const own = readdirSync(dirname(root)).filter((n) => n !== "run");
      for (const name of [...own, "box.sb", "start", "claude", ".box", ".box-own"]) {
        sh('ln -sf "$1" "$2"', outside, name);
      }
      // Nor can it put something else where its folder is, or change the files beside it.
      expect(sh('mv "$1" "$1-gone" && echo moved', root)).toBe("");
      expect(
        sh('for f in "$@"; do [ -w "$f" ] && echo "$f"; done', ...own.map((n) => `../${n}`)),
      ).toBe("");
      startScript(root, process.execPath);
      expect(boxed(root)).toEqual([]);
    });
    expect(readFileSync(outside, "utf8")).toBe("as it was");
  }, 30_000);

  test("everything in it is ended and its folder goes, whatever was left there", async () => {
    let left: Bun.Subprocess | undefined;
    await inBox(async () => {
      sh(
        'for n in .box .box-own mark ours; do rm -f "$n"; ln -s /none/of/it "$n"; done; echo a > locked; chflags uchg locked; mkdir -p shut/in; chmod 500 shut/in; chmod 0 shut',
      );
      const p = Bun.spawn([...box(root), "/bin/sleep", "60"], { detached: true });
      left = p;
      await until(() => boxed(root).includes(p.pid));
    });
    await left?.exited;
    expect(left?.signalCode).toBe("SIGKILL");
  }, 30_000);

  test("it can't read another program's environment, and its own programs work", async () => {
    const key = "made-up-key-1025";
    const other = Bun.spawn([process.execPath, "-e", "setTimeout(() => {}, 60000)"], {
      env: { ...process.env, SOME_API_KEY: key },
    });
    const read = `${SEES} console.log(sees(process.argv[1], process.argv[2]));`;
    try {
      const ask = [process.execPath, "-e", read, String(other.pid), key];
      const seen = () => Bun.spawnSync(ask).stdout.toString().trim();
      await until(() => seen() === "true");
      await inBox(async () => expect(does(ask)).toBe("false"));
    } finally {
      other.kill();
    }
  }, 30_000);

  test("of the user's caches it writes to the compilers' own", async () => {
    const { symbols } = dlopen("/usr/lib/libSystem.B.dylib", {
      confstr: { args: [FFIType.i32, FFIType.ptr, FFIType.u64], returns: FFIType.u64 },
    });
    const folder = (what: number) => {
      const bytes = Buffer.alloc(1024);
      const size = Number(symbols.confstr(what, bytes, bytes.length));
      return realpathSync(bytes.subarray(0, size - 1).toString());
    };
    const [temp, cache] = [folder(65537), folder(65538)];
    await inBox(async () => {
      const paths = [
        temp,
        cache,
        join(temp, "xcrun_db"),
        ...readdirSync(cache).map((n) => join(cache, n)),
      ];
      const can = sh('for f in "$@"; do [ -w "$f" ] && echo "$f"; done', ...paths);
      const these = ["clang", "com.apple.metal", "com.apple.metalfe"].map((n) => join(cache, n));
      expect(can.split("\n").filter((path) => path && !these.includes(path))).toEqual([]);
    });
  }, 30_000);

  test("a judge gets the sign-in in its environment, and nothing else from the user's", async () => {
    const bin = join(dir, "bin");
    mkdirSync(bin);
    const program = join(bin, "it's a judge");
    writeFileSync(program, '#!/bin/sh\necho "$@"; /usr/bin/env\n');
    chmodSync(program, 0o755);
    await inBox(async () => {
      const text = startScript(root, program);
      const file = join(dir, "start");
      writeFileSync(file, text);
      chmodSync(file, 0o755);
      const said = Bun.spawnSync([file, "--model", "a b"], {
        cwd: root,
        env: { EVAL_SHOTS_TOKEN: "made-up-token", SOME_API_KEY: "made-up-key" },
      }).stdout.toString();
      expect(said).toStartWith("--model a b\n");
      expect(said).toContain("CLAUDE_CODE_OAUTH_TOKEN=made-up-token\n");
      expect(said).toContain(`HOME=${root}/user\n`);
      expect(said).not.toMatch(/made-up-key|EVAL_SHOTS_TOKEN/);
      expect(text).not.toContain("made-up-token");
    });
  }, 30_000);

  test("a run's own check of the box finds each rule that's missing, and leaves nothing", () => {
    const rules = readFileSync(join(import.meta.dir, "box.sb"), "utf8");
    const left = () => readdirSync(homedir()).filter((n) => n.startsWith(".mb-shots-check-"));
    const before = left();
    expect(() => checkBox()).not.toThrow();
    for (const [rule, why, instead = ""] of [
      ["(deny file-write*)\n", "can write beside its folder"],
      ['(subpath "/Users")', "can read the home folder"],
      ["(deny process-info*)", "can read another program's environment"],
      ['(deny file-read-data file-write* file-ioctl (subpath "/dev"))', "can ask for a terminal"],
      ['(allow file-read-data (literal (param "OURS")))', "can't tell which programs run in it"],
      ["(version 1)", "a small program doesn't run in it"],
      ["(deny lsopen)", "can open an app"],
      ["(deny appleevent-send)", "can send an Apple Event"],
      // Refused with no rule too, so only one that allows it shows the check asks.
      ["(deny job-creation)", "can start a launchd job", "(allow job-creation)"],
      ["(deny signal)", "can signal another program"],
      ["(deny mach-lookup)", "can reach another program's service"],
      ["(deny network-outbound (remote unix-socket))", "can connect to another program's socket"],
      ['(literal "/bin/launchctl")', "can run /bin/launchctl"],
      ['(literal "/usr/bin/at")', "can run /usr/bin/at"],
      ['(literal "/usr/bin/crontab")', "can run /usr/bin/crontab"],
    ] as const) {
      expect(rules.split(rule).length).toBe(2);
      let said = "nothing";
      try {
        checkBox(rules.replace(rule, instead));
      } catch (e) {
        said = (e as Error).message;
      }
      expect(said).toContain(why);
      expect(said).not.toContain("mb-check-");
    }
    expect(left()).toEqual(before);
  }, 60_000);

  test("Ctrl+C during that check leaves nothing, whenever it comes", async () => {
    const home = join(dir, "home");
    mkdirSync(home);
    const code = `await (await import(${JSON.stringify(join(import.meta.dir, "check.ts"))})).checkFirst(); console.log("asks"); setTimeout(() => {}, 20000);`;
    const during: number[] = [];
    const left = () => readdirSync(home).filter((name) => name.startsWith(".mb-shots-check-"));
    for (let n = 0; n < 12; n++) {
      const p = Bun.spawn([process.execPath, "-e", code], {
        env: { ...process.env, HOME: home },
        ...{ stdout: "pipe", stderr: "pipe" },
      });
      // Its folder in the home folder is there: the check has begun.
      for (let i = 0; i < 2000 && !left().length; i++) await Bun.sleep(1);
      await Bun.sleep(n * 8);
      p.kill("SIGINT");
      const [out, err] = [await new Response(p.stdout).text(), await new Response(p.stderr).text()];
      await p.exited;
      if (!out.includes("asks")) {
        during.push(n);
        expect([p.exitCode, err]).toEqual([130, expect.stringContaining("Stopped.")]);
      }
      expect(left()).toEqual([]);
      expect(readdirSync("/private/tmp").filter((f) => f.startsWith(`mb-shots-${p.pid}-`))).toEqual(
        [],
      );
    }
    expect(during.length).toBeGreaterThan(3);
    // Nor its programs: these seconds are the check's own.
    await until(
      () => !Bun.spawnSync(["/bin/ps", "-xo", "args="]).stdout.toString().includes("/bin/sleep 61"),
    );
  }, 60_000);
});
