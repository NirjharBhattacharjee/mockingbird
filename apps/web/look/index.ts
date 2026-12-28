// Shows the owner every screen a PR changes, before and after, and posts their answer as the PR's
// `look` status. Run from a checkout of the PR's head: `bun run look <PR>`. The pictures are of the
// fake project and stay on this computer.
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { changed, movedOn, serveReview, settle } from "./review.ts";
import { shoot, shots } from "./shoot.ts";

const root = join(import.meta.dir, "../../..");

async function run(cmd: string[], cwd = root) {
  const p = Bun.spawn(cmd, { cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const [out, err] = await Promise.all([
    new Response(p.stdout).text(),
    new Response(p.stderr).text(),
  ]);
  if ((await p.exited) !== 0) throw new Error(`${cmd.slice(0, 3).join(" ")}: ${err.trim()}`);
  return out.trim();
}

const pr = Number(process.argv[2]);
if (!Number.isInteger(pr) || pr < 1) {
  console.error("Usage: bun run look <PR number>, from a checkout of the PR's head");
  process.exit(2);
}

type Pull = { headRefOid: string; baseRefName: string; title: string; isCrossRepository: boolean };
const FIELDS = "headRefOid,baseRefName,title,isCrossRepository";
const pull = async (): Promise<Pull> =>
  JSON.parse(await run(["gh", "pr", "view", `${pr}`, "--json", FIELDS]));

const shot = await pull();
const { headRefOid: head, baseRefName, title, isCrossRepository } = shot;
// Its code runs here.
if (isCrossRepository) throw new Error(`#${pr} is from a fork: read it before running any of it.`);
if ((await run(["git", "rev-parse", "HEAD"])) !== head)
  throw new Error(`This checkout isn't #${pr}'s head, ${head.slice(0, 7)}.`);
if (await run(["git", "status", "--porcelain", "--untracked-files=no"]))
  throw new Error("This checkout has changes that aren't in the PR.");
await run(["git", "fetch", "-q", "origin", baseRefName]);
const base = await run(["git", "merge-base", `origin/${baseRefName}`, head]);

const store = join(
  process.env.MOCKINGBIRD_LOOK_DIR ?? join(homedir(), ".cache", "mockingbird-look"),
  `pr-${pr}`,
);
const approved = join(store, "approved");
mkdirSync(store, { recursive: true });

const work = mkdtempSync(join(store, "run-"));
const checkouts = new Set<string>();
process.once("exit", () => {
  // Stopped half way, git still lists the checkouts made here. Only these: others aren't ours.
  for (const dir of checkouts)
    Bun.spawnSync(["git", "worktree", "remove", "--force", dir], { cwd: root });
  rmSync(work, { recursive: true, force: true });
});
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => process.exit(130));

/** Builds the page as it was at `sha` into `dist`, in a checkout of its own that goes when this ends. */
async function buildAt(sha: string, dist: string) {
  const dir = mkdtempSync(join(work, "at-"));
  checkouts.add(dir);
  await run(["git", "worktree", "add", "-q", "--detach", dir, sha]);
  await run([process.execPath, "install", "--frozen-lockfile"], dir);
  await run([process.execPath, "apps/web/build.ts"], dir);
  cpSync(join(dir, "apps/web/dist"), dist, { recursive: true });
}

const [before, after] = [join(work, "before"), join(work, "after")];
console.log(`#${pr}: building ${base.slice(0, 7)} and ${head.slice(0, 7)}`);
await Promise.all([
  buildAt(base, join(work, "built-before")),
  // Not from this checkout: what's installed here may not be what the PR asks for.
  buildAt(head, join(work, "built-after")),
]);
console.log(`taking ${shots().length} pictures of each`);
const [old, now] = await Promise.all([
  shoot(join(work, "built-before"), before),
  shoot(join(work, "built-after"), after),
]);
if (now.size) {
  const list = [...now].map(([id, why]) => `  ${id}: ${why}`).join("\n");
  throw new Error(`Screens that can't be reached (apps/web/test/screens.ts):\n${list}`);
}
for (const [id, why] of old)
  console.log(`shown as new, not reached before this PR: ${id} (${why})`);

/**
 * Posts the `look` status, unless the PR has moved on since its pictures were taken. It ends with
 * the base they're against: look.yml drops the answer if the PR is pointed at another.
 */
async function post(state: "success" | "failure", description: string) {
  const moved = movedOn(shot, await pull());
  if (moved) throw new Error(moved);
  await run([
    ...["gh", "api", "-X", "POST", `repos/{owner}/{repo}/statuses/${head}`],
    ...[
      "-f",
      `state=${state}`,
      "-f",
      "context=look",
      "-f",
      `description=${description}, against ${baseRefName}`,
    ],
  ]);
}

const screens = await changed(before, after, approved);
if (!screens.length) {
  const some = existsSync(join(approved, "after"));
  await post("success", some ? "Every changed screen is approved" : "No screen changed");
  console.log(some ? "nothing new to approve" : "no screen changed");
  process.exit(0);
}

const review = serveReview({
  title: `#${pr} ${title}`,
  screens,
  before,
  after,
  done: (verdicts) =>
    settle({
      ...{ screens, verdicts, before, after, approved, head, status: post },
      comment: async (body) => void (await run(["gh", "pr", "comment", `${pr}`, "--body", body])),
    }),
});
// The link is opened, not printed: the answer is the owner's, not whoever reads this output.
const openers: Record<string, string[]> = {
  darwin: ["open"],
  win32: ["rundll32", "url.dll,FileProtocolHandler"],
};
await run([...(openers[process.platform] ?? ["xdg-open"]), review.url]);
console.log(`${screens.length} changed screens are open in the browser, waiting for an answer`);
const verdicts = await review.finished;
await review.server.stop(true);
for (const v of verdicts) console.log(`${v.ok ? "approved" : "rejected"} ${v.id} ${v.note}`.trim());
process.exit(verdicts.every((v) => v.ok) ? 0 : 1);
