import { type Obj, str } from "./jsonrpc.ts";

/** How long an agent has to be quiet after a load for its playback to be over, in ms. */
const QUIET = 100;
/** The longest a message waits for a playback, in ms: 50,000 updates sent in one go take under a second. */
const LIMIT = 10_000;
/** The updates a playback is made of. Others, such as a list of commands, can come at any time. */
const PLAYED = new Set([
  "user_message_chunk",
  "agent_message_chunk",
  "agent_thought_chunk",
  "tool_call",
  "tool_call_update",
]);

/**
 * The old conversation a load plays back as updates, which were shown when
 * they happened. Gemini CLI answers the load before it has played everything
 * (#920), and the protocol has no mark for the end, so the end is a pause.
 * ponytail: a pause longer than QUIET ends it early.
 */
export function playback(limit = LIMIT) {
  let on = false;
  let last = 0;
  /** Set when the limit ended the wait, so more of the old conversation can still come. */
  let cut = false;
  const old = new Set<string>();
  return {
    begin() {
      on = true;
    },
    end() {
      on = false;
    },
    /** Whether an update of this session belongs to the old conversation, and so isn't shown. */
    has(u: Obj): boolean {
      if (!PLAYED.has(str(u.sessionUpdate) ?? "")) return on;
      const id = str(u.toolCallId) ?? str(u.messageId);
      if (on) {
        last = performance.now();
        if (id) old.add(id);
      }
      // Past the limit only the rest of a message or a tool seen before can be told apart.
      return on || (cut && id !== undefined && old.has(id));
    },
    /** Waits, once the load has answered, until the agent is quiet, `stopped` says so or the limit is up. */
    async over(stopped: () => boolean) {
      const from = performance.now();
      last = from;
      while (!stopped()) {
        const now = performance.now();
        cut = now >= from + limit;
        const left = Math.min(last + QUIET, from + limit) - now;
        if (left <= 0) return;
        await Bun.sleep(left);
      }
    },
  };
}
