import { expect, test } from "bun:test";
import { leave, settled } from "../src/lib/leftover.ts";

/** A call that waits for `done()`, noting when it ran. */
const call = (log: string[], name: string, fail?: string) => async () => {
  log.push(name);
  await Bun.sleep(5);
  if (fail) throw new Error(fail);
};

test("what a closed editor left is sent in order, after the change still out", async () => {
  const log: string[] = [];
  const out = Bun.sleep(20).then(() => void log.push("out"));
  leave("a", out, [call(log, "one"), call(log, "two")]);
  expect(await settled("a")).toBeUndefined();
  expect(log).toEqual(["out", "one", "two"]);
});

test("the next editor of the conversation waits for it before sending", async () => {
  const log: string[] = [];
  leave("b", Bun.sleep(20), [call(log, "left")]);
  // What the new editor's first change does: wait, then go.
  await settled("b");
  log.push("new editor");
  expect(log).toEqual(["left", "new editor"]);
});

test("a no to a change left behind reaches the next editor once, and the rest are still sent (#559)", async () => {
  const log: string[] = [];
  leave("c", undefined, [
    call(log, "one", "That's past the end of the footage."),
    call(log, "two"),
    call(log, "three", "Wait for the agent to finish first."),
    call(log, "four", "Wait for the agent to finish first."),
  ]);
  // Each was worked out without the one refused, so it's sent. Every no is said, once.
  expect(await settled("c")).toBe(
    "That's past the end of the footage. Wait for the agent to finish first.",
  );
  expect(log).toEqual(["one", "two", "three", "four"]);
  expect(await settled("c")).toBeUndefined();
});

test("a no to the change that was out doesn't stop the ones left behind it (#559)", async () => {
  const log: string[] = [];
  const out = Bun.sleep(5).then(() => {
    throw new Error("That's past the end of the footage.");
  });
  leave("c2", out, [call(log, "one")]);
  expect(await settled("c2")).toBe("That's past the end of the footage.");
  expect(log).toEqual(["one"]);
});

test("a no to the change that was out is kept too", async () => {
  const out = Bun.sleep(5).then(() => {
    throw new Error("Wait for the agent to finish first.");
  });
  leave("d", out, []);
  expect(await settled("d")).toBe("Wait for the agent to finish first.");
});

test("a no nobody heard yet is still there after the next editor leaves more behind", async () => {
  leave("e", undefined, [call([], "x", "No.")]);
  leave("e", undefined, [call([], "y", "Not that either.")]);
  expect(await settled("e")).toBe("No. Not that either.");
});

test("one conversation's changes don't wait on another's", async () => {
  leave("slow", Bun.sleep(200), []);
  const started = Date.now();
  expect(await settled("other")).toBeUndefined();
  expect(Date.now() - started).toBeLessThan(100);
  await settled("slow");
});
