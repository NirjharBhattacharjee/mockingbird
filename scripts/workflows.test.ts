// What the workflows promise, checked from their YAML: how many macOS machines
// a run needs, and that a failed job fails its run.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

type Job = {
  "runs-on": string;
  "continue-on-error"?: boolean;
  if?: string;
  permissions?: Record<string, string>;
  strategy?: { matrix: { os?: string | string[] } };
  steps: { run?: string }[];
};
type Workflow = { on: Record<string, { paths?: string[] }>; jobs: Record<string, Job> };

const workflow = (name: string) =>
  Bun.YAML.parse(
    readFileSync(join(import.meta.dir, "../.github/workflows", `${name}.yml`), "utf8"),
  ) as Workflow;

/** The jobs that take a macOS machine; a matrix may leave it out on a pull request. */
const mac = (name: string, event: "pull_request" | "push") =>
  Object.entries(workflow(name).jobs)
    .filter(([, job]) => {
      const os = job.strategy?.matrix.os ?? job["runs-on"];
      if (typeof os !== "string" || !os.includes("fromJSON")) return String(os).includes("macos");
      const [onPull, onPush] = os.split("||");
      return (event === "pull_request" ? onPull : onPush)?.includes("macos");
    })
    .map(([id]) => id);

test("a PR takes one macOS machine and a push two (#870)", () => {
  expect(mac("ci", "pull_request")).toEqual(["check"]);
  expect(mac("ci", "push")).toEqual(["check", "web"]);
  expect(mac("release", "push")).toEqual([]);
});

test("only a push can publish a release", () => {
  const writers = Object.entries(workflow("release").jobs).filter(
    ([, job]) => job.permissions?.contents === "write",
  );
  expect(writers.map(([id, job]) => [id, job.if])).toEqual([
    ["publish", "github.event_name == 'push'"],
  ]);
});

test("a failed job fails its run (#928)", () => {
  const hidden = Object.entries(workflow("ci").jobs).filter(([, job]) => job["continue-on-error"]);
  expect(hidden.map(([id]) => id)).toEqual([]);
});

test("the Windows edit job runs every render test (#871)", () => {
  const steps = workflow("ci")
    .jobs["edit-windows"]?.steps.map((s) => s.run ?? "")
    .join("\n");
  for (const files of [
    "mcp.test.ts",
    "render-*.integration.test.ts",
    "motion.test.ts",
    "music.test.ts",
  ])
    expect(steps).toContain(`apps/daemon/test/${files}`);
});

test("the installers are tried when any of the install code changes (#932)", () => {
  expect(workflow("install").on.pull_request?.paths).toContain("apps/daemon/src/install/**");
});
