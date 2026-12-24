import { expect, test } from "bun:test";
import { join } from "node:path";
import { acp } from "../src/acp.ts";
import type { AgentEvent } from "../src/index.ts";

/** What the driver does with the agent's program: late playback (#920). */

const FAKE = join(import.meta.dir, "fixtures", "acp-agent.ts");
const start = (flag: string, resume?: string) =>
  acp({ id: "fake", name: "Fake", command: process.execPath, args: [FAKE, flag] }).start({
    dir: import.meta.dir,
    resume,
  });
const all = async (events: AsyncIterable<AgentEvent>) => {
  const out: AgentEvent[] = [];
  for await (const e of events) out.push(e);
  return out;
};
const said = (events: AgentEvent[]) =>
  events.map((e) => (e.type === "text" ? e.delta : "")).join("");
test("a conversation played back after the load has answered isn't part of the new reply", async () => {
  const events = await all(start("--late", "ses_old").send({ text: "echo" }));
  expect(said(events)).not.toContain("an old answer");
  expect(events.filter((e) => e.type === "tool")).toEqual([]);
  expect(JSON.parse(said(events)).text).toBe("echo");
});

test("stopping works while the conversation is still being played back", async () => {
  const session = start("--endless", "ses_old");
  const events = all(session.send({ text: "echo" }));
  let over = false;
  events.then(() => {
    over = true;
  });
  await Bun.sleep(1000);
  expect(over).toBe(false);
  const at = performance.now();
  session.stop();
  expect(await events).toEqual([
    { type: "session", id: "ses_old" },
    { type: "done", reason: "stopped" },
  ]);
  expect(performance.now() - at).toBeLessThan(1500);
});
