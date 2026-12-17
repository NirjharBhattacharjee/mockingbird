import { expect, test } from "bun:test";
import type { Thread } from "@mockingbird/wire";
import { chatName } from "../src/components/side-chat.tsx";

const chat = (id: string, title: string, updatedAt: number): Thread => ({
  id,
  project: "p",
  title,
  agent: "a",
  running: false,
  waiting: false,
  archived: false,
  updatedAt,
  side: true,
});

test("side chats with no message yet are numbered oldest first; a named one keeps its name (#664)", () => {
  const a = chat("a", "New thread", 1);
  const b = chat("b", "New thread", 3);
  const c = chat("c", "What next?", 2);
  const all = [b, c, a];
  expect([a, b, c].map((t) => chatName(t, all))).toEqual([
    "Side chat",
    "Side chat 2",
    "What next?",
  ]);
  expect(chatName(undefined, all)).toBe("Side chat");
});
