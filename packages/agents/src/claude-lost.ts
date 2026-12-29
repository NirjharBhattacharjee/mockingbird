import type { Query, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import type { AgentEvent } from "./types.ts";

/**
 * A Claude conversation that's gone (#919): Claude Code cleans old ones up,
 * and then resuming one fails before anything is said. The message goes to a
 * new conversation instead, and the thread says so.
 */

/** Claude Code's words for it. The SDK can give them as a result or throw them. */
const LOST = /No conversation found/;

/** What the thread shows when it happens. */
export const NOTE: AgentEvent = {
  type: "text",
  id: "lost",
  delta:
    "The earlier conversation couldn't be picked up, so Claude is starting a new one from this message.\n\n",
};

/** What's used here of the SDK's `Query`. */
type Turn = AsyncIterable<SDKMessage> & Pick<Query, "close">;

const errorOf = (m: SDKMessage): string => {
  if (m.type !== "result" || !m.is_error) return "";
  return m.subtype === "success" ? m.result : m.errors.join("\n");
};

/**
 * What `query` says. If all it says is that the conversation is gone, what
 * `again` starts says it instead, once; when that starts nothing, the failure stands.
 */
export async function* orAgain(
  query: Turn,
  again: () => Turn | undefined,
): AsyncGenerator<SDKMessage> {
  let quiet = true;
  let next: Turn | undefined;
  try {
    for await (const m of query) {
      if (quiet && LOST.test(errorOf(m))) next = again();
      if (next) break;
      // Claude Code's notes about itself, such as a hook that ran, aren't the turn yet.
      if (m.type !== "system" || m.subtype === "init") quiet = false;
      yield m;
    }
  } catch (e) {
    if (quiet && LOST.test((e as Error).message)) next = again();
    if (!next) throw e;
  }
  if (!next) return;
  query.close();
  yield* next;
}
