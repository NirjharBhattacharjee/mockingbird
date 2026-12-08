import type { Answer, Item } from "@mockingbird/wire";

/** One question of an `AskUserQuestion` item, the way the agent asks it. */
export type Choice = {
  question: string;
  header?: string;
  options: { label: string; description?: string }[];
  multiSelect?: boolean;
};

/** The questions in an `AskUserQuestion` item, or undefined for any other kind of question. */
export function choicesOf(tool: string, input: Record<string, unknown>): Choice[] | undefined {
  if (tool !== "AskUserQuestion" || !Array.isArray(input.questions)) return undefined;
  const all = input.questions.filter(
    (q): q is Choice =>
      typeof q?.question === "string" &&
      Array.isArray(q.options) &&
      q.options.every((o: unknown) => typeof (o as Choice["options"][0])?.label === "string"),
  );
  return all.length ? all : undefined;
}

/** The answer to an `AskUserQuestion`: the input it came with, plus each question's picked labels. */
export function answerChoices(
  input: Record<string, unknown>,
  picked: Record<string, string[]>,
): Answer {
  const answers = Object.fromEntries(
    Object.entries(picked).map(([question, labels]) => [question, labels.join(", ")]),
  );
  return { allow: true, input: { ...input, answers } };
}

/** What the user answered, in words: the label they picked for `question`, or whether they allowed it. */
export function answeredText(answer: Answer, question?: string): string {
  if (!answer.allow) return "Not allowed";
  const answers = answer.input?.answers as Record<string, unknown> | undefined;
  const picked = question === undefined ? undefined : answers?.[question];
  return picked === undefined ? "Allowed" : String(picked);
}

/** A tool's input as short lines a person can read, for a question that asks to run it. */
export function summarize(input: unknown, max = 160): string[] {
  if (input === undefined || input === null) return [];
  if (typeof input !== "object") return [clip(String(input), max)];
  return Object.entries(input as Record<string, unknown>).map(([key, value]) => {
    const text = typeof value === "string" ? value : JSON.stringify(value);
    return `${words(key)}: ${clip(text ?? "", max)}`;
  });
}

/** A tool's name without the prefix an agent adds for tools from another program: `mcp__mockingbird__render` is `render`. */
export const toolLabel = (name: string) => words(name.replace(/^mcp__.*?__/, ""));

/**
 * What the agent is doing while its turn runs (#398), from the newest tool
 * still running: a render or a review in words of its own, any other tool by
 * name, and with none running, working it out.
 */
export function doing(items: Item[]): string {
  const tool = items.findLast((i) => i.kind === "tool" && i.state === "running");
  if (tool?.kind !== "tool") return "Working";
  const name = tool.name.replace(/^mcp__.*?__/, "");
  const input = (tool.input ?? {}) as Record<string, unknown>;
  if (name === "render" || name === "screen_render") {
    return input.draft ? "Making a preview" : "Rendering the video";
  }
  // A subagent: Claude names the kind it starts, such as mockingbird's reviewer.
  // Whole word starts only, so "preview" isn't a review, and never the free-text description.
  if (/\breview/i.test(`${name} ${input.subagent_type ?? ""}`)) {
    return "Reviewing the video";
  }
  return `Working: ${toolLabel(name)}`;
}

const words = (key: string) => {
  const spaced = key
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replaceAll("_", " ")
    .toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
};

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);
