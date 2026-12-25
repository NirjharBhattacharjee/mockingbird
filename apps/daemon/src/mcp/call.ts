import { readFileSync } from "node:fs";
import type { Client } from "./client.ts";
import type { Call, Message } from "./types.ts";

/**
 * A call's progress as `notifications/progress` for its `progressToken`
 * (#320), each one further on than the last, as MCP requires. No token, no
 * notifications. `ask` is the client's, if it can ask the user (#321). What the tool
 * shows goes in `pictures`, as MCP image blocks (#969).
 */
export function callFor(
  message: Message,
  send: (message: object) => void,
  client: Client,
  signal: AbortSignal,
  pictures: object[],
): Call {
  const progressToken = message.params?._meta?.progressToken;
  let last = Number.NEGATIVE_INFINITY;
  return {
    ask: client.ask,
    show: (jpeg) => {
      const data = readFileSync(jpeg, "base64");
      pictures.push({ type: "image", data, mimeType: "image/jpeg" });
    },
    progress: (progress, total, text) => {
      if (progressToken === undefined || signal.aborted || !(progress > last)) return;
      last = progress;
      const params = { progressToken, progress, total, ...(text ? { message: text } : {}) };
      send({ jsonrpc: "2.0", method: "notifications/progress", params });
    },
  };
}
