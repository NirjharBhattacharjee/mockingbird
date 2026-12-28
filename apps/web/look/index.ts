// Shows the owner every screen a PR changes, before and after, and posts their answer as the PR's
// `look` status. Run from a checkout of the PR's head: `bun run look <PR>`. The pictures are of the
// fake project and stay on this computer.
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { approve, changed, rejected, serveReview } from "./review.ts";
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

const { headRefOid: head, baseRefName, title, isCrossRepository } = await pull();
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

/** Builds the page as it was at `sha` into `dist`, in a checkout of its own that's then removed. */
async function buildAt(sha: string, dist: string) {
  const dir = mkdtempSync(join(tmpdir(), "look-base-"));
  try {
    await run(["git", "worktree", "add", "-q", "--detach", dir, sha]);
    await run([process.execPath, "install", "--frozen-lockfile"], dir);
    await run([process.execPath, "apps/web/build.ts"], dir);
    cpSync(join(dir, "apps/web/dist"), dist, { recursive: true });
  } finally {
    await run(["git", "worktree", "remove", "--force", dir]).catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  }
}

const work = mkdtempSync(join(store, "run-"));
process.once("exit", () => rmSync(work, { recursive: true, force: true }));
const [before, after] = [join(work, "before"), join(work, "after")];
console.log(`#${pr}: building ${base.slice(0, 7)} and ${head.slice(0, 7)}`);
await Promise.all([
  buildAt(base, join(work, "built-before")),
  run([process.execPath, "apps/web/build.ts"]).then(() =>
    cpSync(join(root, "apps/web/dist"), join(work, "built-after"), { recursive: true }),
  ),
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
for (const [id, why] of old) console.log(`shown as new, not reached before: ${id} (${why})`);

/** Posts the `look` status, unless the PR has moved on since its pictures were taken. */
async function post(state: "success" | "failure", description: string) {
  if ((await pull()).headRefOid !== head)
    throw new Error("The PR has a newer commit than these pictures. Run bun run look again.");
  await run([
    ...["gh", "api", "-X", "POST", `repos/{owner}/{repo}/statuses/${head}`],
    ...["-f", `state=${state}`, "-f", "context=look", "-f", `description=${description}`],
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
  async done(verdicts) {
    const no = verdicts.filter((v) => !v.ok);
    const all = `${verdicts.length} ${verdicts.length === 1 ? "screen" : "screens"}`;
    if (no.length) await post("failure", `${no.length} of ${all} rejected`);
    else await post("success", `${all} approved`);
    for (const v of verdicts) if (v.ok) approve(v.id, before, after, approved);
    if (no.length)
      await run(["gh", "pr", "comment", `${pr}`, "--body", rejected(screens, verdicts, head)]);
  },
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
