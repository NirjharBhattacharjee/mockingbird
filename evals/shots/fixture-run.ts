/** `run` in a process of its own for the tests, with the scripted server and a made-up judge, so it can be stopped. */
import { dirname, join } from "node:path";
import { clearOnStop } from "./box.ts";
import type { AskJudge } from "./judge.ts";
import { run } from "./run.ts";
import type { Row } from "./shots.ts";
import { hidden, hide, store } from "./store.ts";

const [does = "", row = "", shots = "", out = "", clip = "", mark = ""] = process.argv.slice(2);
const TOKEN = "made-up-token-1025";
/** Scores by letter, so the shuffle shows. */
const ask: AskJudge = async ({ text }) => {
  const letters = /clips ([A-Z, ]+)\./.exec(text)?.[1]?.split(", ") ?? [];
  const scores = Object.fromEntries(letters.map((l, i) => [l, Array(5).fill(9 - i)]));
  return {
    said: `Here: ${JSON.stringify({ scores, rank: letters, why: { [letters[0] ?? ""]: `I saw ${TOKEN}` } })}`,
    costUsd: 0.1,
  };
};
clearOnStop();
hide(TOKEN);
try {
  await run({
    ...{ store: store(out), row: row as Row, shots: shots.split(","), testClip: () => clip },
    setup: {
      command: () => [process.execPath, join(import.meta.dir, "fixture-server.ts"), does],
      ...{ agent: "scripted", minutes: Number(process.env.MINUTES ?? 1), sdk: "/none" },
      settings: { engine: "made up", model: "scripted", effort: "default", sdk: "/none" },
      reads: [join(import.meta.dir, "../.."), dirname(process.execPath), dirname(clip)],
      env: { IN_BOX: mark, CLIP: clip, CLAUDE_CODE_OAUTH_TOKEN: TOKEN },
    },
    ...{ ask, log: (line) => console.log(hidden(line)) },
  });
} catch (e) {
  console.error(hidden((e as Error).message));
  process.exit(1);
}
