import { AsyncLocalStorage } from "node:async_hooks";
import { readFileSync } from "node:fs";
import type { Client } from "./client.ts";
import type { Call, Message } from "./types.ts";

/**
 * The most the pictures of one reply may hold together, in bytes before they're
 * base64: Claude Desktop refuses a whole result of over about 1 MB.
 */
export const PICTURES = 700_000;

/** Says something to whoever made the call this runs in. */
const sayers = new AsyncLocalStorage<(text: string) => void>();

/** Runs `run` so that `say` hears what it's told with `tell`, however deep (#1360). */
export const telling = <T>(say: (text: string) => void, run: () => Promise<T>): Promise<T> =>
  sayers.run(say, run);

/** Tells the client `text` while its call runs. Outside a call it goes to stderr, only the `first` time. */
export const tell = (text: string, first = true) => {
  const say = sayers.getStore();
  if (say) say(text);
  else if (first) console.error(text);
};

/**
 * A call's progress as `notifications/progress` for its `progressToken`
 * (#320), each one further on than the last, as MCP requires. No token, no
 * notifications. `ask` is the client's, if it can ask the user (#321). What the tool
 * shows goes in `pictures`, as MCP image blocks (#969). `wait` says why nothing is happening yet
 * (#1360): with no `total`, so it's no share of the work, and no further on than it has to be, so
 * the tool's own progress still counts after it.
 */
export function callFor(
  message: Message,
  send: (message: object) => void,
  client: Client,
  signal: AbortSignal,
  pictures: object[],
): Call & { wait: (text: string) => void } {
  const progressToken = message.params?._meta?.progressToken;
  let last = Number.NEGATIVE_INFINITY;
  let left = PICTURES;
  let logged = false;
  const notify = (params: object) => {
    const about = { progressToken, progress: last, ...params };
    send({ jsonrpc: "2.0", method: "notifications/progress", params: about });
  };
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
      notify({ total, ...(text ? { message: text } : {}) });
    },
    wait: (text) => {
      if (signal.aborted) return;
      if (progressToken === undefined) {
        if (!logged) console.error(`mcp: ${text}`);
        logged = true;
        return;
      }
      last = Math.max(last, 0) + 1e-6;
      notify({ message: text });
    },
  };
}
