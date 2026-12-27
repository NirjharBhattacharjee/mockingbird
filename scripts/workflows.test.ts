// What the workflows promise, checked from their YAML: how many macOS machines
// a run needs, that a failed job fails its run, and what may be published.
import { expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

type Job = {
  "runs-on": string;
  "continue-on-error"?: boolean;
  if?: string;
  needs?: string | string[];
  permissions?: Record<string, string>;
  strategy?: {
    matrix: {
      os?: string | string[];
      part?: string[];
      include?: string | { os: string; part?: string }[];
    };
  };
  steps: { id?: string; uses?: string; if?: string; env?: Record<string, string>; run?: string }[];
};
type Workflow = {
  on: Record<string, { paths?: string[]; branches?: string[]; tags?: string[] } | null>;
  concurrency: { group: string; "cancel-in-progress": string };
  permissions: Record<string, string>;
  jobs: Record<string, Job>;
};

const workflow = (name: string) =>
  Bun.YAML.parse(
    readFileSync(join(import.meta.dir, "../.github/workflows", `${name}.yml`), "utf8"),
  ) as Workflow;

/** The jobs that take a macOS machine; a matrix may leave it out on a pull request. */
const mac = (name: string, event: "pull_request" | "push") =>
  Object.entries(workflow(name).jobs)
    .filter(([, job]) => {
      const { os: list, include } = job.strategy?.matrix ?? {};
      const listed = Array.isArray(include) ? include.map((m) => m.os) : include;
      const os = list ?? listed ?? job["runs-on"];
      if (typeof os !== "string" || !os.includes("fromJSON")) return String(os).includes("macos");
      const [onPull, onPush] = os.split("||");
      return (event === "pull_request" ? onPull : onPush)?.includes("macos");
    })
    .map(([id]) => id);

test("a PR takes one macOS machine and a push two (#870)", () => {
  expect(mac("ci", "pull_request")).toEqual(["check"]);
  expect(mac("ci", "push")).toEqual(["check", "web"]);
  expect(mac("release", "push")).toEqual([]);
  expect(mac("release", "pull_request")).toEqual([]);
});

test("Windows runs every part of the unit and page tests, and Linux all of them at once (#1246, #1255)", () => {
  const { "check-other": unit, web } = workflow("ci").jobs;
  type Part = { os: string; part?: string };
  // `web` lists its machines once for a pull request and once for a push.
  const lists = (job?: Job): Part[][] => {
    const include = job?.strategy?.matrix.include ?? [];
    if (Array.isArray(include)) return [include];
    return [...include.matchAll(/'(\[.*?\])'/g)].map((m) => JSON.parse(m[1] ?? "") as Part[]);
  };
  for (const [job, step] of [
    [unit, unit?.steps.at(-1)],
    [web, web?.steps.find((s) => s.run?.includes("apps/web/test"))],
  ] as const) {
    expect(lists(job).length).toBe(job === web ? 2 : 1);
    for (const list of lists(job)) {
      const parts = (os: string) => list.filter((m) => m.os === os).map((m) => m.part);
      expect(parts("ubuntu-latest")).toEqual([undefined]);
      const windows = parts("windows-latest");
      expect(windows.length).toBeGreaterThan(0);
      expect(windows).toEqual(windows.map((_, i) => `${i + 1}/${windows.length}`));
    }
    // A part nobody reads would run everything twice.
    expect(step?.run).toMatch(/bun run test .*--shard=.*matrix\.part/);
  }
});

/** What starts a run, as the `github` context has it. */
const EVENTS = {
  pull: {
    event_name: "pull_request",
    ref: "refs/pull/7/merge",
    ref_type: "branch",
    event: { pull_request: { number: 7 } },
  },
  staging: { event_name: "push", ref: "refs/heads/staging", ref_type: "branch" },
  main: { event_name: "push", ref: "refs/heads/main", ref_type: "branch" },
  tag: { event_name: "push", ref: "refs/tags/v1.2.0", ref_type: "tag" },
  dispatch: { event_name: "workflow_dispatch", ref: "refs/heads/staging", ref_type: "branch" },
  elsewhere: { event_name: "workflow_dispatch", ref: "refs/heads/agent/x", ref_type: "branch" },
  taggedByHand: { event_name: "workflow_dispatch", ref: "refs/tags/v1.2.0", ref_type: "tag" },
};

/** An expression's value. What these ones use of GitHub's language means the same in JavaScript. */
const value = (expression: string, github: object, needs: object = {}) =>
  new Function(
    "github",
    "needs",
    "format",
    "startsWith",
    `return ${expression.replace(/^\$\{\{|\}\}$/g, "").replace(/(?<=\w)\.(?=\w)/g, "?.")}`,
  )(
    { workflow: "ci", ...github },
    needs,
    (text: string, ...args: string[]) => text.replace(/\{(\d)\}/g, (_, n) => String(args[n])),
    (text: string, prefix: string) => String(text ?? "").startsWith(prefix),
  );

test("a newer push cancels the older run of a PR, queues staging, and leaves main separate (#1052)", () => {
  const { group, "cancel-in-progress": cancel } = workflow("ci").concurrency;
  const name = (github: object, sha: string) =>
    group.replace(/\$\{\{.*?\}\}/g, (e) => String(value(e, { ...github, sha })));
  const replaces = (event: object) => name(event, "aaa") === name(event, "bbb");
  const { pull, staging, main } = EVENTS;
  expect([pull, staging, main].map(replaces)).toEqual([true, true, false]);
  expect([pull, staging, main].map((e) => value(cancel, e))).toEqual([true, false, false]);
  const groups = [pull, staging, main].map((e) => name(e, "aaa"));
  expect(new Set(groups).size).toBe(3);
  // A PR's branch can have any name, staging's too: its number is what counts.
  expect(name({ ...pull, head_ref: "staging" }, "aaa")).toBe("ci-7");
});

test("staging is published only once check has passed (#1052)", () => {
  const start = workflow("ci").jobs["publish-staging"];
  // No status function in the `if`, so a `check` that failed or was cancelled skips it.
  expect(start?.needs).toBe("check");
  expect(start?.if).not.toMatch(/always|failure|cancelled|success/);
  expect(start?.permissions).toEqual({ actions: "write" });
  const { pull, staging, main } = EVENTS;
  expect([pull, staging, main].map((e) => value(start?.if ?? "", e))).toEqual([false, true, false]);
  expect(start?.steps.map((s) => s.run)).toEqual(["gh workflow run release.yml --ref staging"]);
  // Nothing else starts it for staging, and that run isn't cancelled halfway.
  const release = workflow("release");
  expect(release.on.push).toEqual({ tags: ["v*.*.*"] });
  expect(Object.keys(release.on).sort()).toEqual(["pull_request", "push", "workflow_dispatch"]);
  expect(value(release.concurrency["cancel-in-progress"], EVENTS.dispatch)).toBe(false);
});

test("only a checked tag or staging can publish a release, never a pull request", () => {
  const { jobs, permissions } = workflow("release");
  expect(permissions).toEqual({ contents: "read" });
  const writers = Object.entries(jobs).filter(([, job]) =>
    Object.values(job.permissions ?? {}).includes("write"),
  );
  expect(writers.map(([id]) => id)).toEqual(["publish"]);
  const { checked, publish } = jobs;
  expect(publish?.needs).toEqual(["build", "checked"]);
  expect(publish?.if).not.toMatch(/always|failure|cancelled/);
  const looked = Object.entries(EVENTS).filter(([, e]) => value(checked?.if ?? "", e));
  expect(looked.map(([name]) => name)).toEqual(["tag", "dispatch"]);
  const may = (event: object, answer?: string) =>
    value(publish?.if ?? "", event, { checked: { outputs: { publish: answer } } });
  expect(may(EVENTS.tag, "yes")).toBe(true);
  expect(may(EVENTS.dispatch, "yes")).toBe(true);
  expect(may(EVENTS.dispatch)).toBe(false);
  expect(may(EVENTS.pull, "yes")).toBe(false);
});

/** One of ci.yml's runs, and what its `check` came to at each attempt. */
type Run = { branch?: string; checks: (string | null)[] };

/** Runs release.yml's lookup with a `gh` that answers from `runs`, as GitHub's API does. */
function lookUp(runs: Run[], { tag = false, head = "abc", out = false, fails = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "look-"));
  const put = (name: string, value: unknown) =>
    writeFileSync(join(dir, name), JSON.stringify(value));
  put("head", { sha: head });
  put("runs", { workflow_runs: runs.map((r, id) => ({ id, head_branch: r.branch ?? "staging" })) });
  runs.forEach((r, id) => {
    const other = { name: "web (macos-15)", run_attempt: 1, status: "completed" };
    const checks = r.checks.map((conclusion, n) => ({
      name: "check",
      run_attempt: n + 1,
      status: conclusion ? "completed" : "queued",
      conclusion,
    }));
    put(`jobs-${id}`, { jobs: [{ ...other, conclusion: "success" }, ...checks.reverse()] });
  });
  writeFileSync(
    join(dir, "gh"),
    `#!/bin/bash
[ "$1 $2" = "release view" ] && exit ${out ? 0 : 1}
url="" jq=""
while [ $# -gt 0 ]; do case "$1" in --jq) jq="$2"; shift ;; repos/*) url="$1" ;; esac; shift; done
case "$url" in
  repos/o/r/commits/staging) file=head ;;
  "repos/o/r/actions/workflows/ci.yml/runs?event=push&head_sha=abc&per_page=100") file=runs ;;
  repos/o/r/actions/runs/*/jobs\\?filter=all*) id="\${url#*/runs/}"; file="jobs-\${id%%/*}"; ${fails ? "exit 1" : ""} ;;
  *) echo "unexpected: $url" >&2; exit 9 ;;
esac
exec jq -r "$jq" "${dir}/$file"
`,
  );
  chmodSync(join(dir, "gh"), 0o755);
  writeFileSync(join(dir, "output"), "");
  const script = workflow("release").jobs.checked?.steps.find((s) => s.id === "look")?.run ?? "";
  // As Actions runs a step with `shell: bash`.
  const ran = Bun.spawnSync(["bash", "--noprofile", "--norc", "-eo", "pipefail", "-c", script], {
    env: {
      PATH: `${dir}:${process.env.PATH}`,
      GH_REPO: "o/r",
      GITHUB_SHA: "abc",
      GITHUB_REF_TYPE: tag ? "tag" : "branch",
      GITHUB_REF_NAME: tag ? "v1.2.0" : "staging",
      TAG: tag ? "v1.2.0" : "staging-abc",
      GITHUB_OUTPUT: join(dir, "output"),
    },
  });
  const publish = readFileSync(join(dir, "output"), "utf8") === "publish=yes\n";
  rmSync(dir, { recursive: true });
  return { publish, code: ran.exitCode, said: `${ran.stdout}${ran.stderr}`.trim() };
}

const noShell = process.platform === "win32";
const bash = noShell ? test.skip : test;
// The stand-in `gh` answers with jq, which macOS has only since 15. CI always runs these.
const sh = noShell || (!process.env.CI && !Bun.which("jq")) ? test.skip : test;

sh(
  "the lookup lets a commit out only with a passing check (#1052)",
  () => {
    const yes = { publish: true, code: 0, said: "" };
    for (const tag of [false, true]) {
      expect(lookUp([{ checks: ["success"] }], { tag })).toEqual(yes);
      // No machine at first, then a re-run that passed.
      expect(lookUp([{ checks: ["cancelled", "success"] }], { tag })).toEqual(yes);
      // The same commit was pushed to both branches.
      const both = [{ checks: ["cancelled"] }, { branch: "main", checks: ["success"] }];
      expect(lookUp(both, { tag })).toEqual(yes);
    }
    const no: [Run[], string][] = [
      [[{ checks: ["failure"] }], "`check` is failure in https://github.com/o/r/actions/runs/0"],
      [[{ checks: ["cancelled"] }], "`check` is cancelled in"],
      [[{ checks: ["failure", null] }], "`check` is queued in"],
      [[{ checks: [] }], "`check` is missing in"],
      [[], "no run of ci.yml for a push of it"],
      [[{ branch: "agent/x", checks: ["success"] }], "no run of ci.yml for a push of it"],
    ];
    for (const [runs, why] of no) {
      const staging = lookUp(runs);
      expect(staging).toMatchObject({ publish: false, code: 0 });
      expect(staging.said).toStartWith("::warning::Not published. abc has no passing `check`");
      expect(staging.said).toContain(why);
      const tag = lookUp(runs, { tag: true });
      expect(tag).toMatchObject({ publish: false, code: 1 });
      expect(tag.said).toStartWith("::error::v1.2.0 isn't published. abc has no passing `check`");
      expect(tag.said).toContain(why);
    }
  },
  60_000,
);

sh(
  "staging's older commits, and one already out, aren't published (#1052)",
  () => {
    const passed = [{ checks: ["success"] }];
    const moved = lookUp(passed, { head: "def" });
    expect(moved).toMatchObject({ publish: false, code: 0 });
    expect(moved.said).toStartWith("::notice::Not published: staging has moved on to def");
    const again = lookUp(passed, { out: true });
    expect(again).toMatchObject({ publish: false, code: 0 });
    expect(again.said).toContain("staging-abc is already out");
    // Neither matters to a tag, and an API that's down isn't a yes.
    expect(lookUp(passed, { tag: true, head: "def", out: true }).publish).toBe(true);
    expect(lookUp(passed, { fails: true })).toMatchObject({ publish: false, code: 1 });
  },
  60_000,
);

/** Runs release.yml's publishing step for staging's commit abc, and lists the `gh` calls that change something. */
function publish(attempt: number, head: string) {
  const dir = mkdtempSync(join(tmpdir(), "publish-"));
  writeFileSync(
    join(dir, "gh"),
    `#!/bin/bash
case "$1 $2" in
  "api repos/o/r/commits/staging") echo ${head} ;;
  "release list") printf 'v1.1.0\\nstaging-abc\\nstaging-old\\n' ;;
  "release create" | "release delete") echo "$2 $3" >> "${dir}/calls" ;;
  *) echo "unexpected: $*" >&2; exit 9 ;;
esac
`,
  );
  chmodSync(join(dir, "gh"), 0o755);
  writeFileSync(join(dir, "calls"), "");
  const step = workflow("release").jobs.publish?.steps.find((s) => s.run?.includes("gh release"));
  // As Actions runs a step with no `shell`.
  const ran = Bun.spawnSync(["bash", "-e", "-c", step?.run ?? ""], {
    env: {
      PATH: `${dir}:${process.env.PATH}`,
      GH_REPO: "o/r",
      GITHUB_SHA: "abc",
      GITHUB_REF_TYPE: "branch",
      GITHUB_RUN_ATTEMPT: String(attempt),
      TAG: "staging-abc",
      VERSION: "staging-abc",
    },
  });
  const calls = readFileSync(join(dir, "calls"), "utf8").trim();
  rmSync(dir, { recursive: true });
  return { calls, code: ran.exitCode, said: `${ran.stdout}${ran.stderr}`.trim() };
}

bash("re-running publish alone can't put an old staging build over a newer one (#1065)", () => {
  const out = { calls: "create staging-abc\ndelete staging-old", code: 0, said: "" };
  expect(publish(1, "abc")).toEqual(out);
  expect(publish(2, "abc")).toEqual(out);
  const late = publish(2, "def");
  expect(late).toMatchObject({ calls: "", code: 0 });
  expect(late.said).toStartWith("::notice::Not published: staging has moved on to def");
});

/** Runs the apt action's script with a `sudo` that records each command. Its downloads take `codes`. */
function apt({ cached = false, broken = false, codes = [0] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "apt-"));
  const [debs, archives] = [join(dir, "debs"), join(dir, "archives")];
  mkdirSync(debs);
  mkdirSync(archives);
  if (cached) writeFileSync(join(debs, "old.deb"), "");
  writeFileSync(join(dir, "codes"), `${codes.join("\n")}\n`);
  writeFileSync(
    join(dir, "sudo"),
    `#!/bin/bash
case "$*" in
  timeout*) echo download >> "${dir}/calls"; touch "${archives}/new.deb"
    code=$(head -1 "${dir}/codes"); tail -n +2 "${dir}/codes" > "${dir}/rest"; mv "${dir}/rest" "${dir}/codes"; exit "$code" ;;
  sed*) grep -q swapped "${dir}/calls" || echo swapped >> "${dir}/calls" ;;
  cp*old.deb*) ;;
  *old.deb) echo "install cached" >> "${dir}/calls"; exit ${broken ? 100 : 0} ;;
  "apt-get install -yq --no-download ffmpeg") echo install >> "${dir}/calls" ;;
  "apt-get clean") ;;
  *) echo "unexpected: $*" >&2; exit 9 ;;
esac
`,
  );
  chmodSync(join(dir, "sudo"), 0o755);
  const script = join(import.meta.dir, "../.github/actions/apt/install.sh");
  const ran = Bun.spawnSync(["bash", script, debs, "ffmpeg"], {
    env: {
      PATH: `${dir}:${process.env.PATH}`,
      APT_ARCHIVES: archives,
      GITHUB_OUTPUT: join(dir, "output"),
    },
  });
  const calls = readFileSync(join(dir, "calls"), "utf8").trim().split("\n");
  const kept = readdirSync(debs);
  const saves = existsSync(join(dir, "output"));
  rmSync(dir, { recursive: true });
  // The lists to swap mirrors in are there only on Linux.
  return {
    calls: calls.filter((c) => c !== "swapped"),
    kept,
    saves,
    code: ran.exitCode,
    said: `${ran.stdout}${ran.stderr}`,
  };
}

bash(
  "a Linux job installs ffmpeg from the cache, or gives up on a slow mirror and retries (#1065)",
  () => {
    expect(apt({ cached: true })).toMatchObject({
      calls: ["install cached"],
      kept: ["old.deb"],
      saves: false,
      code: 0,
    });
    expect(apt()).toEqual({
      calls: ["download", "install"],
      kept: ["new.deb"],
      saves: true,
      code: 0,
      said: "",
    });
    const slow = apt({ codes: [124, 100, 0] });
    expect(slow).toMatchObject({
      calls: ["download", "download", "download", "install"],
      kept: ["new.deb"],
      code: 0,
    });
    expect(slow.said).toContain(
      "::warning::Try 1 of 3: the Ubuntu mirror was too slow: not done after 120 s.",
    );
    expect(slow.said).toContain("::warning::Try 2 of 3: the Ubuntu mirror failed (exit 100).");
    // Never half of the packages in the cache.
    expect(apt({ codes: [124, 124, 124] })).toMatchObject({ kept: [], saves: false, code: 1 });
    const broken = apt({ cached: true, broken: true });
    expect(broken).toMatchObject({
      calls: ["install cached", "download", "install"],
      kept: ["new.deb"],
      saves: true,
      code: 0,
    });
  },
);

test("no Linux job installs ffmpeg past the shared step (#1065)", () => {
  for (const name of ["ci", "install", "release", "nightly-integration"])
    for (const { steps } of Object.values(workflow(name).jobs))
      for (const { run } of steps) expect(run ?? "").not.toContain("apt-get");
});

test("dco exempts only same-repo promote/* -> main commits already on origin/staging", () => {
  const step = workflow("ci").jobs.dco?.steps.find((s) => s.id === "check");
  const promoteExpr = step?.env?.PROMOTE ?? "";
  expect(promoteExpr).toContain("promote/");
  const isPromote = (base: string, head: string, headRepo: string) =>
    value(promoteExpr, {
      repository: "o/r",
      event: {
        pull_request: { base: { ref: base }, head: { ref: head, repo: { full_name: headRepo } } },
      },
    });
  expect(isPromote("main", "promote/abc123", "o/r")).toBe(true);
  expect(isPromote("main", "promote/abc123", "fork/r")).toBe(false);
  expect(isPromote("staging", "promote/abc123", "o/r")).toBe(false);
  expect(isPromote("main", "agent/fix", "o/r")).toBe(false);
  expect(step?.run).toContain('git merge-base --is-ancestor "$c" origin/staging');
});

test("tier0-review uses pull_request_target with no checkout and only statuses: write", () => {
  const tier0 = workflow("tier0-review");
  expect(Object.keys(tier0.on)).toEqual(["pull_request_target"]);
  // Job name must not be "review", or its check-run would satisfy a required `review` status on every PR.
  expect(Object.keys(tier0.jobs)).not.toContain("review");
  expect(tier0.permissions).toEqual({
    contents: "read",
    "pull-requests": "read",
    statuses: "write",
  });
  for (const { steps } of Object.values(tier0.jobs))
    for (const { uses } of steps) expect(uses ?? "").not.toContain("checkout");
});

sh(
  "tier0-review posts review=success only when every changed path is under docs/ on staging",
  () => {
    const runTier0 = (
      files: { filename: string; previous_filename?: string }[],
      {
        changed = files.length,
        headAfter = "abc",
        base = "staging",
        baseAfter = base,
      }: { changed?: number; headAfter?: string; base?: string; baseAfter?: string } = {},
    ) => {
      const dir = mkdtempSync(join(tmpdir(), "tier0-"));
      writeFileSync(
        join(dir, "pr1"),
        JSON.stringify({ head: { sha: "abc" }, base: { ref: base }, changed_files: changed }),
      );
      writeFileSync(
        join(dir, "pr2"),
        JSON.stringify({
          head: { sha: headAfter },
          base: { ref: baseAfter },
          changed_files: changed,
        }),
      );
      writeFileSync(join(dir, "files"), JSON.stringify(files));
      writeFileSync(join(dir, "calls"), "");
      writeFileSync(join(dir, "pr_count"), "0");
      writeFileSync(
        join(dir, "gh"),
        `#!/bin/bash
if [ "$1" = api ] && [ "$2" = -X ] && [ "$3" = POST ]; then
  echo "$*" >> "${dir}/calls"
  exit 0
fi
url="" jq=""
while [ $# -gt 0 ]; do case "$1" in --jq) jq="$2"; shift ;; repos/*) url="$1" ;; esac; shift; done
case "$url" in
  repos/o/r/pulls/9)
    n=$(cat "${dir}/pr_count"); n=$((n + 1)); echo "$n" > "${dir}/pr_count"
    file="pr$n" ;;
  repos/o/r/pulls/9/files*) file=files ;;
  *) echo "unexpected: $url" >&2; exit 9 ;;
esac
if [ -n "$jq" ]; then exec jq -r "$jq" "${dir}/$file"; else exec cat "${dir}/$file"; fi
`,
      );
      chmodSync(join(dir, "gh"), 0o755);
      const script =
        workflow("tier0-review").jobs["tier0-check"]?.steps.find((s) => s.id === "check")?.run ??
        "";
      const ran = Bun.spawnSync(
        ["bash", "--noprofile", "--norc", "-eo", "pipefail", "-c", script],
        {
          env: {
            PATH: `${dir}:${process.env.PATH}`,
            GH_REPO: "o/r",
            PR_NUMBER: "9",
            HEAD_SHA: "abc",
          },
        },
      );
      const calls = readFileSync(join(dir, "calls"), "utf8").trim();
      rmSync(dir, { recursive: true });
      return {
        code: ran.exitCode,
        posted: calls.includes("statuses/abc") && calls.includes("context=review"),
      };
    };
    expect(runTier0([{ filename: "docs/README.md" }])).toEqual({ code: 0, posted: true });
    expect(runTier0([{ filename: "docs/a.md", previous_filename: "docs/b.md" }])).toEqual({
      code: 0,
      posted: true,
    });
    expect(runTier0([{ filename: "docs/a.md" }], { base: "main" })).toEqual({
      code: 0,
      posted: false,
    });
    expect(runTier0([{ filename: "docs/a.md" }], { baseAfter: "main" })).toEqual({
      code: 0,
      posted: false,
    });
    expect(runTier0([{ filename: "docs/a.md", previous_filename: "apps/a.ts" }])).toEqual({
      code: 0,
      posted: false,
    });
    expect(runTier0([{ filename: "docs/a.md" }, { filename: "README.md" }])).toEqual({
      code: 0,
      posted: false,
    });
    expect(runTier0([{ filename: "docs/a.md" }], { changed: 2 })).toEqual({
      code: 0,
      posted: false,
    });
    expect(runTier0([{ filename: "docs/a.md" }], { headAfter: "def" })).toEqual({
      code: 0,
      posted: false,
    });
  },
);

test("nightly-integration runs on schedule/dispatch on Linux only", () => {
  const nightly = workflow("nightly-integration");
  expect(Object.keys(nightly.on).sort()).toEqual(["schedule", "workflow_dispatch"]);
  expect(mac("nightly-integration", "push")).toEqual([]);
  const runs = nightly.jobs.integration?.steps.map((s) => s.run ?? "").join("\n") ?? "";
  expect(runs).toContain("models pull modnet");
  expect(runs).toContain("MOCKINGBIRD_CHROME=");
  expect(runs).toContain(".mockingbird");
  // Every part of the tests, each on its own machine: one job ran out of its hour (#1301).
  const parts = nightly.jobs.integration?.strategy?.matrix.part ?? [];
  expect(parts.length).toBeGreaterThan(1);
  expect(parts).toEqual(parts.map((_, i) => `${i + 1}/${parts.length}`));
  expect(runs).toMatch(/bun run test:integration --shard=\$\{\{ matrix\.part \}\}/);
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
