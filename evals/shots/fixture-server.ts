/**
 * A stand-in for `mockingbird workspace --json` in the tests: the real
 * server with a scripted agent, which does what its first argument says.
 */
import { spawn } from "node:child_process";
import { copyFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startServer } from "../../apps/daemon/src/workspace/server.ts";
import { type Agent, type AgentEvent, scripted } from "../../packages/agents/src/index.ts";

const does = process.argv[2] ?? "clip";
/** What the workspace takes for a finished video: a file with a `moov` box. */
const clip = (dir: string, name: string) =>
  process.env.CLIP
    ? copyFileSync(process.env.CLIP, join(dir, name))
    : writeFileSync(join(dir, name), `\0\0\0\x08moov${name}`);
const say = (delta: string, id = "t"): AgentEvent => ({ type: "text", id, delta });
const ask = (tool: string, input: Record<string, unknown>): AgentEvent => ({
  ...{ type: "question", id: `q-${tool}`, title: "May I?", tool, input },
});

/** In the box, a program that outlives its parent, as a careless agent could leave one. */
const leave = () => {
  if (process.env.IN_BOX)
    spawn("sleep", [process.env.IN_BOX], { detached: true, stdio: "ignore" }).unref();
};

function* turn(dir: string, n: number, answers: unknown[]): Iterable<AgentEvent> {
  leave();
  if (does === "die") process.kill(process.pid, "SIGKILL");
  if (does === "none") return yield say("I can't draw that.");
  if (does === "ask" && n === 0) return yield say("Day or night? Let me know and I'll start.");
  if (does === "draft" && n === 0) {
    clip(dir, "shot-draft-1.mp4");
    return yield say("Shall I render the final?");
  }
  if (does === "drafts") {
    clip(dir, "shot-draft-1.mp4");
    return yield say("Here's a draft.");
  }
  if (does === "permission") {
    yield ask("Bash", { command: "swiftc shot.swift" });
    const questions = [{ question: "Which colour?", options: [{ label: "Red" }] }];
    yield ask("AskUserQuestion", { questions });
    yield ask("", {});
    yield say(JSON.stringify(answers));
  }
  yield {
    type: "tool",
    id: "u",
    name: "Bash",
    state: "done",
    input: { command: "swiftc a.swift" },
  };
  clip(dir, "shot-board-1.mp4");
  clip(dir, "shot.mp4");
  yield {
    type: "usage",
    model: "x",
    inputTokens: 1,
    outputTokens: 1,
    cachedTokens: 0,
    costUsd: 0.5,
  };
  yield say(`Done with ${process.env.CLAUDE_CODE_OAUTH_TOKEN}.`, "t2");
}

const agent: Agent = {
  ...scripted(),
  start(o) {
    const session = scripted((_, n, answers) => turn(o.dir, n, answers)).start(o);
    if (does === "fail") {
      session.send = async function* () {
        yield {
          type: "done",
          reason: "failed",
          error: `Please run /login ${process.env.CLAUDE_CODE_OAUTH_TOKEN ?? ""}`.trim(),
        };
      };
    }
    if (does === "hang") {
      session.send = async function* () {
        leave();
        yield say("Thinking");
        await new Promise(() => setInterval(() => {}, 1000));
      };
    }
    return session;
  },
};
const server = await startServer({ agents: [agent] });
console.log(JSON.stringify({ url: server.url, port: server.port, token: server.token }));
for await (const _ of Bun.stdin.stream());
await server.stop();
process.exit(0);
