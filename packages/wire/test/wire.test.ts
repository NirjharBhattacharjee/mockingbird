import { expect, test } from "bun:test";
import { apply, type Item } from "../src/index.ts";

test("a thread's conversation follows the server's messages, and ignores other threads'", () => {
  const user: Item = { id: "1", at: 1, kind: "user", text: "trim it" };
  const text: Item = { id: "2", at: 2, kind: "text", text: "On " };
  let items = apply([], "a", { type: "thread", thread: "a", items: [user] });
  items = apply(items, "a", { type: "item", thread: "a", item: text });
  items = apply(items, "a", { type: "delta", thread: "a", id: "2", text: "it." });
  items = apply(items, "a", { type: "delta", thread: "b", id: "2", text: " not mine" });
  items = apply(items, "a", { type: "item", thread: "a", item: { ...user, text: "trim it all" } });
  items = apply(items, "a", { type: "state", state: { projects: [], agents: [] } });
  expect(items).toEqual([
    { ...user, text: "trim it all" },
    { ...text, text: "On it." },
  ]);
});
