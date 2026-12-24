import { expect, test } from "bun:test";
import type { Answer } from "@mockingbird/wire";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QuestionCard } from "../src/components/question.tsx";
import { Ruler } from "../src/components/video/row.tsx";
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

test("the ruler's middle time sits on the second it names, or isn't there (#951)", () => {
  const ruler = (length: number) => renderToStaticMarkup(createElement(Ruler, { length }));
  const times = (length: number) => ruler(length).match(/\d+:\d\d/g);
  expect(times(7)).toEqual(["0:00", "0:04", "0:07"]);
  expect(Number(ruler(7).match(/left:([\d.]+)%/)?.[1])).toBeCloseTo((4 / 7) * 100, 3);
  expect(ruler(96)).toContain("left:50%");
  // No whole second between the ends.
  expect(times(1)).toEqual(["0:00", "0:01"]);
  expect(times(0.8)).toEqual(["0:00", "0:01"]);
});
