import { describe, expect, test } from "bun:test";
import type { Item } from "@mockingbird/wire";
import {
  answerChoices,
  answeredText,
  choicesOf,
  doing,
  summarize,
  toolLabel,
} from "../src/lib/questions.ts";
import { fileName } from "../src/lib/utils.ts";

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
    expect(toolLabel("Bash")).toBe("Bash");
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
    expect(doing([tool("Bash", { description: "Render a preview frame" })])).toBe("Working: Bash");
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
