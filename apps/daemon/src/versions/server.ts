import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, rmSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { frames } from "../inspect/frames.ts";
import {
  branch,
  checkRev,
  EMPTY_TREE,
  history,
  isProjectRepo,
  merge,
  rollback,
  saveVersion,
  switchTo,
} from "./git.ts";
import { type Change, changesIn, type Shot } from "./words.ts";

/**
 * `mockingbird review`: a local page showing a project's versions (#363).
 * It listens on this computer only unless `--host` names another address,
 * and then every request needs the token.
 */

const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const MAX_STILLS = 8;

/** A still of `shot` as a data: URL, or undefined if it can't be made (no ffmpeg, a moved file). */
async function still(dir: string, shot: Shot | undefined): Promise<string | undefined> {
  if (!shot) return;
  try {
    const listed = await frames(resolve(dir, shot.path), 1, { from: shot.t, to: shot.t + 0.5 });
    const file = listed.match(/\] (.+\.jpg)$/m)?.[1];
    if (!file) return;
    const data = readFileSync(file).toString("base64");
    rmSync(dirname(file), { recursive: true, force: true });
    return `data:image/jpeg;base64,${data}`;
  } catch {
    return;
  }
}

/** The changes from `from` to `to` in words, the first few with stills. */
async function diff(dir: string, from: string, to: string) {
  const changes: Change[] = changesIn(
    dir,
    from === "root" ? EMPTY_TREE : checkRev(from),
    checkRev(to),
  );
  return Promise.all(
    changes.map(async (c, i) => ({
      text: c.text,
      before: i < MAX_STILLS ? await still(dir, c.before) : undefined,
      after: i < MAX_STILLS ? await still(dir, c.after) : undefined,
    })),
  );
}

/** Runs the agent CLI headless in the project folder, streaming what it prints, then saves a version. */
function runAgent(dir: string, agent: string[], prompt: string): Response {
  // After "--", a prompt starting with "-" can't pass as one of the agent's flags.
  const proc = Bun.spawn([...agent, "--", prompt], {
    cwd: dir,
    stdout: "pipe",
    stderr: "pipe",
    stdin: "ignore",
  });
  const body = new ReadableStream({
    async start(ctrl) {
      const pump = async (s: ReadableStream<Uint8Array>) => {
        for await (const chunk of s) ctrl.enqueue(chunk);
      };
      await Promise.all([pump(proc.stdout), pump(proc.stderr)]);
      const code = await proc.exited;
      const saved = saveVersion(dir, { note: `Agent: ${prompt.slice(0, 60)}` });
      ctrl.enqueue(
        new TextEncoder().encode(`\n[exit ${code}${saved ? `; saved "${saved}"` : ""}]\n`),
      );
      ctrl.close();
    },
  });
  return new Response(body, { headers: { "content-type": "text/plain; charset=utf-8" } });
}

export type Options = { dir: string; host: string; port: number; token?: string; agent: string[] };

const same = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Whether a request may in: the token when there is one, else only from this computer by name. */
function allowed(req: Request, url: URL, token: string | undefined): boolean {
  if (token) {
    const given =
      req.headers.get("authorization")?.replace(/^Bearer /, "") ??
      /(?:^|;\s*)mb_token=([^;]+)/.exec(req.headers.get("cookie") ?? "")?.[1] ??
      // The link's ?token= only opens the page, which then sets the cookie.
      (url.pathname === "/" ? url.searchParams.get("token") : null) ??
      "";
    return same(given, token);
  }
  // A page on another site can point a name it controls at 127.0.0.1; the Host header gives it away.
  return LOOPBACK.has(url.hostname);
}

export function startServer(o: Options) {
  const page = readFileSync(new URL("./page.html", import.meta.url), "utf8");
  const json = (v: unknown, status = 200) => Response.json(v, { status });
  return Bun.serve({
    hostname: o.host,
    port: o.port,
    idleTimeout: 0, // an agent run can go quiet for minutes
    async fetch(req) {
      const url = new URL(req.url);
      if (!allowed(req, url, o.token)) return new Response("Forbidden", { status: 403 });
      if (req.method === "GET" && url.pathname === "/") {
        const headers: Record<string, string> = { "content-type": "text/html; charset=utf-8" };
        if (o.token)
          headers["set-cookie"] = `mb_token=${o.token}; HttpOnly; SameSite=Strict; Path=/`;
        return new Response(page, { headers });
      }
      try {
        if (req.method === "GET" && url.pathname === "/api/state")
          return json({ dir: o.dir, agent: o.agent.length > 0, ...history(o.dir) });
        if (req.method === "GET" && url.pathname === "/api/diff") {
          return json(
            await diff(o.dir, url.searchParams.get("from") ?? "", url.searchParams.get("to") ?? ""),
          );
        }
        // JSON only: a form on another site can't send it without asking first (CORS).
        if (req.method !== "POST" || req.headers.get("content-type") !== "application/json") {
          return new Response("Not found", { status: 404 });
        }
        const a = (await req.json()) as Record<string, string>;
        saveVersion(o.dir); // anything changed by hand first, so a switch or merge can't lose it
        const name = String(a.name ?? "");
        switch (url.pathname) {
          case "/api/rollback":
            return json({ message: rollback(o.dir, String(a.sha ?? "")) });
          case "/api/branch":
            branch(o.dir, name);
            return json({ message: `On new branch ${name}.` });
          case "/api/switch":
            switchTo(o.dir, name);
            return json({ message: `On ${name}.` });
          case "/api/merge":
            return json({ message: merge(o.dir, name) });
          case "/api/agent":
            if (!o.agent.length)
              return json({ error: "No agent: start review with --agent." }, 400);
            return runAgent(o.dir, o.agent, String(a.prompt ?? ""));
        }
        return new Response("Not found", { status: 404 });
      } catch (error) {
        return json({ error: (error as Error).message }, 400);
      }
    },
  });
}

const USAGE = `Usage: mockingbird review [project folder or project.json] [options]

Serves a page in your browser with the project's versions: every edit's
commit, what changed in words with stills, roll back, branches.

  --port <n>       port (default 4870)
  --host <addr>    listen on another address, e.g. a Tailscale IP; needs the
                   token, made for you unless --token gives one
  --token <t>      the token for --host
  --agent <cmd>    a chat box runs this agent CLI headless in the folder with
                   your message last, e.g. --agent "claude -p"`;

export async function main(args: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    options: {
      port: { type: "string", default: "4870" },
      host: { type: "string", default: "127.0.0.1" },
      token: { type: "string" },
      agent: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
    allowPositionals: true,
  });
  if (values.help) {
    console.log(USAGE);
    return 0;
  }
  const target = resolve(positionals[0] ?? ".");
  const dir = existsSync(target) && statSync(target).isFile() ? dirname(target) : target;
  if (!existsSync(resolve(dir, "project.json")) && !isProjectRepo(dir)) {
    console.error(`No project in ${dir}: give the folder holding project.json.`);
    return 2;
  }
  if (!isProjectRepo(dir, true)) {
    console.error(`${dir} is inside another git repo or can't be versioned (is git installed?).`);
    return 1;
  }
  saveVersion(dir); // anything changed by hand since the last edit
  const remote = !LOOPBACK.has(values.host);
  const token = remote ? (values.token ?? randomBytes(18).toString("base64url")) : values.token;
  // Split like a shell would for quoted words, so a path with spaces can be quoted.
  const agent = [...(values.agent ?? "").matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map(
    (m) => m[1] ?? m[2] ?? m[3] ?? "",
  );
  const server = startServer({ dir, host: values.host, port: Number(values.port), token, agent });
  const shown = values.host.includes(":") ? `[${values.host}]` : values.host;
  console.log(`Review page: http://${shown}:${server.port}/${token ? `?token=${token}` : ""}`);
  if (remote)
    console.log(
      "Anyone on that network with this link can edit the project; keep the token secret.",
    );
  await new Promise(() => {}); // serve until stopped
  return 0;
}
