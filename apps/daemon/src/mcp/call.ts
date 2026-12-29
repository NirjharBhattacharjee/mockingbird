import { readFileSync } from "node:fs";
import type { Client } from "./client.ts";
import type { Call, Message } from "./types.ts";

/**
 * The most the pictures of one reply may hold together, in bytes before they're
 * base64: Claude Desktop refuses a whole result of over about 1 MB.
 */
export const PICTURES = 700_000;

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
  let left = PICTURES;
  return {
    ask: client.ask,
    show: (jpeg, label) => {
      const file = readFileSync(jpeg);
      // The first goes in whatever its size: it's what the call was for.
      if (pictures.length && file.length > left) return false;
      left -= file.length;
      if (label) pictures.push({ type: "text", text: label });
      pictures.push({ type: "image", data: file.toString("base64"), mimeType: "image/jpeg" });
      return true;
    },
    progress: (progress, total, text) => {
      if (progressToken === undefined || signal.aborted || !(progress > last)) return;
      last = progress;
      const params = { progressToken, progress, total, ...(text ? { message: text } : {}) };
      send({ jsonrpc: "2.0", method: "notifications/progress", params });
    },
  };
}
