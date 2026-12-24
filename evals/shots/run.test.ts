import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { box, boxEnv, closeRoot, openRoot } from "./box.ts";
import { type AskJudge, judgeShot } from "./judge.ts";
import { frames } from "./pictures.ts";
import { SHOTS } from "./shots.ts";
import { store } from "./store.ts";

/** `eval:shots` on the real server with a scripted agent and a made-up judge, in the real box: a Mac only (#1025). */
const here = process.platform === "darwin" && !!Bun.which("ffmpeg");
const TEN = Object.keys(SHOTS);
const env = process.env as Record<string, string>;

describe.skipIf(!here)("eval:shots", () => {
  let dir = "";
  let clip = "";
  let mark = 86_000 + (process.pid % 1000) * 10;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mb-run-"));
    clip = join(dir, "clip.mp4");
    const source = ["-f", "lavfi", "-i", "testsrc2=s=192x108:r=24:d=1", "-pix_fmt", "yuv420p"];
    Bun.spawnSync(["ffmpeg", "-v", "error", ...source, clip]);
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  /** The temporary folders a process made, which `TMPDIR` can't move. */
  const roots = (pid: number) =>
    readdirSync("/private/tmp").filter((n) => n.startsWith(`mb-shots-${pid}-`));
  const running = (n: number) =>
    Bun.spawnSync(["ps", "-xo", "command="]).stdout.toString().split("\n").includes(`sleep ${n}`);
  const start = (does: string, out: string, row = "before", shots = "s04", more = {}) => {
    const id = String(++mark);
    const fixture = join(import.meta.dir, "fixture-run.ts");
    const proc = Bun.spawn(
      [process.execPath, fixture, does, row, shots, join(dir, out), clip, id],
      { env: { ...env, ...more }, stdout: "pipe", stderr: "pipe" },
    );
    const said = Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
    /** How it ended, and whether it left anything: a program the agent started, or a folder. */
    const over = async () => {
      const [stdout, stderr] = await said;
      return {
        code: await proc.exited,
        out: stdout,
        err: stderr,
        left: running(Number(id)) || roots(proc.pid).length > 0,
      };
    };
    return { proc, id: Number(id), over };
  };

  test("a shot that asks for permission, one with no clip, one that never ends", async () => {
    const [yes, none, late] = await Promise.all([
      start("permission", "yes").over(),
      start("none", "none").over(),
      start("hang", "late", "before", "s04", { MINUTES: "0.05" }).over(),
    ]);
    expect([yes, none, late].map((r) => [r.code, r.left, r.err])).toEqual(
      Array(3).fill([0, false, ""]),
    );
    expect(store(join(dir, "yes")).drawn("before", "s04")).toMatchObject({
      ...{ clip: true, permissions: 1, questions: 2, drewWith: ["Swift"], costUsd: 0.5 },
    });
    expect(store(join(dir, "none")).drawn("before", "s04")?.why).toBe("it made no video");
    expect(store(join(dir, "late")).drawn("before", "s04")?.why).toContain("no end after");
    const lost = store(join(dir, "late")).judged("s04", 0);
    expect([lost?.rank, lost?.scores.before]).toEqual([
      ["test", "before"],
      [1, 1, 1, 1, 1],
    ]);
  }, 60_000);

  test("a turn that fails and a server that dies stop the run, and nothing counts as done", async () => {
    const [fail, die] = await Promise.all([
      start("fail", "fail").over(),
      start("die", "die").over(),
    ]);
    expect([fail.code, fail.left, die.code, die.left]).toEqual([1, false, 1, false]);
    expect(fail.err).toContain("Please run /login [token]");
    expect(die.err).toContain("stopped before the conversation ended");
    // Not the settings either: a mistyped one can be put right before the first shot is done.
    for (const out of ["fail", "die"]) expect(existsSync(join(dir, out))).toBe(false);
  }, 60_000);

  test("Ctrl+C leaves nothing, and the next run goes on from there", async () => {
    const one = await start("clip", "stop").over();
    expect(one.code).toBe(0);
    expect(store(join(dir, "stop")).settings("before")?.model).toBe("scripted");
    const file = join(dir, "stop/before/s04.json");
    const { mtimeMs } = statSync(file);
    const two = start("hang", "stop", "before", "s04,s05");
    for (let n = 0; n < 200 && !running(two.id); n++) await Bun.sleep(50);
    expect(running(two.id)).toBe(true);
    two.proc.kill("SIGINT");
    const stopped = await two.over();
    expect([stopped.code, stopped.left]).toEqual([130, false]);
    const three = await start("clip", "stop", "before", "s04,s05").over();
    expect(three.out).toContain("s05: drawing");
    expect(three.out).not.toContain("s04: ");
    expect(statSync(file).mtimeMs).toBe(mtimeMs);
  }, 60_000);

  test("ten shots, then another row beside them", async () => {
    const out = join(dir, "ten");
    const first = await start("clip", "ten", "before", TEN.join()).over();
    expect([first.code, first.err, first.left]).toEqual([0, "", false]);
    const second = await start("clip", "ten", "after", "s04").over();
    expect([second.code, second.left]).toEqual([0, false]);
    const s = store(out);
    for (const shot of TEN) {
      const rows = shot === "s04" ? ["test", "before", "after"] : ["test", "before"];
      expect(s.judged(shot, 2)?.rows).toEqual(rows);
    }
    const table = readFileSync(join(out, "table.md"), "utf8");
    expect(table).toMatch(/\| before \| 10 of 10 \|/);
    expect(table).toMatch(/\| after \| 1 of 10 \|/);
    const page = readFileSync(join(out, "sheet.html"), "utf8");
    expect(page.match(/<img /g)).toHaveLength(21);
    expect(existsSync(join(out, "pictures/s04-test.jpg"))).toBe(true);
    // The agent and a judge both said the token: no file and no line has it.
    const files = readdirSync(out, { recursive: true, withFileTypes: true }).filter((f) =>
      f.isFile(),
    );
    const texts = files.map((f) => readFileSync(join(f.parentPath, f.name), "latin1"));
    expect([...texts, first.out, second.out].filter((t) => t.includes("made-up-token"))).toEqual(
      [],
    );
    expect(texts.filter((t) => t.includes("Done with [token]"))).toHaveLength(11);
    expect(page).toContain("I saw [token]");
  }, 120_000);

  test("a judge that doesn't answer in time has used up a try", async () => {
    const s = store(join(dir, "slow"));
    let asked = 0;
    const slow = (answers: boolean): AskJudge => {
      return async () => {
        if (!answers || !asked++) await new Promise(() => {});
        return { said: '{"scores":{"A":[5,5,5,5,5]},"rank":["A"],"why":{}}' };
      };
    };
    await judgeShot(s, "s04", 0, clip, slow(true), 100);
    expect([asked, s.judged("s04", 0)?.rank]).toEqual([2, ["test"]]);
    await expect(judgeShot(s, "s04", 1, clip, slow(false), 100)).rejects.toThrow("no answer after");
    expect(roots(process.pid)).toEqual([]);
  }, 30_000);

  test("a list of files isn't read as a clip", async () => {
    const list = join(dir, "list.mp4");
    writeFileSync(list, "ffconcat version 1.0\nfile clip.mp4\n");
    expect([(await frames(clip)).count, (await frames(list)).count]).toEqual([24, 0]);
  });

  test("the box keeps to its folder and starts nothing outside it", async () => {
    const root = openRoot();
    try {
      const outside = join(dir, "outside");
      const does = async (...command: string[]) => {
        const p = Bun.spawn([...box(root), ...command], {
          ...{ cwd: root, env: boxEnv(root), stdout: "ignore", stderr: "ignore" },
        });
        return (await p.exited) === 0;
      };
      const sleeper = Bun.spawn(["sleep", "60"]);
      const refused = await Promise.all([
        does("touch", outside),
        does("cat", clip),
        does("ls", homedir()),
        does("open", "/System/Applications/Calculator.app"),
        does("osascript", "-e", 'tell application "Finder" to get name of startup disk'),
        does("launchctl", "submit", "-l", "local.mockingbird.test", "--", "/usr/bin/true"),
        does("security", "list-keychains", "-s", outside),
        does("kill", String(sleeper.pid)),
      ]);
      expect(refused.some((worked) => worked)).toBe(false);
      sleeper.kill();
      expect(await does("sh", "-c", "echo hi > here && cat here")).toBe(true);
    } finally {
      closeRoot(root);
    }
    expect(existsSync(root)).toBe(false);
  }, 30_000);

  test("the command asks first, and never starts an agent from here", async () => {
    const [bin, tools, clips] = ["bin", "tools", "clips"].map((n) => join(dir, "cli", n)) as [
      string,
      string,
      string,
    ];
    for (const d of [bin, join(tools, "bin"), clips]) mkdirSync(d, { recursive: true });
    const started = join(dir, "cli", "started");
    writeFileSync(join(bin, "claude"), `#!/bin/sh\ntouch '${started}'\n`);
    chmodSync(join(bin, "claude"), 0o755);
    writeFileSync(join(clips, "s04.mp4"), readFileSync(clip));
    const index = join(import.meta.dir, "index.ts");
    const args = [
      "--row",
      "after",
      "--shots",
      "s04,s04",
      "--changed",
      "--clips",
      clips,
      "--tools",
      tools,
      "--out",
      join(dir, "cli/out"),
    ];
    const { NODE_ENV: _, CI: __, ...plain } = env;
    const token = { PATH: `${bin}:${env.PATH}`, CLAUDE_CODE_OAUTH_TOKEN: "made-up" };
    // With no terminal; then with one, where the answer is yes but it's a test.
    const none = Bun.spawnSync([process.execPath, index, ...args], {
      env: { ...plain, ...token },
      stdin: "ignore",
    });
    expect(none.exitCode).toBe(1);
    expect(none.stdout.toString()).toContain("1 shots to draw and 3 judgings");
    expect(none.stderr.toString()).toContain("needs a terminal");
    // An engine nobody could name afterwards.
    const engine = join(dir, "cli/engine");
    mkdirSync(join(engine, "node_modules"), { recursive: true });
    Bun.spawnSync(["git", "init", "-q", engine]);
    writeFileSync(join(engine, "package.json"), "{}");
    const own = args.filter((a) => a !== "--changed");
    const changed = Bun.spawnSync([process.execPath, index, ...own, "--engine", engine], {
      env: { ...plain, ...token },
      stdin: "ignore",
    });
    expect(changed.stderr.toString()).toContain("changes that aren't committed");
    const tty = async (answer: string, more: Record<string, string>, early = "") => {
      let said = "";
      const p = Bun.spawn([process.execPath, index, ...args], {
        env: { ...plain, ...token, ...more },
        terminal: {
          data(terminal, bytes) {
            const before = said;
            said += new TextDecoder().decode(bytes);
            if (said.includes("Type yes:") && !before.includes("Type yes:")) {
              terminal.write(`${answer}\n`);
            }
          },
        },
      });
      if (early) p.terminal?.write(early);
      await p.exited;
      p.terminal?.close();
      return said;
    };
    expect(await tty("sure", {})).toContain("Nothing was started.");
    // Typed before it asked, a yes answers nothing.
    expect(await tty("no", { NODE_ENV: "test" }, "yes\n")).toContain("Nothing was started.");
    expect(await tty("yes", { NODE_ENV: "test" })).toContain("never started");
    expect(await tty("yes", { CI: "1" })).toContain("never started");
    expect(existsSync(started)).toBe(false);
    expect(existsSync(join(dir, "cli/out"))).toBe(false);
  }, 60_000);
});
