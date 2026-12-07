import { afterEach, expect, describe as group, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { edit, load } from "@mockingbird/timeline";
import {
  git,
  history,
  isProjectRepo,
  merge,
  newThread,
  rollback,
  saveVersion,
  threads,
} from "../src/versions/git.ts";
import { startServer } from "../src/versions/server.ts";
import { describe } from "../src/versions/words.ts";

const dirs: string[] = [];
const temp = () => {
  const d = mkdtempSync(join(tmpdir(), "mb-versions-"));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const base = () => {
  const file = join(temp(), "project.json");
  edit(file, [
    { op: "add", type: "clip", path: "a.mp4", from: 0, to: 4 },
    { op: "add", type: "clip", path: "b.mp4", from: 2, to: 5 },
  ]);
  return file;
};

group("describe", () => {
  test("says each change in words, with the frames before and after", () => {
    const file = base();
    const a = load(file).project;
    edit(file, [
      { op: "trim", id: "c1", from: 1.2 },
      { op: "add", type: "text", text: "Hello", clip: "c2", from: 1, to: 2 },
      { op: "set", captions: {} },
      { op: "move", id: "c2", index: 0 },
    ]);
    const changes = describe(a, load(file).project);
    expect(changes.map((c) => c.text)).toEqual([
      "clip c1 trimmed 1.2s shorter: starts 1.2s later",
      "clips reordered: c2, c1",
      'text "Hello" added at 0:01.0',
      "captions turned on",
    ]);
    expect(changes[0]?.before).toEqual({ path: "a.mp4", t: 0 });
    expect(changes[0]?.after).toEqual({ path: "a.mp4", t: 1.2 });
    // The text is 1 s into c2, which now opens the video: 3 s into b.mp4.
    expect(changes[2]?.after).toEqual({ path: "b.mp4", t: 3 });
  });

  test("a removed clip and a first version", () => {
    const file = base();
    const a = load(file).project;
    edit(file, [{ op: "remove", id: "c2" }]);
    expect(describe(a, load(file).project).map((c) => c.text)).toEqual([
      "clip c2 removed (was at 0:04.0, b.mp4)",
    ]);
    expect(describe(undefined, a)[0]?.text).toBe("clip c1 added at 0:00.0 (a.mp4 0s–4s)");
  });
});

group("versions", () => {
  test("commits each save in words, keeps footage out, threads, merges and rolls back", () => {
    const file = base();
    const dir = join(file, "..");
    writeFileSync(join(dir, "a.mp4"), "not really a video");
    expect(saveVersion(dir, { init: true })).toBe(
      "clip c1 added at 0:00.0 (a.mp4 0s–4s) (+1 more)",
    );
    expect(git(dir, ["ls-files"]).out.trim()).toBe("project.json");

    edit(file, [{ op: "trim", id: "c2", to: 4 }]);
    expect(saveVersion(dir)).toBe("clip c2 trimmed 1s shorter: ends 1s earlier");
    expect(saveVersion(dir)).toBeUndefined(); // nothing changed

    // A thread is its own worktree: the main folder doesn't change while it's edited.
    const idea = newThread(dir, "idea");
    expect(threads(dir).map((t) => t.name)).toEqual(["main", "idea"]);
    expect(readFileSync(join(idea, "a.mp4"), "utf8")).toBe("not really a video"); // footage linked in
    edit(join(idea, "project.json"), [{ op: "add", type: "text", text: "Hi", from: 0, to: 1 }]);
    saveVersion(idea);
    expect(git(idea, ["ls-files"]).out.trim()).toBe("project.json");
    expect(load(file).project.texts).toEqual([]);
    expect(merge(dir, "idea")).toBe("Merged idea.");
    expect(load(file).project.texts.length).toBe(1);

    const { commits } = history(dir);
    expect(rollback(dir, commits[2]?.sha ?? "")).toStartWith("Rolled back to");
    expect(load(file).project.clips[1]?.to).toBe(5);
    expect(history(dir).commits.length).toBe(4);
  });

  test("a conflicting merge changes nothing", () => {
    const file = base();
    const dir = join(file, "..");
    saveVersion(dir, { init: true });
    const other = newThread(dir, "other");
    edit(join(other, "project.json"), [{ op: "trim", id: "c1", to: 3 }]);
    saveVersion(other);
    edit(file, [{ op: "trim", id: "c1", to: 2 }]);
    saveVersion(dir);
    const before = readFileSync(file, "utf8");
    expect(() => merge(dir, "other")).toThrow("nothing was merged");
    expect(readFileSync(file, "utf8")).toBe(before);
    expect(git(dir, ["status", "--porcelain"]).out).toBe("");
  });

  test("never versions a folder inside someone else's repo", () => {
    const outer = temp();
    git(outer, ["init", "-q"]);
    const inner = join(outer, "video");
    mkdirSync(inner);
    expect(isProjectRepo(inner, true)).toBe(false);
    expect(existsSync(join(inner, ".git"))).toBe(false);
  });

  test("no empty versions, names as written, a missing branch said plainly", () => {
    const dir = join(base(), "..");
    saveVersion(dir, { init: true });
    expect(saveVersion(dir, { note: "motion page x.html rendered" })).toBeUndefined();
    writeFileSync(join(dir, "café.html"), "<p>hi</p>");
    expect(saveVersion(dir, { note: "motion page café.html rendered" })).toBe(
      "motion page café.html rendered",
    );
    expect(git(dir, ["log", "-1", "--format=%b"]).out.trim()).toBe("- café.html added");
    expect(() => merge(dir, "gone")).toThrow("gone");
    expect(() => merge(dir, "gone")).not.toThrow("same lines");
  });

  test("the temp folder itself is never versioned", () => {
    expect(isProjectRepo(tmpdir(), true)).toBe(false);
  });

  test("bad branch names and commits are refused before git sees them", () => {
    const dir = join(base(), "..");
    saveVersion(dir, { init: true });
    expect(() => newThread(dir, "--force")).toThrow("isn't a branch name");
    expect(() => rollback(dir, "HEAD~1")).toThrow("isn't a commit");
  });
});

group("server", () => {
  test("each thread keeps its own conversation and runs its agent in its own worktree", async () => {
    const dir = join(base(), "..");
    saveVersion(dir, { init: true });
    // A stand-in agent: prints the folder it ran in, then the prompt (after "--").
    const agent = ["sh", "-c", 'pwd; echo "$2"', "agent"];
    const server = startServer({ dir, host: "127.0.0.1", port: 0, agents: [agent] });
    try {
      const post = (path: string, body: object) =>
        fetch(`http://127.0.0.1:${server.port}${path}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
      expect((await post("/api/thread", { name: "idea" })).status).toBe(200);
      const said = await (await post("/api/agent", { thread: "idea", prompt: "hello" })).text();
      expect(said).toContain("mockingbird-threads/idea");
      const state = async (t: string) =>
        (await (await fetch(`http://127.0.0.1:${server.port}/api/state?thread=${t}`)).json()) as {
          threads: { name: string }[];
          chat: { who: string; text: string }[];
        };
      const idea = await state("idea");
      expect(idea.threads.map((t) => t.name)).toEqual(["main", "idea"]);
      expect(idea.chat.map((m) => m.who)).toEqual(["you", "agent"]);
      expect(idea.chat[1]?.text).toContain("hello");
      expect((await state("main")).chat).toEqual([]);
    } finally {
      server.stop(true);
    }
  });

  test("with a token, every request needs it; writes need JSON", async () => {
    const dir = join(base(), "..");
    saveVersion(dir, { init: true });
    const server = startServer({ dir, host: "127.0.0.1", port: 0, token: "s3cret", agents: [] });
    try {
      const url = `http://127.0.0.1:${server.port}`;
      expect((await fetch(`${url}/api/state`)).status).toBe(403);
      expect((await fetch(`${url}/api/state?token=s3cret`)).status).toBe(403); // only the page takes ?token=
      const page = await fetch(`${url}/?token=s3cret`);
      expect(page.headers.get("set-cookie")).toContain(
        "mb_token=s3cret; HttpOnly; SameSite=Strict",
      );
      const auth = { authorization: "Bearer s3cret" };
      const state = (await (await fetch(`${url}/api/state`, { headers: auth })).json()) as {
        thread: string;
      };
      expect(state.thread).toBe("main");
      const form = await fetch(`${url}/api/thread`, {
        method: "POST",
        headers: auth,
        body: "name=x",
      });
      expect(form.status).toBe(404);
    } finally {
      server.stop(true);
    }
  });
});
