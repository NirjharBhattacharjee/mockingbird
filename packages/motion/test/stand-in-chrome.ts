import { writeSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * A stand-in for Chrome, for how one that ends is told: every command gets an empty answer, until a
 * page is asked something. Then the tab "crashes" or the program is "killed", as its path says.
 * Start it with `launchChrome("crashes", { wrap })`.
 */
export const wrap = [process.execPath, fileURLToPath(import.meta.url)];

if (import.meta.main) {
  const say = (message: object) => writeSync(4, `${JSON.stringify(message)}\0`);
  const text = new TextDecoder();
  let rest = "";
  for await (const chunk of Bun.file(3).stream()) {
    const parts = (rest + text.decode(chunk, { stream: true })).split("\0");
    rest = parts.pop() ?? "";
    for (const { id, method } of parts.map((p) => JSON.parse(p))) {
      if (method !== "Runtime.evaluate") say({ id, result: { targetId: "t", sessionId: "s" } });
      else if (process.argv[2] === "killed") process.kill(process.pid, "SIGKILL");
      else say({ method: "Inspector.targetCrashed", params: {} });
    }
  }
}
