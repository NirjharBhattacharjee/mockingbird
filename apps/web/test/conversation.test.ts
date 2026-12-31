import { expect, test } from "bun:test";
import type { Answer } from "@mockingbird/wire";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QuestionCard } from "../src/components/question.tsx";
import { ticks } from "../src/components/video/strip.tsx";
import { type Workspace, WorkspaceContext } from "../src/lib/context.ts";
import { ASIDE, answerChoices } from "../src/lib/questions.ts";

/** A question's card once it's answered, as text. */
function card(
  tool: string,
  input: Record<string, unknown>,
  answer: Answer,
  unanswered?: true,
): string {
  const item = {
    id: "q",
    at: 0,
    kind: "question",
    title: "Render it?",
    tool,
    input,
    answer,
    unanswered,
  } as const;
  return renderToStaticMarkup(
    createElement(
      WorkspaceContext,
      { value: {} as Workspace },
      createElement(QuestionCard, { item, thread: "t" }),
    ),
  ).replace(/<[^>]*>/g, "|");
}

test("a question nobody answered says so once, and never that the user answered (#951)", () => {
  const options = [{ label: "Warm" }, { label: "Cold" }];
  const input = {
    questions: [
      { question: "Which look?", options },
      { question: "Which font?", options },
    ],
  };
  const stopped = card("AskUserQuestion", input, ASIDE);
  expect(stopped).not.toContain("You answered");
  expect(stopped.match(/Not answered/g)).toHaveLength(1);
  expect(stopped).toContain("Which font?");

  const picked = { "Which look?": ["Warm"], "Which font?": ["Cold"] };
  const answered = card("AskUserQuestion", input, answerChoices(input, picked));
  expect(answered).toContain("You answered");
  expect(answered).toContain("|Warm|");
  // Not allowing a tool is an answer.
  const refused = card("Bash", { command: "ls" }, { allow: false });
  expect(refused).toContain("You answered");
  expect(refused).toContain("Not allowed");
});

test("a look's approval or a tool's permission that Stop ended reads Not answered (#1056)", () => {
  for (const tool of ["", "Bash"]) {
    const stopped = card(tool, {}, { allow: false }, true);
    expect(stopped).toContain("Not answered");
    expect(stopped).not.toContain("You answered");
    expect(stopped).not.toMatch(/\|(No|Not allowed)\|/);
  }
  // The user's own No, and a thread saved before the reason was.
  const no = card("", {}, { allow: false });
  expect(no).toContain("You answered");
  expect(no).toContain("|No|");
});

test("the ruler's times are a step apart, down to a tenth of a second, with none cut off at the end (#951)", () => {
  expect(ticks(7, 4)).toEqual([0, 2, 4]);
  expect(ticks(96, 8)).toEqual([0, 12, 24, 36, 48, 60, 72, 84]);
  // The last step is the end's, which says how long it all is.
  expect(ticks(96, 7)).toEqual([0, 15, 30, 45, 60, 75]);
  // Zoomed in far enough, or a very short video. Three tenths are 0.3, not a little more.
  expect(ticks(0.8, 8)).toEqual([0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7]);
  expect(ticks(96, 224).slice(0, 4)).toEqual([0, 0.5, 1, 1.5]);
  // Longer than the longest step has room for.
  expect(ticks(36_000, 4)).toEqual([0, 9000, 18_000, 27_000]);
  // Only those in a part of it, at the same times as in the whole.
  expect(ticks(3600, 720, 0.5, 0.503)).toEqual([1800, 1805, 1810]);
  expect(ticks(96, 7, -0.2, 0.3)).toEqual([0, 15]);
  expect(ticks(96, 7, 0.9, 1.4)).toEqual([75]);
  // With no time at the end, up to it, but for one too near it to be read.
  expect(ticks(96, 7, 0, 1, false)).toEqual([0, 15, 30, 45, 60, 75, 90]);
  expect(ticks(93, 7, 0, 1, false)).toEqual([0, 15, 30, 45, 60, 75]);
});
