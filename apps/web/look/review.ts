import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { type Box, changes, decode } from "./compare.ts";
import { type Shot, shots } from "./shoot.ts";

/** The changed screens of a PR, and the page its owner approves or rejects each one on. */

export type Changed = {
  id: string;
  name: string;
  /** Not there before this PR. */
  fresh: boolean;
  width: number;
  height: number;
  boxes: Box[];
};
/** A PR's head commit and the branch it goes to. */
type Aim = { headRefOid: string; baseRefName: string };
export type Verdict = { id: string; ok: boolean; note: string };

const videos = (dir: string, id: string): Box[] =>
  JSON.parse(readFileSync(join(dir, `${id}.json`), "utf8"));

/** Where the picture of `id` in `b` isn't as in `a`. */
const between = async (a: string, b: string, id: string) =>
  changes(await decode(join(a, `${id}.png`)), await decode(join(b, `${id}.png`)), [
    ...videos(a, id),
    ...videos(b, id),
  ]);

/** Whether two folders' pictures of a screen look the same, or neither has one. */
async function same(a: string, b: string, id: string) {
  const [x, y] = [a, b].map((dir) => existsSync(join(dir, `${id}.png`)));
  return x && y ? !(await between(a, b, id)).length : x === y;
}

/**
 * The screens that differ between the pictures in `before` and `after`, but for those approved
 * already: a before and an after that look as they did then, kept under `approved`.
 */
export async function changed(before: string, after: string, approved: string, all = shots()) {
  const one = async ({ id, name, width, height }: Shot): Promise<Changed | undefined> => {
    const fresh = !existsSync(join(before, `${id}.png`));
    const boxes = fresh ? [] : await between(before, after, id);
    if (!fresh && !boxes.length) return;
    const kept = join(approved, "after");
    if (
      existsSync(join(kept, `${id}.png`)) &&
      (await same(join(approved, "before"), before, id)) &&
      (await same(kept, after, id))
    )
      return;
    return { id, name, fresh, width: width * 2, height: height * 2, boxes };
  };
  const found: Changed[] = [];
  // A few at a time: a desktop picture is 16 MB of pixels.
  for (let n = 0; n < all.length; n += 4) {
    const some = await Promise.all(all.slice(n, n + 4).map(one));
    found.push(...some.filter((c) => c !== undefined));
  }
  return found;
}

/** Keeps an approved screen's pictures, so it isn't asked about again while it looks the same. */
export function approve(id: string, before: string, after: string, approved: string) {
  for (const [from, to] of [
    [before, join(approved, "before")],
    [after, join(approved, "after")],
  ] as const) {
    mkdirSync(to, { recursive: true });
    for (const file of [`${id}.png`, `${id}.json`])
      if (existsSync(join(from, file))) copyFileSync(join(from, file), join(to, file));
  }
}

/** Why an answer about the PR as it was in `shot` isn't one about the PR `now`; nothing if it is. */
export function movedOn(shot: Aim, now: Aim) {
  if (now.headRefOid !== shot.headRefOid)
    return "The PR has a newer commit than these pictures. Run bun run look again.";
  if (now.baseRefName !== shot.baseRefName)
    return `The PR now goes to ${now.baseRefName}, and these pictures are against ${shot.baseRefName}. Run bun run look again.`;
}

/** Drops what was approved of a screen before, so it's asked about again. */
function forget(id: string, approved: string) {
  for (const side of ["before", "after"])
    for (const file of [`${id}.png`, `${id}.json`])
      rmSync(join(approved, side, file), { force: true });
}

/** What's posted on the PR for the screens rejected. */
export const rejected = (screens: Changed[], verdicts: Verdict[], sha: string) =>
  [
    `**Look: changes wanted** on ${sha.slice(0, 7)}`,
    "",
    ...verdicts
      .filter((v) => !v.ok)
      .map((v) => {
        const name = screens.find((s) => s.id === v.id)?.name ?? v.id;
        return `- **${name}:** ${v.note.trim().replace(/\s+/g, " ")}`;
      }),
  ].join("\n");

/**
 * Keeps the owner's answers and posts them with `status`, and with `comment` what was rejected. The
 * answers are kept first, each one replacing the last given for its screen: a post that fails is
 * sent again, maybe with other answers, and what was rejected must never be left as approved.
 */
export async function settle(o: {
  screens: Changed[];
  verdicts: Verdict[];
  before: string;
  after: string;
  approved: string;
  head: string;
  status: (state: "success" | "failure", description: string) => Promise<void>;
  comment: (body: string) => Promise<void>;
}) {
  for (const { id, ok } of o.verdicts) {
    forget(id, o.approved);
    if (ok) approve(id, o.before, o.after, o.approved);
  }
  const no = o.verdicts.filter((v) => !v.ok).length;
  const all = `${o.verdicts.length} ${o.verdicts.length === 1 ? "screen" : "screens"}`;
  if (!no) return o.status("success", `${all} approved`);
  await o.status("failure", `${no} of ${all} rejected`);
  await o.comment(rejected(o.screens, o.verdicts, o.head));
}

/** Why the verdicts can't be sent; nothing when each screen has one, and a rejection its reason. */
function lacking(verdicts: Verdict[], ids: Set<string>) {
  const said = new Set(verdicts.map((v) => v.id));
  if (verdicts.length !== ids.size || [...ids].some((id) => !said.has(id)))
    return "Every screen needs an answer.";
  if (verdicts.some((v) => !v.ok && !v.note.trim()))
    return "Say what's wrong with each rejected screen.";
}

/**
 * Serves the review on 127.0.0.1. Every request needs the key in `url`. `done` is called with a
 * verdict on every screen, and what it throws is shown on the page, which can then send again.
 */
export function serveReview(o: {
  title: string;
  screens: Changed[];
  before: string;
  after: string;
  done: (verdicts: Verdict[]) => Promise<void>;
}) {
  const key = crypto.randomUUID();
  const ids = new Set(o.screens.map((s) => s.id));
  const finished = Promise.withResolvers<Verdict[]>();
  let sending = false;
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      const { pathname, searchParams } = new URL(req.url);
      if (searchParams.get("key") !== key) return new Response("No", { status: 403 });
      if (pathname === "/") return new Response(Bun.file(join(import.meta.dir, "review.html")));
      if (pathname === "/screens") return Response.json({ title: o.title, screens: o.screens });
      const [, side, id = ""] = pathname.split("/");
      if ((side === "before" || side === "after") && ids.has(id))
        return new Response(Bun.file(join(o[side], `${id}.png`)));
      if (pathname !== "/send" || req.method !== "POST" || sending)
        return new Response("No", { status: 404 });
      const verdicts = (await req.json()) as Verdict[];
      const error = lacking(verdicts, ids);
      if (error) return Response.json({ error }, { status: 400 });
      sending = true;
      try {
        await o.done(verdicts);
      } catch (e) {
        sending = false;
        return Response.json({ error: (e as Error).message }, { status: 500 });
      }
      setTimeout(() => finished.resolve(verdicts), 200); // once the answer has gone
      return Response.json({});
    },
  });
  return { server, url: `http://127.0.0.1:${server.port}/?key=${key}`, finished: finished.promise };
}
