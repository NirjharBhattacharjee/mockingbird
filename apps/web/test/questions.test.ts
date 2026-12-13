import { describe, expect, test } from "bun:test";
import type { Item, Project } from "@mockingbird/wire";
import {
  ASIDE,
  answerChoices,
  answeredText,
  choicesOf,
  doing,
  elapsed,
  pageTitle,
  steps,
  summarize,
  toolLabel,
  withOther,
} from "../src/lib/questions.ts";
import { composing, fileName } from "../src/lib/utils.ts";

const input = {
  questions: [
    {
      question: "Which look?",
      header: "Look",
      multiSelect: false,
      options: [{ label: "Warm", description: "Film grain" }, { label: "Clean" }],
    },
    {
      question: "Which platforms?",
      header: "Where",
      multiSelect: true,
      options: [{ label: "Instagram" }, { label: "TikTok" }],
    },
  ],
};

describe("AskUserQuestion", () => {
  test("its questions are read from the input", () => {
    expect(choicesOf("AskUserQuestion", input)?.map((c) => c.question)).toEqual([
      "Which look?",
      "Which platforms?",
    ]);
  });

  test("any other tool, or a malformed input, is a plain question", () => {
    expect(choicesOf("Bash", input)).toBeUndefined();
    expect(choicesOf("AskUserQuestion", {})).toBeUndefined();
    expect(choicesOf("AskUserQuestion", { questions: [{ question: "x" }] })).toBeUndefined();
  });

  test("an answer keeps the input and adds each question's labels, joined for multi-select", () => {
    const answer = answerChoices(input, {
      "Which look?": ["Warm"],
      "Which platforms?": ["Instagram", "TikTok"],
    });
    expect(answer).toEqual({
      allow: true,
      input: {
        ...input,
        answers: { "Which look?": "Warm", "Which platforms?": "Instagram, TikTok" },
      },
    });
    expect(answeredText(answer, "Which platforms?")).toBe("Instagram, TikTok");
  });

  test("a plain answer reads as allowed or not", () => {
    expect(answeredText({ allow: true })).toBe("Allowed");
    expect(answeredText({ allow: false })).toBe("Not allowed");
  });

  test("words typed under Other are the answer: in a single choice's place, beside multiple ones (#419)", () => {
    const choices = choicesOf("AskUserQuestion", input) ?? [];
    const answers = withOther(
      choices,
      { "Which look?": ["Warm"], "Which platforms?": ["TikTok"] },
      { "Which look?": "  Sam Rivera  ", "Which platforms?": "YouTube" },
    );
    expect(answers).toEqual({
      "Which look?": ["Sam Rivera"],
      "Which platforms?": ["TikTok", "YouTube"],
    });
    const answer = answerChoices(input, answers);
    expect(answeredText(answer, "Which look?")).toBe("Sam Rivera");
    // Nothing typed, or only spaces: the picks stand.
    expect(withOther(choices, { "Which look?": ["Warm"] }, { "Which look?": " " })).toEqual({
      "Which look?": ["Warm"],
      "Which platforms?": [],
    });
  });

  test("a question put aside is a no the agent can read, and reads as not answered", () => {
    expect(ASIDE.allow).toBe(false);
    expect(ASIDE.allow === false && ASIDE.message).toMatch(/without answering/);
    expect(answeredText(ASIDE, "Which look?")).toBe("Not answered");
  });
});

describe("a conversation's steps", () => {
  let n = 0;
  const item = (i: object) => ({ id: `i${++n}`, at: 0, ...i }) as Item;
  const tool = (name: string, state: string, output?: string) =>
    item({ kind: "tool", name, state, input: {}, ...(output && { output }) });

  test("a tool held on an unanswered question waits for the user (#419)", () => {
    const asking = tool("AskUserQuestion", "running");
    const other = tool("Bash", "running");
    const list = [
      item({ kind: "user", text: "go" }),
      other,
      asking,
      item({ kind: "question", title: "Which?", tool: "AskUserQuestion", input: {} }),
    ];
    expect(steps(list).get(asking.id)).toEqual({ state: "waiting" });
    expect(steps(list).get(other.id)).toEqual({ state: "running" });
    // Once answered it's working again.
    const answered = list.with(3, { ...(list[3] as object), answer: { allow: true } } as Item);
    expect(steps(answered).get(asking.id)).toEqual({ state: "running" });
  });

  test("in a stopped turn, the step cut off reads as stopped, and the end lists what was done (#422)", () => {
    const done = tool("mcp__mockingbird__transcribe", "done");
    const failed = tool("mcp__mockingbird__look", "failed", "unit is 5 characters");
    const cut = tool("mcp__mockingbird__render", "failed");
    const end = item({ kind: "end", reason: "stopped" });
    const list = [item({ kind: "user", text: "go" }), done, failed, cut, end];
    const s = steps(list);
    expect(s.get(cut.id)).toEqual({ state: "stopped" });
    // One that said what went wrong before the stop still failed.
    expect(s.get(failed.id)?.state).toBe("failed");
    expect(s.get(end.id)).toEqual({ state: "stopped", done: ["Transcribe"] });
    // The same rows in a turn that failed on its own are failures.
    const own = steps([...list.slice(0, 4), item({ kind: "end", reason: "failed" })]);
    expect(own.get(cut.id)?.state).toBe("failed");
  });

  test("a step that worked when tried again was a retry; one that stays failed says why (#404)", () => {
    const first = tool(
      "mcp__mockingbird__render",
      "failed",
      "drop `captionStyle`\nmore for the agent",
    );
    const again = tool("mcp__mockingbird__render", "done");
    const look = tool(
      "mcp__mockingbird__look",
      "failed",
      "  board.stat.unit is 5 characters; keep it to 4 ",
    );
    const list = [item({ kind: "user", text: "go" }), first, look, again];
    const s = steps(list);
    expect(s.get(first.id)).toEqual({ state: "retried" });
    expect(s.get(again.id)).toEqual({ state: "done" });
    expect(s.get(look.id)).toEqual({
      state: "failed",
      why: "board.stat.unit is 5 characters; keep it to 4",
    });
    // Only a success in the same turn makes it a retry.
    const later = steps([
      item({ kind: "user", text: "go" }),
      first,
      item({ kind: "user", text: "again" }),
      again,
    ]);
    expect(later.get(first.id)).toEqual({ state: "failed", why: "drop `captionStyle`" });
    // A tool still running hasn't made it a retry yet.
    expect(steps([first, tool("mcp__mockingbird__render", "running")]).get(first.id)?.state).toBe(
      "failed",
    );
  });

  test("a run of failures before a call that worked are all retries", () => {
    const edit = (state: string, output?: string) => tool("Edit", state, output);
    const [one, two, works] = [edit("failed", "a"), edit("failed", "b"), edit("done")];
    const s = steps([item({ kind: "user", text: "go" }), one, two, works]);
    expect(s.get(one.id)).toEqual({ state: "retried" });
    expect(s.get(two.id)).toEqual({ state: "retried" });
    // It stops at a call that worked: the failure before that one has its own success.
    const [early, ok, late, ok2] = [
      edit("failed", "x"),
      edit("done"),
      edit("failed", "y"),
      edit("done"),
    ];
    const t = steps([item({ kind: "user", text: "go" }), early, ok, late, ok2]);
    expect(t.get(early.id)).toEqual({ state: "retried" });
    expect(t.get(late.id)).toEqual({ state: "retried" });
  });

  test("a failure counts as retried only when a later call of that tool worked", () => {
    const render = (state: string, output?: string) =>
      tool("mcp__mockingbird__render", state, output);
    const first = render("failed", "no captions\nmore");
    const second = render("failed", "still no captions");
    const works = render("done");
    const s = steps([item({ kind: "user", text: "go" }), first, second, works]);
    expect(s.get(second.id)).toEqual({ state: "retried" });
    expect(s.get(first.id)).toEqual({ state: "retried" });
    // A success of some other tool is no retry.
    const bash = tool("Bash", "done");
    expect(steps([first, bash]).get(first.id)?.state).toBe("failed");
  });

  test("in a stopped turn, a last tool that failed with output keeps its reason (#422)", () => {
    const last = tool("mcp__mockingbird__look", "failed", "unit is 5 characters");
    const s = steps([
      item({ kind: "user", text: "go" }),
      last,
      item({ kind: "end", reason: "stopped" }),
    ]);
    expect(s.get(last.id)).toEqual({ state: "failed", why: "unit is 5 characters" });
  });

  test("in a stopped turn, a step that was retried stays retried; only the cut-off one stops", () => {
    const failed = tool("mcp__mockingbird__render", "failed");
    const worked = tool("mcp__mockingbird__render", "done");
    const cut = tool("Bash", "failed");
    const s = steps([
      item({ kind: "user", text: "go" }),
      failed,
      worked,
      cut,
      item({ kind: "end", reason: "stopped" }),
    ]);
    expect(s.get(failed.id)).toEqual({ state: "retried" });
    expect(s.get(cut.id)).toEqual({ state: "stopped" });
  });

  test("an input method's confirming Enter is composing, including Safari's keyCode 229", () => {
    expect(composing({ isComposing: true, keyCode: 13 })).toBe(true);
    expect(composing({ isComposing: false, keyCode: 229 })).toBe(true);
    expect(composing({ isComposing: false, keyCode: 13 })).toBe(false);
  });

  test("a turn's time counts from the user's message", () => {
    const list = [item({ kind: "user", text: "go", at: 1_000 })];
    expect(elapsed(list, 43_500)).toBe("42 s");
    expect(elapsed(list, 1_000 + 65_000)).toBe("1 min 5 s");
    expect(elapsed([], 5)).toBe("0 s");
  });

  test("the page's title says when a conversation waits", () => {
    const project = (waiting: boolean, archived = false) =>
      ({
        id: "p",
        name: "p",
        dir: "",
        videos: [],
        archived,
        threads: [
          {
            id: "t",
            project: "p",
            title: "",
            agent: "a",
            running: waiting,
            waiting,
            archived: false,
            updatedAt: 0,
          },
        ],
      }) as Project;
    expect(pageTitle([project(false)])).toBe("mockingbird");
    expect(pageTitle([project(false), project(true)])).toBe("Needs you · mockingbird");
    expect(pageTitle([project(true, true)])).toBe("mockingbird");
  });
});

describe("words for people", () => {
  test("a tool's input becomes short lines", () => {
    expect(summarize({ outFile: "renders/a.mp4", width: 1080 })).toEqual([
      "Out file: renders/a.mp4",
      "Width: 1080",
    ]);
    expect(summarize({ text: "x".repeat(300) })[0]).toHaveLength(6 + 160 + 1);
    expect(summarize(undefined)).toEqual([]);
  });

  test("a tool from another program loses its prefix", () => {
    expect(toolLabel("mcp__mockingbird__render")).toBe("Render");
    expect(toolLabel("mcp__plugin_mockingbird_mockingbird__audio_stats")).toBe("Audio stats");
    // The agent's own tools, and a name that says little, get plain names (#404).
    expect(toolLabel("Bash")).toBe("Run a command");
    expect(toolLabel("ToolSearch")).toBe("Look up its tools");
    expect(toolLabel("mcp__mockingbird__status")).toBe("Check the setup");
    // Another program's own `status` isn't the engine's.
    expect(toolLabel("mcp__other__status")).toBe("Status");
    expect(toolLabel("SomethingNew")).toBe("Something new");
  });

  test("what the agent is doing: a render, a review, another tool, or working it out", () => {
    const tool = (name: string, input: object, state = "running") =>
      ({ id: name, at: 0, kind: "tool", name, state, input }) as Item;
    expect(doing([])).toBe("Working");
    expect(doing([tool("mcp__mockingbird__render", { project: "p" })])).toBe("Rendering the video");
    expect(doing([tool("mcp__mockingbird__render", { draft: true })])).toBe("Making a preview");
    expect(doing([tool("Task", { subagent_type: "mockingbird:reviewer" })])).toBe(
      "Reviewing the video",
    );
    // "preview" has "review" in it, and a description is free text: neither is a review.
    expect(doing([tool("Bash", { description: "Render a preview frame" })])).toBe(
      "Working: Run a command",
    );
    expect(doing([tool("mcp__t3-code__preview_snapshot", {})])).toBe("Working: Preview snapshot");
    expect(doing([tool("mcp__mockingbird__transcribe", {})])).toBe("Working: Transcribe");
    // A tool that finished isn't what it's doing now.
    expect(doing([tool("mcp__mockingbird__render", {}, "done")])).toBe("Working");
  });

  test("a file shows by its name, never its folder", () => {
    expect(fileName("/Users/me/.mockingbird/uploads/take1.mov")).toBe("take1.mov");
    expect(fileName("C:\\footage\\take2.mov")).toBe("take2.mov");
  });
});
