import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { appendDigest, changedPaths, classify, formatCard } from "./proof-card.ts";

const dir = mkdtempSync(join(tmpdir(), "mb-proof-card-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("classify assigns Tier 0 only to docs/**-only diffs and Tier 2 to high-risk paths", () => {
  expect(classify(["docs/README.md", "docs/MCP.md"])).toEqual({ tier: 0, riskPaths: [] });
  expect(classify(["docs/README.md", "README.md"])).toEqual({ tier: 1, riskPaths: [] });
  expect(classify(["apps/web/src/app.tsx"])).toEqual({ tier: 1, riskPaths: [] });
  expect(classify(["apps/daemon/test/mcp.test.ts"])).toEqual({ tier: 1, riskPaths: [] });
  expect(classify([".github/workflows/ci.yml", "apps/web/src/app.tsx"])).toEqual({
    tier: 2,
    riskPaths: [".github/workflows/ci.yml"],
  });
  expect(classify(["packages/store/src/db.ts", "apps/daemon/src/install/chrome.ts"])).toEqual({
    tier: 2,
    riskPaths: ["packages/store/src/db.ts", "apps/daemon/src/install/chrome.ts"],
  });
  expect(classify(["AGENTS.md"])).toEqual({ tier: 2, riskPaths: ["AGENTS.md"] });
});

test("formatCard emits exact lines and allows n/a for Before on refactors/docs", () => {
  const card = formatCard({
    pr: "1295",
    tier: 1,
    base: "1234567890abcdef",
    head: "fedcba0987654321",
    claim: "Motion output stays under -1 dBTP.",
    before: "n/a",
    after: "bun bench/edit.ts -> PASS (-2.0 dBTP)",
    riskPaths: [],
  });
  const lines = card.split("\n");
  expect(lines).toHaveLength(9);
  expect(lines[0]).toBe("PROOF #1295 · tier 1 · base 1234567 -> head fedcba0");
  expect(card).toContain("Before:       n/a");
  expect(card).toContain("Risk paths:   none");
  expect(card).toContain("Look:         n/a");
});

test("appendDigest writes and appends HTML-escaped cards with local image figures", () => {
  const card1 = formatCard({
    pr: "10",
    tier: 1,
    base: "aaaaaaa",
    head: "bbbbbbb",
    claim: "Fix <script> escaping",
    after: "bun test -> PASS",
    riskPaths: [],
  });
  const shot = join(dir, "still-1.png");
  const anchor1 = appendDigest(dir, "2026-12-27", "10", card1, [shot]);
  const anchor2 = appendDigest(dir, "2026-12-27", "11", "PROOF #11 · tier 0", []);
  expect(anchor1).toBe(`${join(dir, "2026-12-27.html")}#pr-10`);
  expect(anchor2).toBe(`${join(dir, "2026-12-27.html")}#pr-11`);
  const html = readFileSync(join(dir, "2026-12-27.html"), "utf8");
  expect(html).toContain('id="pr-10"');
  expect(html).toContain('id="pr-11"');
  expect(html).toContain("&lt;script&gt;");
  expect(html).not.toContain("<script>");
  expect(html).toContain(pathToFileURL(shot).href);

  // Preserves literal $$/$& sequences and replaces prior same-day entries for the same PR.
  appendDigest(dir, "2026-12-27", "10", "PROOF #10 · echo $$ && echo $& (updated)", []);
  const updated = readFileSync(join(dir, "2026-12-27.html"), "utf8");
  expect(updated.match(/id="pr-10"/g)).toHaveLength(1);
  expect(updated).toContain("echo $$ &amp;&amp; echo $&amp; (updated)");
  expect(updated).not.toContain("Fix &lt;script&gt; escaping");
  expect(updated).toContain('id="pr-11"');
});

test("changedPaths preserves both sides of renames and non-ASCII filenames unquoted", () => {
  const repo = mkdtempSync(join(dir, "repo-"));
  const run = (...args: string[]) => {
    const r = Bun.spawnSync(["git", ...args], { cwd: repo, stdout: "pipe", stderr: "pipe" });
    if (r.exitCode !== 0) throw new Error(r.stderr.toString());
    return r.stdout.toString().trim();
  };
  run("init", "-q", "-b", "main");
  run("config", "user.name", "Test");
  run("config", "user.email", "test@example.com");
  mkdirSync(join(repo, "packages/store/src"), { recursive: true });
  mkdirSync(join(repo, "docs"), { recursive: true });
  writeFileSync(join(repo, "packages/store/src/db.ts"), "export const a = 1;\n");
  run("add", ".");
  run("commit", "-q", "-m", "base");
  const base = run("rev-parse", "HEAD");

  run("mv", "packages/store/src/db.ts", "docs/db.ts");
  writeFileSync(join(repo, "packages/store/src/café.ts"), "export const b = 2;\n");
  run("add", ".");
  run("commit", "-q", "-m", "rename and non-ascii");
  const head = run("rev-parse", "HEAD");

  const paths = changedPaths(base, head, repo);
  expect(paths).toContain("packages/store/src/db.ts");
  expect(paths).toContain("docs/db.ts");
  expect(paths).toContain("packages/store/src/café.ts");
  expect(classify(paths)).toEqual({
    tier: 2,
    riskPaths: expect.arrayContaining(["packages/store/src/db.ts", "packages/store/src/café.ts"]),
  });
});
