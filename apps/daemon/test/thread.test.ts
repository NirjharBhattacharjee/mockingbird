import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, posix, win32 } from "node:path";
import type { Host, Motion } from "../src/motion/run.ts";
import { motionTools } from "../src/motion/tools.ts";
import { editInThread, renderInThread, threadOf } from "../src/project/thread.ts";
import { screenTools } from "../src/screen/tools.ts";

// Windows paths are checked with path.win32 so every OS runs them (#399).
const win = { MOCKINGBIRD_HOME: "C:\\Users\\me\\AppData\\Local\\Temp\\mb\\home" };
const nix = { MOCKINGBIRD_HOME: "/tmp/mb/home" };

test("a project outside any thread isn't in one, on another drive too", () => {
  expect(threadOf(win, "D:\\a\\mockingbird\\mockingbird", win32)).toBeUndefined();
  expect(threadOf(win, "C:\\Users\\me\\AppData\\Local\\Temp\\mb-bed", win32)).toBeUndefined();
  expect(threadOf(nix, "/tmp/mb-bed", posix)).toBeUndefined();
});

test("a folder named threads that isn't <home>/threads isn't a thread", () => {
  expect(threadOf(win, "D:\\work\\threads\\show\\one", win32)).toBeUndefined();
  expect(
    threadOf(win, "C:\\Users\\me\\AppData\\Local\\Temp\\mb\\threads\\show\\one", win32),
  ).toBeUndefined();
  expect(threadOf(nix, "/work/threads/show/one", posix)).toBeUndefined();
  expect(threadOf(nix, "/tmp/mb/home/threads/show", posix)).toBeUndefined();
});

test("a real thread folder, or a folder inside one, is the thread", () => {
  const home = win.MOCKINGBIRD_HOME;
  expect(threadOf(win, `${home}\\threads\\show\\one\\videos`, win32)).toBe(
    `${home}\\threads\\show\\one`,
  );
  expect(threadOf(nix, "/tmp/mb/home/threads/show/one", posix)).toBe(
    "/tmp/mb/home/threads/show/one",
  );
  expect(threadOf({ ...nix, MOCKINGBIRD_THREAD: "/t" }, "/elsewhere", posix)).toBe("/t");
});

test("a folder whose name starts with .. is inside the thread, the folder above isn't", () => {
  expect(threadOf(nix, "/tmp/mb/home/threads/show/..drafts", posix)).toBe(
    "/tmp/mb/home/threads/show/..drafts",
  );
  const thread = join(tmpdir(), "mb-no-such-folder", "thread");
  const before = process.env.MOCKINGBIRD_THREAD;
  process.env.MOCKINGBIRD_THREAD = thread;
  try {
    const project = join(thread, "..draft.json");
    expect(() => renderInThread(project, join(thread, "..cut.mp4"))).not.toThrow();
    expect(() => renderInThread(join(thread, "..", "project.json"), undefined)).toThrow();
    expect(() => renderInThread(project, join(thread, ".."))).toThrow();
  } finally {
    if (before === undefined) delete process.env.MOCKINGBIRD_THREAD;
    else process.env.MOCKINGBIRD_THREAD = before;
  }
});

/** A link at `link` to `to`, or false where this system won't make one (Windows without the right). */
function linked(to: string, link: string, type?: "dir" | "file"): boolean {
  try {
    symlinkSync(to, link, type === "dir" && process.platform === "win32" ? "junction" : type);
    return true;
  } catch {
    return false;
  }
}

/** Runs `f` with MOCKINGBIRD_THREAD set to `thread`, or unset. */
function withThread(thread: string | undefined, f: () => void) {
  const before = process.env.MOCKINGBIRD_THREAD;
  if (thread === undefined) delete process.env.MOCKINGBIRD_THREAD;
  else process.env.MOCKINGBIRD_THREAD = thread;
  try {
    f();
  } finally {
    if (before === undefined) delete process.env.MOCKINGBIRD_THREAD;
    else process.env.MOCKINGBIRD_THREAD = before;
  }
}

test("a home reached through a link still finds the thread it was started in", () => {
  const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-thread-")));
  try {
    const home = join(tmp, "home");
    const thread = join(home, "threads", "show", "one");
    mkdirSync(join(thread, "videos"), { recursive: true });
    if (!linked(home, join(tmp, "link"), "dir")) return;
    withThread(undefined, () => {
      const env = { MOCKINGBIRD_HOME: join(tmp, "link") };
      expect(threadOf(env, join(thread, "videos"))).toBe(thread);
    });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("a project file that links outside the thread is refused, a new folder for out isn't", () => {
  const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-thread-")));
  try {
    const thread = join(tmp, "thread");
    const film = join(thread, "videos", "Film");
    mkdirSync(film, { recursive: true });
    writeFileSync(join(tmp, "elsewhere.json"), "{}");
    writeFileSync(join(film, "project.json"), "{}");
    withThread(thread, () => {
      const out = join(film, "new", "folder", "cut.mp4");
      expect(() => renderInThread(join(film, "project.json"), out)).not.toThrow();
      if (!linked(join(tmp, "elsewhere.json"), join(film, "linked.json"), "file")) return;
      expect(() => renderInThread(join(film, "linked.json"), undefined)).toThrow();
      // A link the page lists, to a project file deeper in the thread, still renders.
      mkdirSync(join(film, "sub"));
      writeFileSync(join(film, "sub", "project.json"), "{}");
      if (!linked(join(film, "sub", "project.json"), join(film, "inner.json"), "file")) return;
      expect(() => renderInThread(join(film, "inner.json"), undefined)).not.toThrow();
    });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("only a project file the page lists, and an out where the page looks", () => {
  const thread = join(tmpdir(), "mb-no-such-folder", "thread");
  const film = join(thread, "videos", "Film");
  withThread(thread, () => {
    for (const listed of [
      join(film, "project.json"),
      join(film, "alt.json"),
      join(thread, "a.json"),
    ])
      expect(() => renderInThread(listed, undefined)).not.toThrow();
    const unlisted = [
      join(film, "sub", "alt.json"),
      join(thread, "videos", "a.json"),
      join(thread, "edit.txt"),
      // Its render would go beside it, in a folder the page skips.
      join(thread, "videos", "assets", "project.json"),
    ];
    for (const file of unlisted)
      expect(() => renderInThread(file, undefined)).toThrow(/project files/);
    const project = join(film, "project.json");
    expect(() => renderInThread(project, join(film, "cuts", "one.mp4"))).not.toThrow();
    for (const skipped of ["assets", "footage", "node_modules", ".git"]) {
      expect(() => renderInThread(project, join(film, skipped, "cut.mp4"))).toThrow(/Leave out/);
    }
  });
});

test("in a thread, edit takes only the thread's own project files (#400)", () => {
  const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-thread-")));
  try {
    const thread = join(tmp, "thread");
    const film = join(thread, "videos", "Film");
    const own = join(tmp, "project", "videos", "Film", "project.json");
    mkdirSync(film, { recursive: true });
    mkdirSync(join(tmp, "project", "videos", "Film"), { recursive: true });
    writeFileSync(own, "{}");
    withThread(thread, () => {
      // Its own, and a new one it makes; the edit tool makes a missing file.
      expect(() => editInThread(join(film, "project.json"))).not.toThrow();
      expect(() => editInThread(join(thread, "videos", "Short", "project.json"))).not.toThrow();
      // The project folder's file, named with the thread's copy to edit instead.
      expect(() => editInThread(own)).toThrow(join(film, "project.json"));
      // Deeper than videos/<name>/, where the page doesn't list it.
      expect(() => editInThread(join(film, "sub", "project.json"))).toThrow(/isn't one of its/);
      // The same outside file through a link in the thread.
      if (!linked(own, join(film, "linked.json"), "file")) return;
      expect(() => editInThread(join(film, "linked.json"))).toThrow(/isn't one of its/);
    });
    // Outside a conversation there's nothing to hold it to.
    withThread(undefined, () => expect(() => editInThread(own)).not.toThrow());
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

/** What `f` threw, or "" when it got through; a stand-in `motion` throws "drawn". */
async function refusal(f: () => Promise<unknown>): Promise<string> {
  try {
    await f();
    return "";
  } catch (error) {
    return (error as Error).message;
  }
}

test("in a thread, the tools that write files write only in it (#457, #472)", async () => {
  const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-thread-")));
  const before = process.env.MOCKINGBIRD_THREAD;
  try {
    const thread = join(tmp, "thread");
    const film = join(thread, "videos", "Film");
    const own = join(tmp, "project", "videos", "Film");
    mkdirSync(film, { recursive: true });
    mkdirSync(own, { recursive: true });
    const page = join(film, "page.html");
    const look = join(film, "look.ts");
    writeFileSync(page, "<canvas></canvas>");
    writeFileSync(look, "export default {};");
    writeFileSync(join(own, "page.html"), "<canvas></canvas>");
    writeFileSync(join(own, "look.ts"), "export default {};");
    const footage = join(thread, "footage");
    const linkedFootage = linked(join(tmp, "project"), footage, "dir");
    const motion: Motion = async () => {
      throw new Error("drawn");
    };
    const host = { claim: () => true } as unknown as Host;
    const tools = [...motionTools(motion, host), ...screenTools(motion)];
    const run = (name: string, a: Record<string, unknown>) => () =>
      (tools.find((t) => t.name === name) as (typeof tools)[number]).run(a);
    const board = { title: "A title", points: ["one"] };
    // Each tool's files in the thread, then one written into the project folder's own videos/.
    const cases: [string, Record<string, unknown>, Record<string, unknown>][] = [
      [
        "screen_render",
        { path: join(film, "a.mp4"), out: join(film, "a-screen.mp4") },
        { out: join(own, "a-screen.mp4") },
      ],
      [
        "motion",
        { script: page, out: join(film, "a-motion.mp4") },
        { out: join(own, "a-motion.mp4") },
      ],
      ["motion", { script: page }, { script: join(own, "page.html") }],
      ["look", { file: look, board }, { out: join(own, "board.mp4") }],
      ["look", { file: look, board }, { file: join(own, "look.ts") }],
      ["look", { file: look, board }, { page: join(own, "page.html") }],
      [
        "screen_normalize",
        { path: join(film, "a.mp4"), out: join(film, "a-cfr.mp4") },
        { out: join(own, "a-cfr.mp4") },
      ],
      [
        "screen_watch",
        { path: join(film, "a.mp4"), out: join(film, "sheet.png") },
        { out: join(own, "sheet.png") },
      ],
      [
        "screen_frames",
        { path: join(film, "a.mp4"), times: [0], outDir: join(film, "stills") },
        { outDir: join(own, "stills") },
      ],
    ];
    process.env.MOCKINGBIRD_THREAD = thread;
    for (const [name, mine, outside] of cases) {
      expect(await refusal(run(name, mine))).not.toMatch(/conversation/);
      expect(await refusal(run(name, { ...mine, ...outside }))).toMatch(
        new RegExp(`\`${name}\` writes only in this folder`),
      );
    }
    // A render in a folder the page skips, and one beside footage read through the thread's link.
    expect(
      await refusal(run("motion", { script: page, out: join(film, "assets", "a.mp4") })),
    ).toMatch(/writes only/);
    if (linkedFootage) {
      const video = join(footage, "videos", "Film", "a.mp4");
      expect(await refusal(run("motion", { script: page, path: video }))).toMatch(/writes only/);
      const out = join(film, "b-motion.mp4");
      expect(await refusal(run("motion", { script: page, path: video, out }))).not.toMatch(
        /conversation/,
      );
    }
    // Outside a conversation nothing is checked.
    delete process.env.MOCKINGBIRD_THREAD;
    for (const [name, mine, outside] of cases)
      expect(await refusal(run(name, { ...mine, ...outside }))).not.toMatch(/conversation/);
  } finally {
    if (before === undefined) delete process.env.MOCKINGBIRD_THREAD;
    else process.env.MOCKINGBIRD_THREAD = before;
    rmSync(tmp, { recursive: true, force: true });
  }
});
