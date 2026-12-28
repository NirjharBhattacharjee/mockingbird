// Which PRs look.yml makes wait for the owner's approval of the look, run with a stand-in `gh`.
import { expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** A status on the commit: its context, who posted it, and its description. */
type Said = [string, string, string];
type Look = {
  on: Record<string, unknown>;
  permissions: Record<string, string>;
  jobs: Record<string, { steps: { uses?: string; run?: string }[] }>;
};

// Windows' bash is another machine's, and the job runs on Linux.
test.skipIf(process.platform === "win32")(
  "look waits for the owner only when a PR can change the page, and keeps an answer already in",
  () => {
    const look = Bun.YAML.parse(
      readFileSync(join(import.meta.dir, "../.github/workflows/look.yml"), "utf8"),
    ) as Look;
    expect(Object.keys(look.on)).toEqual(["pull_request_target"]);
    // A job called "look" would have a check that counts as the status.
    expect(Object.keys(look.jobs)).toEqual(["look-needed"]);
    expect(look.permissions).toEqual({
      contents: "read",
      "pull-requests": "read",
      statuses: "write",
    });
    const steps = look.jobs["look-needed"]?.steps ?? [];
    expect(steps.every((s) => !s.uses)).toBe(true);

    /** The state posted for a PR of these files, or nothing. */
    const posted = (
      files: (string | { filename: string; previous_filename: string })[],
      { changed = files.length, head = "abc", base = "staging", said = [] as Said[] } = {},
    ) => {
      const dir = mkdtempSync(join(tmpdir(), "look-"));
      const put = (name: string, value: unknown) =>
        writeFileSync(join(dir, name), JSON.stringify(value));
      put("pr", { head: { sha: head }, base: { ref: base }, changed_files: changed });
      put(
        "files",
        files.map((f) => (typeof f === "string" ? { filename: f } : f)),
      );
      put(
        "status",
        said.map(([context, login, description]) => ({ context, creator: { login }, description })),
      );
      writeFileSync(
        join(dir, "gh"),
        `#!/bin/bash
case "$*" in
  *"-X POST repos/o/r/statuses/abc"*"context=look"*) echo "$*" > "${dir}/posted" ;;
  *repos/o/r/pulls/9/files*) cat "${dir}/files" ;;
  *repos/o/r/pulls/9) cat "${dir}/pr" ;;
  *"repos/o/r/commits/abc/statuses?per_page=100") cat "${dir}/status" ;;
  *) echo "unexpected: $*" >&2; exit 9 ;;
esac
`,
      );
      chmodSync(join(dir, "gh"), 0o755);
      const ran = Bun.spawnSync(
        ["bash", "--noprofile", "--norc", "-eo", "pipefail", "-c", steps[0]?.run ?? ""],
        {
          env: {
            PATH: `${dir}:${process.env.PATH}`,
            GH_REPO: "o/r",
            PR_NUMBER: "9",
            HEAD_SHA: "abc",
          },
        },
      );
      const at = join(dir, "posted");
      const state = existsSync(at) ? readFileSync(at, "utf8").match(/state=(\w+)/)?.[1] : undefined;
      rmSync(dir, { recursive: true });
      expect(ran.stderr.toString()).toBe("");
      expect(ran.exitCode).toBe(0);
      return state;
    };
    expect(posted(["docs/a.md", "apps/daemon/src/cli.ts"])).toBe("success");
    expect(posted(["apps/web/test/a.test.ts", "apps/web/look/index.ts"])).toBe("success");
    for (const file of [
      "apps/web/src/app.tsx",
      "packages/wire/src/a.ts",
      "bun.lock",
      "tsconfig.json",
    ])
      expect(posted(["docs/a.md", file])).toBe("pending");
    // Moved out of the page, or a list that isn't whole.
    const moved = { filename: "docs/a.md", previous_filename: "apps/web/src/a.tsx" };
    expect(posted([moved])).toBe("pending");
    expect(posted(["docs/a.md"], { changed: 2 })).toBe("pending");
    expect(posted(["apps/web/src/app.tsx"], { said: [["review", "owner", "Tier 1: pass"]] })).toBe(
      "pending",
    );
    // The owner's answer stands, whatever it was, but not once the PR is pointed at another branch.
    const yes: Said = ["look", "owner", "2 screens approved, against staging"];
    const bot: Said = ["look", "github-actions[bot]", "No screen can have changed"];
    expect(posted(["apps/web/src/app.tsx"], { said: [yes, bot] })).toBeUndefined();
    expect(posted(["docs/a.md"], { said: [yes] })).toBeUndefined();
    expect(posted(["apps/web/src/app.tsx"], { said: [yes], base: "agent/x" })).toBe("pending");
    const elsewhere: Said = ["look", "owner", "2 screens approved, against agent/x"];
    expect(posted(["apps/web/src/app.tsx"], { said: [elsewhere] })).toBe("pending");
    // Passed by this workflow before: looked at afresh. On another branch it can't tell.
    expect(posted(["apps/web/src/app.tsx"], { said: [bot, yes] })).toBe("pending");
    expect(posted(["docs/a.md"], { base: "agent/x" })).toBe("pending");
    expect(posted(["docs/a.md"], { head: "def" })).toBeUndefined();
  },
  20_000, // some fifteen runs of the step
);
