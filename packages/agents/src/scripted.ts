import type { Agent, AgentEvent, Answer, Session, Turn } from "./types.ts";

/** What a scripted turn plays: the events, without the `session` and `done` the driver adds. */
export type Script = (turn: Turn, n: number, answers: Answer[]) => Iterable<AgentEvent>;

/** A turn that looks like a real one: some text, a tool, more text. */
const DEMO: Script = (turn) => [
  { type: "text", id: "t1", delta: "Looking at " },
  { type: "text", id: "t1", delta: "the project." },
  { type: "tool", id: "u1", name: "edit", state: "running", input: { ops: [] } },
  { type: "tool", id: "u1", name: "edit", state: "done", output: "1 clip, 4.0s" },
  { type: "text", id: "t2", delta: `Done: ${turn.text}` },
  { type: "usage", model: "scripted", inputTokens: 12, outputTokens: 8, cachedTokens: 0 },
];

/**
 * An agent that plays a script (#374): no program, no network, no cost. The
 * workspace's server and UI are tested on it, and it's the agent to pick
 * when trying the workspace without one. A `question` in the script waits
 * for its answer, and the answers so far are handed to a lazy script, so
 * what follows can depend on them. `delay` spaces the events out, in ms.
 */
export function scripted(script: Script = DEMO, o: { delay?: number } = {}): Agent {
  let sessions = 0;
  const used = new Set<string>();
  return {
    id: "scripted",
    name: "Scripted agent",
    start: ({ resume }) => {
      // A new session never takes an id an earlier one was resumed under.
      let id = resume ?? `scripted-${++sessions}`;
      while (!resume && used.has(id)) id = `scripted-${++sessions}`;
      used.add(id);
      let turns = 0;
      let stopped = false;
      const waiting = new Map<string, (a: Answer) => void>();
      const session: Session = {
        async *send(turn) {
          stopped = false;
          const answers: Answer[] = [];
          yield { type: "session", id };
          for (const event of script(turn, turns++, answers)) {
            if (o.delay) await new Promise((r) => setTimeout(r, o.delay));
            if (stopped) break;
            if (event.type !== "question") {
              yield event;
              continue;
            }
            // Waiting before the question goes out: it may be answered the moment it's read.
            const answer = new Promise<Answer>((r) => waiting.set(event.id, r));
            yield event;
            answers.push(await answer);
            waiting.delete(event.id);
          }
          yield { type: "done", reason: stopped ? "stopped" : "finished" };
        },
        answer: (question, answer) => waiting.get(question)?.(answer),
        stop: () => {
          stopped = true;
          // A turn waiting on a question is let go, as if the user said no.
          for (const answer of waiting.values()) answer({ allow: false });
        },
      };
      return session;
    },
  };
}
