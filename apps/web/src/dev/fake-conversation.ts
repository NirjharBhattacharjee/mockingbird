import type { Item } from "@mockingbird/wire";

/** The fake server's two conversations: one with every kind of item, and a look waiting on the user. */

/** An item before it has an id and a time. */
export type Draft = Item extends infer I ? (I extends Item ? Omit<I, "id" | "at"> : never) : never;

const ASK = {
  questions: [
    {
      question: "Which look should the short have?",
      header: "Look",
      multiSelect: false,
      options: [
        { label: "Bright and clean", description: "White captions, soft daylight grade" },
        { label: "Warm film", description: "Grain, warm highlights, serif titles" },
        { label: "Bold and punchy", description: "Big yellow captions, quick zooms" },
      ],
    },
  ],
};

/** A look drawn and the engine asking the user about it (#420): its board is the newest render. */
export function looking(at: number): Item[] {
  return [
    { id: "l1", at, kind: "user", text: "Add a title over the intro" },
    { id: "l2", at: at + 5_000, kind: "tool", name: "mcp__mockingbird__look", state: "done" },
    {
      id: "l3",
      at: at + 9_000,
      kind: "question",
      title:
        'Use the Warm studio look for the video "Episode 12"? Every title and graphic is drawn in it. Say yes only if you\'ve seen its look board and want it.',
      tool: "",
      // The engine names the look's file stem so the card shows that look's board.
      input: { look: "look" },
    },
  ];
}

export function conversation(start: number): Item[] {
  let n = 0;
  const at = () => start + n++ * 20_000;
  const i = (item: Draft) => ({ ...item, id: `c${n}`, at: at() }) as Item;
  return [
    i({
      kind: "user",
      text: "Cut the pauses and add captions",
      files: ["/Users/me/Movies/interview.mov"],
    }),
    i({
      kind: "text",
      text: "I'll start by **finding the pauses** in `interview.mov`.\n\nWhat I found:\n\n- 14 pauses longer than 0.6 s\n- 23 seconds of silence in all\n- two false starts near the beginning",
    }),
    i({
      kind: "tool",
      name: "mcp__mockingbird__pauses",
      state: "done",
      input: { video: "interview.mov", min: 0.6 },
      output: "14 pauses, 23.4 s in all",
    }),
    i({
      kind: "tool",
      name: "mcp__mockingbird__captions",
      state: "failed",
      input: { video: "interview.mov" },
      output: "There's no transcript yet. Transcribe the video first.",
    }),
    i({
      kind: "question",
      title: "Write the cut version to renders/interview-cut.mp4?",
      tool: "mcp__mockingbird__render",
      input: { out: "renders/interview-cut.mp4", width: 1920, height: 1080 },
      answer: { allow: true },
    }),
    i({ kind: "text", text: "The cut version is ready. It's 4 min 12 s, down from 4 min 35 s." }),
    i({ kind: "end", reason: "finished" }),
    i({ kind: "user", text: "Make it punchier" }),
    i({ kind: "text", text: "I'll tighten the cuts around" }),
    i({ kind: "tool", name: "mcp__mockingbird__pauses", state: "done", input: { min: 0.4 } }),
    // Cut off by Stop: the server ends a tool still running as failed, with nothing back.
    i({ kind: "tool", name: "mcp__mockingbird__render", state: "failed", input: { draft: true } }),
    i({ kind: "end", reason: "stopped" }),
    i({ kind: "user", text: "Try a vertical version for Instagram" }),
    i({ kind: "end", reason: "failed", error: "The agent stopped answering. Try sending again." }),
    i({ kind: "user", text: "Try again, vertical for Instagram" }),
    i({
      kind: "text",
      text: "Before I frame it, pick a look. Here are three that suit an interview:",
    }),
    i({ kind: "tool", name: "mcp__mockingbird__frames", state: "done", input: { every: 2 } }),
    // As Claude asks: the question's tool runs until it's answered.
    i({ kind: "tool", name: "AskUserQuestion", state: "running", input: ASK }),
    i({ kind: "question", title: "Which look?", tool: "AskUserQuestion", input: ASK }),
  ];
}
