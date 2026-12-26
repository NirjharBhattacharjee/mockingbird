// Emits a deterministic 10-line Proof Card for a PR and appends an entry to the
// local HTML Daily Proof Digest (never pushing images to git or public hosts).
// Usage: bun scripts/proof-card.ts --pr <N> --claim "<text>" --after "<cmd -> PASS>" [options]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

export type Tier = 0 | 1 | 2;

const TIER2_PATTERNS = [
  /^\.github\//,
  /(^|\/)CODEOWNERS$/,
  /^packages\/store\//,
  /^apps\/daemon\/src\/install\//,
  /^scripts\/install/,
  /^AGENTS\.md$/,
  /^apps\/daemon\/src\/workspace\/(server|token|auth)/,
  /(^|[/_-])(auth|migration|migrations|security)([/._-]|$)/i,
];

/** Classifies PR tier purely from changed repo paths (agents never pick their own tier). */
export function classify(paths: string[]): { tier: Tier; riskPaths: string[] } {
  const clean = paths.map((p) => p.trim()).filter(Boolean);
  if (clean.length > 0 && clean.every((p) => p.startsWith("docs/"))) {
    return { tier: 0, riskPaths: [] };
  }
  const riskPaths = clean.filter((p) => TIER2_PATTERNS.some((re) => re.test(p)));
  return { tier: riskPaths.length > 0 ? 2 : 1, riskPaths };
}

export type ProofInput = {
  pr: string;
  tier: Tier;
  base: string;
  head: string;
  claim: string;
  /** Measured failure on base, or "n/a" for refactors/docs. */
  before?: string;
  after: string;
  ci?: string;
  integration?: string;
  riskPaths: string[];
  look?: string;
  notProven?: string;
};

/** Exact 10-line Proof Card for PR bodies and the local daily digest. */
export function formatCard(p: ProofInput): string {
  const risk = p.riskPaths.length ? p.riskPaths.join(", ") : "none";
  return [
    `PROOF #${p.pr} · tier ${p.tier} · base ${p.base.slice(0, 7)} -> head ${p.head.slice(0, 7)}`,
    `Claim:        ${p.claim}`,
    `Before:       ${p.before?.trim() || "n/a"}`,
    `After:        ${p.after}`,
    `CI:           ${p.ci?.trim() || "pending"}`,
    `Integration:  ${p.integration?.trim() || "not needed (paths)"}`,
    `Risk paths:   ${risk}`,
    `Look:         ${p.look?.trim() || "n/a"}`,
    `Not proven:   ${p.notProven?.trim() || "none"}`,
  ].join("\n");
}

const escapeHtml = (s: string) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

const DIGEST_SHELL = (day: string) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Mockingbird Proof Digest · ${escapeHtml(day)}</title>
<style>
  :root { color-scheme: light dark; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  body { max-width: 960px; margin: 24px auto; padding: 0 16px; line-height: 1.45; }
  article { border: 1px solid color-mix(in srgb, currentColor 20%, transparent); border-radius: 8px; padding: 14px 16px; margin: 16px 0; }
  pre { margin: 0; white-space: pre-wrap; font-size: 13px; }
  .shots { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 12px; margin-top: 12px; }
  figure { margin: 0; }
  img { max-width: 100%; border-radius: 6px; border: 1px solid color-mix(in srgb, currentColor 15%, transparent); }
  figcaption { font-size: 12px; opacity: 0.75; margin-top: 4px; }
</style>
</head>
<body>
<h1>Mockingbird Proof Digest · ${escapeHtml(day)}</h1>
<!-- ENTRIES -->
</body>
</html>
`;

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Appends or replaces a proof card and optional local screenshots in `<dir>/<day>.html`. Returns `<file>#pr-<N>`. */
export function appendDigest(
  dir: string,
  day: string,
  pr: string,
  card: string,
  images: string[] = [],
): string {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${day}.html`);
  const existing = existsSync(file) ? readFileSync(file, "utf8") : DIGEST_SHELL(day);
  const shots = images.length
    ? `\n<div class="shots">${images
        .map((img) => {
          const abs = resolve(img);
          const url = pathToFileURL(abs).href;
          return `<figure><img src="${escapeHtml(url)}" alt="${escapeHtml(basename(abs))}"><figcaption>${escapeHtml(basename(abs))}</figcaption></figure>`;
        })
        .join("")}</div>`
    : "";
  const id = `pr-${escapeHtml(pr)}`;
  const article = `<article id="${id}"><pre>${escapeHtml(card)}</pre>${shots}</article>`;
  const prior = new RegExp(`<article id="${escapeRegExp(id)}">[\\s\\S]*?</article>`);
  let next: string;
  if (prior.test(existing)) {
    next = existing.replace(prior, () => article);
  } else if (existing.includes("<!-- ENTRIES -->")) {
    next = existing.replace("<!-- ENTRIES -->", () => `${article}\n<!-- ENTRIES -->`);
  } else {
    next = `${existing}\n${article}`;
  }
  writeFileSync(file, next);
  return `${file}#pr-${pr}`;
}

function git(args: string[], cwd?: string): string {
  const r = Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0)
    throw new Error(`git ${args.join(" ")} failed: ${r.stderr.toString().trim()}`);
  return r.stdout.toString();
}

/** Lists every changed path (both sides of renames, unquoted NUL-delimited) between base and head. */
export function changedPaths(base: string, head: string, cwd?: string): string[] {
  return git(["diff", "-z", "--no-renames", "--name-only", `${base}...${head}`], cwd)
    .split("\0")
    .filter(Boolean);
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      pr: { type: "string" },
      base: { type: "string", default: "origin/staging" },
      head: { type: "string", default: "HEAD" },
      claim: { type: "string" },
      before: { type: "string", default: "n/a" },
      after: { type: "string" },
      ci: { type: "string", default: "pending" },
      integration: { type: "string", default: "not needed (paths)" },
      "not-proven": { type: "string", default: "none" },
      digest: {
        type: "string",
        default:
          process.env.MOCKINGBIRD_DIGEST_DIR ??
          join(homedir(), ".claude", "dev-team", "dev-mockingbird", "digests"),
      },
      "no-digest": { type: "boolean", default: false },
      image: { type: "string", multiple: true },
    },
  });
  if (!values.pr || !values.claim || !values.after) {
    console.error(
      'Usage: bun scripts/proof-card.ts --pr <N> --claim "<AC>" --after "<cmd -> PASS>" [--before "<cmd -> FAIL | n/a>"] [--ci <url>] [--integration <note>] [--not-proven <gap>] [--image <png>] [--no-digest]',
    );
    process.exit(2);
  }
  const baseSha = git(["rev-parse", values.base]).trim();
  const headSha = git(["rev-parse", values.head]).trim();
  const changed = changedPaths(baseSha, headSha);
  const { tier, riskPaths } = classify(changed);
  const images = values.image ?? [];
  const day = new Date().toISOString().slice(0, 10);
  const look = values["no-digest"]
    ? "n/a"
    : `${join(values.digest, `${day}.html`)}#pr-${values.pr}`;
  const card = formatCard({
    pr: values.pr,
    tier,
    base: baseSha,
    head: headSha,
    claim: values.claim,
    before: values.before,
    after: values.after,
    ci: values.ci,
    integration: values.integration,
    riskPaths,
    look,
    notProven: values["not-proven"],
  });
  if (!values["no-digest"]) appendDigest(values.digest, day, values.pr, card, images);
  console.log(card);
}
