/**
 * Does an agent grade better with one version's colour tools than with
 * another's? (evals/README.md)
 *
 * `bun run eval:eyes labels <folder>` fetches the clips and draws them for two judges to label;
 * `make <folder> --labels <file> --labels <file> --arm today=<checkout> --arm new=<checkout>`
 * plants faults and writes a project and a brief for each agent (`--set held`
 * for the projects kept back, `--seed 2` for new faults in the same clips);
 * `score <folder>` reads the projects once they're graded, and with `--clips`
 * prints a line for each clip; `sheets <folder>` draws them for a blind judge,
 * whose answers the next `score` counts.
 *
 * It calls no AI model: the agents and judges are whoever you hand a brief to.
 */
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { CACHE } from "../blind/index.ts";
import { labelSheets } from "./labels.ts";
import { make } from "./make.ts";
import { SETS, type SetName } from "./plan.ts";
import { scored, sheets } from "./result.ts";

// This repo's own reader of clips keeps notes in the home, and the scorer runs each arm's code: never the real one.
process.env.MOCKINGBIRD_HOME = join(CACHE, "home");
process.env.MOCKINGBIRD_PROJECTS = join(CACHE, "home", "projects");

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    ...{ labels: { type: "string", multiple: true }, arm: { type: "string", multiple: true } },
    ...{ set: { type: "string", default: "run" }, seed: { type: "string", default: "1" } },
    clips: { type: "boolean", default: false },
    test: { type: "string", default: "unseen-5" },
  },
});
const [what, where] = positionals;
const folder = where && resolve(where);
const arms = Object.fromEntries(
  (values.arm ?? []).map((a) => [a.slice(0, a.indexOf("=")), a.slice(a.indexOf("=") + 1)]),
);
if (what === "labels" && folder) await labelSheets(folder, values.test);
else if (what === "make" && folder && values.labels && Object.keys(arms).length) {
  if (!(values.set in SETS)) throw new Error(`--set is one of ${Object.keys(SETS).join(", ")}.`);
  await make(
    folder,
    values.labels.map((f) => resolve(f)),
    arms,
    values.set as SetName,
    Number(values.seed),
  );
} else if (what === "score" && folder) console.log(await scored(folder, values.clips));
else if (what === "sheets" && folder) await sheets(folder);
else {
  console.error("bun run eval:eyes labels | make | score | sheets <folder>: see evals/README.md");
  process.exitCode = 2;
}
