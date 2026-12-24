import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { answerTo, converse, workspaceCommand } from "./conversation.ts";

/** The runner of one conversation, on the real server with a scripted agent (#1025). */
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const talk = (does: string, minutes = 1) => {
  const dir = mkdtempSync(join(tmpdir(), "mb-talk-"));
  dirs.push(dir);
  return converse({
    command: [process.execPath, join(import.meta.dir, "shots/fixture-server.ts"), does],
    env: {
      ...(process.env as Record<string, string>),
      MOCKINGBIRD_HOME: join(dir, "home"),
      MOCKINGBIRD_PROJECTS: join(dir, "projects"),
    },
    cwd: dir,
    text: "Make it",
    agent: "scripted",
    minutes,
  });
};
// `sleep` and process signals, as the fixture uses them, aren't on Windows.
const posix = test.skipIf(process.platform === "win32");

posix("an agent asking for tools and choices gets a yes and 'You choose'", async () => {
  const c = await talk("permission");
  expect([c.end, c.asked]).toEqual(["finished", { permissions: 1, questions: 2 }]);
  const said = c.items.findLast((i) => i.kind === "text" && i.text.startsWith("["));
  const [tool, choice, look] = JSON.parse(said?.kind === "text" ? said.text : "[]");
  expect(tool).toEqual({ allow: true });
  expect(choice.input.answers).toEqual({ "Which colour?": "You choose." });
  expect(look).toEqual({ allow: true });
  // The board is newer in no way that counts: the clip is the video.
  expect(new TextDecoder().decode(c.clip)).toEndWith("moovshot.mp4");
  expect(c.costUsd).toBe(0.5);
});

posix("a question in plain words is answered, and then there's a clip", async () => {
  const c = await talk("ask");
  expect([c.end, c.asked.questions, !!c.clip]).toEqual(["finished", 1, true]);
});

posix("no clip, a turn that fails, one that runs out of time, a server that dies", async () => {
  const [none, fail, late, dead] = await Promise.all([
    talk("none"),
    talk("fail"),
    talk("hang", 0.02),
    talk("die").catch((e: Error) => e.message),
  ]);
  expect([none.end, none.clip]).toEqual(["finished", undefined]);
  expect([fail.end, fail.error]).toEqual(["failed", "Please run /login"]);
  expect([late.end, late.clip]).toEqual(["late", undefined]);
  expect(dead).toContain("stopped before the conversation ended");
});

test("a server that doesn't start says why", async () => {
  const command = [process.execPath, "-e", "console.error('no such port'); process.exit(1)"];
  const env = process.env as Record<string, string>;
  const at = { command, env, cwd: tmpdir(), text: "", agent: "scripted", minutes: 1 };
  await expect(converse(at)).rejects.toThrow("no such port");
});

test("a test can't make the command that starts a real agent", () => {
  expect(() => workspaceCommand("/x")).toThrow("never started");
  expect(answerTo({ tool: "Bash", input: {} })).toEqual({ allow: true });
});
