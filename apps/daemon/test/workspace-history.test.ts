import { afterEach, expect, spyOn, test } from "bun:test";
import {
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
import { join } from "node:path";
import { edit } from "@mockingbird/timeline";
import { initProject, keep, newThread, saveVersion } from "@mockingbird/versions";
import { walkedInto } from "../../../packages/versions/test/walks-in.ts";
import { histories, state } from "../src/workspace/history.ts";

/** A thread's versions are read from git once for each state of it, not at every fetch (#559). */

const dirs: string[] = [];
const temp = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-history-")));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

test("the answer is kept until the thread or its project changes", async () => {
  const project = join(temp(), "Film");
  const file = join(project, "videos", "Film", "project.json");
  edit(file, [{ op: "add", type: "clip", path: "a.mp4", from: 0, to: 2 }]);
  initProject(project);
  saveVersion(project);
  const thread = newThread(project, "one", join(temp(), "threads"));
  const mine = join(thread, "videos", "Film", "project.json");
  const history = histories(31);
  const ask = () => history("one", thread, project);

  const first = await ask();
  expect(first.list.length).toBe(1);
  expect(first).toMatchObject({ dirty: false, keeping: { canKeep: false } });
  // Nothing changed: the same answer, not one read again.
  expect(await ask()).toBe(first);

  // Unsaved work in the thread, then a version of it.
  edit(mine, [{ op: "trim", id: "c1", to: 1 }]);
  const unsaved = await ask();
  expect(unsaved).toMatchObject({ dirty: true, keeping: { canKeep: true } });
  saveVersion(thread);
  const saved = await ask();
  expect(saved.list.length).toBe(2);
  expect(saved).toMatchObject({ dirty: false, keeping: { canKeep: true, current: false } });
  expect(await ask()).toBe(saved);

  // Kept: the project changed, and the thread's own version didn't.
  keep(thread, "one");
  const kept = await ask();
  expect(kept.keeping).toEqual({ canKeep: false, current: true });
  expect(kept.inVideo).toBe(kept.list[0]?.id);

  // A file changed by hand in the project's own folder.
  writeFileSync(file, `${JSON.stringify({ version: 1, clips: [] })}\n`);
  expect((await ask()).keeping.current).toBe(false);
});

test("when git can't say what changed, the answer is read again and never kept", () => {
  const project = join(temp(), "Film");
  const file = join(project, "videos", "Film", "project.json");
  edit(file, [{ op: "add", type: "clip", path: "a.mp4", from: 0, to: 2 }]);
  initProject(project);
  saveVersion(project);
  const thread = newThread(project, "one", join(temp(), "threads"));
  // As when git can't be started: the same nothing before a change and after it.
  const history = histories(31, () => undefined);
  expect(history("one", thread, project).list.length).toBe(1);
  edit(join(thread, "videos", "Film", "project.json"), [{ op: "trim", id: "c1", to: 1 }]);
  saveVersion(thread);
  expect(history("one", thread, project).list.length).toBe(2);
});

test("an answer read while the files changed isn't kept under the state from before", () => {
  const project = join(temp(), "Film");
  const file = join(project, "videos", "Film", "project.json");
  edit(file, [{ op: "add", type: "clip", path: "a.mp4", from: 0, to: 2 }]);
  initProject(project);
  saveVersion(project);
  const thread = newThread(project, "one", join(temp(), "threads"));
  const mine = join(thread, "videos", "Film", "project.json");
  const saved = readFileSync(mine);
  // The agent's own engine changes the file just after git was asked, and puts it back later.
  let meddle = true;
  const history = histories(31, (dir) => {
    const said = state(dir);
    if (meddle && dir === thread) edit(mine, [{ op: "trim", id: "c1", to: 1 }]);
    meddle = false;
    return said;
  });
  expect(history("one", thread, project).dirty).toBe(true);
  writeFileSync(mine, saved);
  expect(history("one", thread, project).dirty).toBe(false);
});

test("a fresh answer is seven git runs at most, with unsaved work in both folders too (#619)", () => {
  const project = join(temp(), "Film");
  const file = join(project, "videos", "Film", "project.json");
  edit(file, [{ op: "add", type: "clip", path: "a.mp4", from: 0, to: 2 }]);
  initProject(project);
  saveVersion(project);
  const thread = newThread(project, "one", join(temp(), "threads"));
  const mine = join(thread, "videos", "Film", "project.json");
  edit(mine, [{ op: "trim", id: "c1", to: 1 }]);
  saveVersion(thread);
  const history = histories(31);
  const runs = spyOn(Bun, "spawnSync");
  try {
    // Each folder's state before and after, one walk of each folder's history, and the videos
    // the thread's versions changed (#987), which unsaved work makes no matter.
    const clean = history("one", thread, project);
    expect(clean.keeping).toEqual({ canKeep: true, current: false });
    expect(runs).toHaveBeenCalledTimes(7);
    runs.mockClear();
    edit(mine, [{ op: "trim", id: "c1", to: 0.5 }]);
    edit(file, [{ op: "trim", id: "c1", to: 1.5 }]);
    const dirty = history("one", thread, project);
    expect(dirty.dirty).toBe(true);
    expect(dirty.keeping.canKeep).toBe(true);
    expect(dirty.inVideo).toBeUndefined();
    expect(runs).toHaveBeenCalledTimes(7);
  } finally {
    runs.mockRestore();
  }
});

test("a file in a linked folder isn't unsaved work, as git on Windows says it is (#865)", () => {
  const project = join(temp(), "Film");
  const file = join(project, "videos", "Film", "project.json");
  edit(file, [{ op: "add", type: "clip", path: "a.mp4", from: 0, to: 2 }]);
  initProject(project);
  saveVersion(project);
  symlinkSync(temp(), join(project, "videos", "Away"), "junction");
  const said = (entry: string) => (dir: string) => `${state(dir)}${entry}\0`;
  const dirty = (entry: string) => histories(31, said(entry))("main", project).dirty;
  const ids = `${"0".repeat(40)} ${"0".repeat(40)}`;
  expect(dirty("? videos/Away/project.json")).toBe(false);
  expect(dirty(`1 .M N... 100644 100644 100644 ${ids} videos/Away/my page.html`)).toBe(true); // the next save takes it out
  expect(dirty("? videos/Film/my page.html")).toBe(true);
  expect(dirty(`1 .M N... 100644 100644 100644 ${ids} videos/Film/my page.html`)).toBe(true);
});

test("a folder that became a link is seen, though git on Windows says nothing changed (#865)", () => {
  const project = join(temp(), "Film");
  const pages = join("videos", "Film", "pages");
  edit(join(project, "videos", "Film", "project.json"), [
    { op: "add", type: "clip", path: "a.mp4", from: 0, to: 2 },
  ]);
  mkdirSync(join(project, pages));
  writeFileSync(join(project, pages, "a.html"), "v1");
  initProject(project);
  saveVersion(project);
  const thread = newThread(project, "one", join(temp(), "threads"));
  walkedInto(() => {
    const history = histories(31);
    const ask = () => history("one", thread, project);
    const was = ask();
    expect(was).toMatchObject({ dirty: false, keeping: { canKeep: false } });
    expect(ask()).toBe(was);
    const away = join(temp(), "away");
    renameSync(join(thread, pages), away);
    symlinkSync(away, join(thread, pages), "junction");
    const why = expect.stringContaining('"videos/Film/pages" in this thread is a link');
    expect(ask()).toMatchObject({ dirty: true, keeping: { canKeep: false, refused: why } });
    rmSync(join(thread, pages));
    renameSync(away, join(thread, pages));
    expect(ask()).toMatchObject({ dirty: false, keeping: { canKeep: false } });
    expect(ask().keeping.refused).toBeUndefined();
  });
});

test("a file a page or an effect names is seen when it comes, though git says nothing of it (#867)", () => {
  for (const [page, late] of [
    ['<img src="late.png">', "late.png"],
    ["<style>i { background: url(img/late%20one.png) }</style>", "img/late one.png"],
    ['<script>load("scan.png")</script>', "scan.png"],
    ["", "look.cube"],
  ] as const) {
    const project = join(temp(), "Film");
    const film = (dir: string, name: string) => join(dir, "videos", "Film", name);
    edit(film(project, "project.json"), [
      { op: "add", type: "clip", path: "a.mp4", from: 0, to: 2 },
      { op: "add", type: "insert", path: "title.html", from: 0, to: 1 },
    ]);
    if (!page) {
      const text = JSON.parse(readFileSync(film(project, "project.json"), "utf8"));
      text.clips[0].effects = [{ name: "lut", file: late }];
      writeFileSync(film(project, "project.json"), JSON.stringify(text));
    }
    writeFileSync(film(project, "title.html"), page);
    initProject(project);
    saveVersion(project);
    const thread = newThread(project, "one", join(temp(), "threads"));
    const history = histories(31);
    const ask = () => history("one", thread, project);
    expect(ask().keeping.canKeep).toBe(false);
    mkdirSync(join(film(thread, late), ".."), { recursive: true });
    writeFileSync(film(thread, late), "late");
    expect([late, ask().keeping.canKeep]).toEqual([late, true]);
  }
});

test("a page that names only what's there, or on the web, has its answer kept", () => {
  const project = join(temp(), "Film");
  const film = (name: string) => join(project, "videos", "Film", name);
  edit(film("project.json"), [
    { op: "add", type: "clip", path: "a.mp4", from: 0, to: 2 },
    { op: "add", type: "insert", path: "title.html", from: 0, to: 1 },
  ]);
  writeFileSync(film("logo.png"), "1");
  writeFileSync(
    film("title.html"),
    '<img src="logo.png"><img src="https://example.com/x.png"><img src="//example.com/y.png"><script src="gone.js"></script><p>Save it as a.png, or b.jpg.</p>',
  );
  initProject(project);
  saveVersion(project);
  const thread = newThread(project, "one", join(temp(), "threads"));
  const history = histories(31);
  const was = history("one", thread, project);
  expect(history("one", thread, project)).toBe(was);
});

test("a page naming a missing picture among many is read once, until the picture is there (#1203)", () => {
  const project = join(temp(), "Film");
  const videos = join(project, "videos", "Film");
  const file = join(videos, "project.json");
  edit(file, [{ op: "add", type: "clip", path: "title.html", from: 0, to: 2 }]);
  const names = [...Array(1500).keys()].map((n) => `${n}.png`);
  for (const name of names) writeFileSync(join(videos, name), name);
  const imgs = [...names, "late.png"].map((n) => `<img src="${n}">`).join("");
  writeFileSync(join(videos, "title.html"), imgs);
  initProject(project);
  saveVersion(project);
  const thread = newThread(project, "one", join(temp(), "threads"));
  const history = histories(31);
  const ask = () => history("one", thread, project);

  const first = ask();
  expect(first.keeping.canKeep).toBe(false);
  expect(ask()).toBe(first); // not read again
  writeFileSync(join(thread, "videos", "Film", "late.png"), "here");
  const next = ask();
  expect(next).not.toBe(first);
  expect(next.keeping.canKeep).toBe(true);
}, 60_000);

test("a page naming what can't be a file is answered, and the answer kept", () => {
  const project = join(temp(), "Film");
  const videos = join(project, "videos", "Film");
  const names = ["logo.png/x.png", `${"a".repeat(300)}.png`, `${"d/".repeat(700)}x.png`, "%00.png"];
  edit(join(videos, "project.json"), [
    { op: "add", type: "clip", path: "title.html", from: 0, to: 2 },
  ]);
  writeFileSync(join(videos, "logo.png"), "1");
  writeFileSync(join(videos, "title.html"), names.map((n) => `<img src="${n}">`).join(""));
  initProject(project);
  saveVersion(project);
  const thread = newThread(project, "one", join(temp(), "threads"));
  const history = histories(31);
  const ask = () => history("one", thread, project);
  Bun.sleepSync(100); // files changed during an ask aren't kept

  const first = ask();
  expect(ask()).toBe(first);
  // What was under a file is there once a folder takes its place.
  const logo = join(thread, "videos", "Film", "logo.png");
  rmSync(logo, { force: true });
  mkdirSync(logo);
  writeFileSync(join(logo, "x.png"), "here");
  expect(ask()).not.toBe(first);
});
