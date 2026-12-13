import type { Answer, Item, Project } from "@mockingbird/wire";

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

/**
 * Each question's answer (#419): the labels picked, or the words typed under
 * Other. Typed words take a single choice's place and join a multiple one.
 */
export function withOther(
  choices: Choice[],
  picked: Record<string, string[]>,
  typed: Record<string, string>,
): Record<string, string[]> {
  return Object.fromEntries(
    choices.map((c) => {
      const labels = picked[c.question] ?? [];
      const words = typed[c.question]?.trim();
      if (!words) return [c.question, labels];
      return [c.question, c.multiSelect ? [...labels, words] : [words]];
    }),
  );
}

/** The answer to a question the user put aside: a no, with words the agent can act on. */
export const ASIDE: Answer = {
  allow: false,
  message:
    "The user put the question aside without answering. Carry on without it, or ask in your reply.",
};

/** What the user answered, in words: the label they picked for `question`, or whether they allowed it. */
export function answeredText(answer: Answer, question?: string): string {
  if (!answer.allow) return question === undefined ? "Not allowed" : "Not answered";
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

/**
 * How a tool's row reads: still working, waiting on the user's answer, done,
 * stopped or not. A stopped turn's end carries the steps done before it.
 */
export type Step = {
  state: "running" | "waiting" | "done" | "retried" | "stopped" | "failed";
  /** For a step that failed: the first line of what came back, as its sentence (#404). */
  why?: string;
  done?: string[];
};

/**
 * Each tool row's state by its id. A tool still running when a question after
 * it waits is waiting for the user (#419): the question is what it's held on.
 * In a turn the user stopped (#422), a step cut off reads as stopped: one that
 * failed with nothing said. The turn's end lists the steps that were done. A
 * step that failed and whose next call of the same tool worked in that turn
 * was a retry, not a failure (#404).
 */
export function steps(items: Item[]): Map<string, Step> {
  const out = new Map<string, Step>();
  let turn: Item[] = [];
  for (const item of items) {
    if (item.kind === "user") turn = [];
    turn.push(item);
    if (item.kind === "tool") {
      const why = item.output?.trim().split("\n")[0];
      out.set(
        item.id,
        item.state === "failed" && why
          ? { state: "failed", why: clip(why, 160) }
          : { state: item.state },
      );
      // A call of the same tool that worked makes the failures just before it retries, however many.
      if (item.state === "done") {
        const calls = turn.slice(0, -1).filter((t) => t.kind === "tool" && t.name === item.name);
        for (const before of calls.reverse()) {
          if (before.kind !== "tool" || before.state !== "failed") break;
          out.set(before.id, { state: "retried" });
        }
      }
    }
    if (item.kind === "question" && !item.answer) {
      const held = turn.findLast((i) => i.kind === "tool" && i.state === "running");
      if (held) out.set(held.id, { state: "waiting" });
    }
    if (item.kind === "end" && item.reason === "stopped") {
      const tools = turn.filter((i) => i.kind === "tool");
      for (const tool of tools) {
        if (tool.state === "failed" && !tool.output && out.get(tool.id)?.state !== "retried") {
          out.set(tool.id, { state: "stopped" });
        }
      }
      const done = tools.filter((t) => t.state === "done").map((t) => toolLabel(t.name));
      out.set(item.id, { state: "stopped", done: [...new Set(done)] });
    }
  }
  return out;
}

/** How long the running turn has gone on, in words (#422): from the user's message to `now`. */
export function elapsed(items: Item[], now: number): string {
  const from = items.findLast((i) => i.kind === "user")?.at ?? now;
  const s = Math.max(0, Math.floor((now - from) / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
}

/** The page's title: says so while any conversation waits on the user (#419). */
export function pageTitle(projects: Project[]): string {
  const waiting = projects.some(
    (p) => !p.archived && p.threads.some((t) => t.waiting && !t.archived),
  );
  return waiting ? "Needs you · mockingbird" : "mockingbird";
}

/** Plain names for the tools an agent brings with it, and the engine's one whose name says little (#404). */
const PLAIN: Record<string, string> = {
  AskUserQuestion: "Question for you",
  Bash: "Run a command",
  Read: "Read a file",
  Write: "Write a file",
  Edit: "Change a file",
  MultiEdit: "Change a file",
  Glob: "Find files",
  Grep: "Search in files",
  ToolSearch: "Look up its tools",
  WebFetch: "Open a web page",
  WebSearch: "Search the web",
  Task: "Hand off to a helper",
  Agent: "Hand off to a helper",
  TodoWrite: "Plan the steps",
};

/**
 * A tool's name for a person: a plain one where there is one, else its name
 * without the prefix an agent adds for tools from another program
 * (`mcp__mockingbird__render` is "Render").
 */
export const toolLabel = (name: string) => {
  if (name === "mcp__mockingbird__status") return "Check the setup";
  const bare = name.replace(/^mcp__.*?__/, "");
  return PLAIN[bare] ?? words(bare);
};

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
  return `Working: ${toolLabel(tool.name)}`;
}

const words = (key: string) => {
  const spaced = key
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replaceAll("_", " ")
    .toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
};

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);
