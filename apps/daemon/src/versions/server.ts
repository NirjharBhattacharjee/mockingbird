import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { frames } from "../inspect/frames.ts";
import {
  checkBranch,
  checkRev,
  EMPTY_TREE,
  git,
  history,
  isProjectRepo,
  merge,
  newThread,
  rollback,
  saveVersion,
  show,
  store,
  threadDir,
  threads,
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

type Message = { who: "you" | "agent"; text: string; time: number };

/** A thread's conversation, kept in .git beside its worktree. */
const chatFile = (dir: string, thread: string) =>
  join(store(dir, "chats"), `${checkBranch(thread)}.json`);

function chat(dir: string, thread: string): Message[] {
  try {
    return JSON.parse(readFileSync(chatFile(dir, thread), "utf8"));
  } catch {
    return [];
  }
}

function say(dir: string, thread: string, who: Message["who"], text: string) {
  const file = chatFile(dir, thread);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify([...chat(dir, thread), { who, text, time: Date.now() }]));
}

/**
 * Runs the agent CLI headless in the thread's worktree, streaming what it
 * prints, then saves a version. Each thread is its own folder, so an agent
 * that remembers per folder (claude -p --continue) keeps one conversation per thread.
 */
const running = new Set<string>(); // threads whose agent is working

function runAgent(root: string, thread: string, agent: string[], prompt: string): Response {
  const dir = threadDir(root, thread);
  say(root, thread, "you", prompt);
  running.add(thread);
  // After "--", a prompt starting with "-" can't pass as one of the agent's flags.
  const proc = Bun.spawn([...agent, "--", prompt], {
    cwd: dir,
    stdout: "pipe",
    stderr: "pipe",
    stdin: "ignore",
  });
  const body = new ReadableStream({
    async start(ctrl) {
      let text = "";
      const dec = new TextDecoder();
      const pump = async (s: ReadableStream<Uint8Array>) => {
        for await (const chunk of s) {
          text += dec.decode(chunk, { stream: true });
          ctrl.enqueue(chunk);
        }
      };
      await Promise.all([pump(proc.stdout), pump(proc.stderr)]);
      const code = await proc.exited;
      const saved = saveVersion(dir, { note: `Agent: ${prompt.slice(0, 60)}` });
      const tail = `\n[exit ${code}${saved ? `; saved "${saved}"` : ""}]`;
      say(root, thread, "agent", text.trim() + tail);
      running.delete(thread);
      ctrl.enqueue(new TextEncoder().encode(tail));
      ctrl.close();
    },
  });
  return new Response(body, { headers: { "content-type": "text/plain; charset=utf-8" } });
}

/** Each agent CLI the composer can pick, as its words. */
export type Options = {
  dir: string;
  host: string;
  port: number;
  token?: string;
  agents: string[][];
};

const out = (dir: string, args: string[]) => git(dir, args).out.trim();

/** Every thread for the sidebar: is its agent working, its last version, versions not yet in main. */
function sidebar(root: string) {
  const all = threads(root);
  const main = all[0]?.name ?? "main";
  return all.map(({ name }) => {
    const [time = "0", ...subject] = out(root, ["log", "-1", "--format=%ct%x09%s", name]).split(
      "\t",
    );
    const ahead =
      name === main ? 0 : Number(out(root, ["rev-list", "--count", `${main}..${name}`]));
    return {
      name,
      running: running.has(name),
      time: Number(time),
      subject: subject.join("\t"),
      ahead,
    };
  });
}

const FILES: Record<string, string> = {
  "/": "page.html",
  "/page.css": "page.css",
  "/page.js": "page.js",
  "/panel.css": "panel.css",
  "/panel.js": "panel.js",
};
const TYPES: Record<string, string> = { html: "text/html", css: "text/css", js: "text/javascript" };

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
  const json = (v: unknown, status = 200) => Response.json(v, { status });
  return Bun.serve({
    hostname: o.host,
    port: o.port,
    idleTimeout: 0, // an agent run can go quiet for minutes
    async fetch(req) {
      const url = new URL(req.url);
      if (!allowed(req, url, o.token)) return new Response("Forbidden", { status: 403 });
      const file = req.method === "GET" ? FILES[url.pathname] : undefined;
      if (file) {
        const type = TYPES[file.split(".").pop() ?? ""] ?? "text/plain";
        const headers: Record<string, string> = { "content-type": `${type}; charset=utf-8` };
        if (o.token && url.pathname === "/")
          headers["set-cookie"] = `mb_token=${o.token}; HttpOnly; SameSite=Strict; Path=/`;
        return new Response(Bun.file(new URL(`./${file}`, import.meta.url)), { headers });
      }
      try {
        const q = (k: string) => url.searchParams.get(k) ?? "";
        if (req.method === "GET" && url.pathname === "/api/state") {
          const d = threadDir(o.dir, q("thread"));
          const { branch, commits } = history(d);
          const list = sidebar(o.dir);
          const main = list[0]?.name ?? "main";
          // What this thread changed: from where it left main, or the last version on main.
          const base =
            branch === main ? (commits[1]?.sha ?? "root") : out(d, ["merge-base", main, "HEAD"]);
          return json({
            dir: d,
            agents: o.agents.map((a) => a.join(" ")),
            thread: branch,
            main,
            base,
            threads: list,
            commits,
            chat: chat(o.dir, branch),
          });
        }
        if (req.method === "GET" && url.pathname === "/api/project") {
          const rev = q("rev") === "root" ? undefined : checkRev(q("rev"));
          const text = rev && show(threadDir(o.dir, q("thread")), rev, "project.json");
          return json(text ? JSON.parse(text) : { clips: [], texts: [] });
        }
        if (req.method === "GET" && url.pathname === "/api/diff")
          return json(await diff(threadDir(o.dir, q("thread")), q("from"), q("to")));
        // JSON only: a form on another site can't send it without asking first (CORS).
        if (req.method !== "POST" || req.headers.get("content-type") !== "application/json") {
          return new Response("Not found", { status: 404 });
        }
        const a = (await req.json()) as Record<string, string>;
        const thread = String(a.thread ?? "");
        const d = threadDir(o.dir, thread);
        saveVersion(d); // anything changed by hand first, so a merge can't lose it
        const name = String(a.name ?? "");
        switch (url.pathname) {
          case "/api/rollback":
            return json({ message: rollback(d, String(a.sha ?? "")) });
          case "/api/thread":
            newThread(o.dir, name, d);
            return json({ message: `New thread ${name}, in its own worktree.`, thread: name });
          case "/api/merge":
            return json({ message: merge(d, name) });
          case "/api/agent": {
            const agent = o.agents[Number(a.agent ?? 0)];
            if (!agent) return json({ error: "No agent: start review with --agent." }, 400);
            const t = history(d).branch;
            if (running.has(t)) return json({ error: `${t}'s agent is still working.` }, 409);
            return runAgent(o.dir, t, agent, String(a.prompt ?? ""));
          }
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
commit, what changed in words with stills, roll back, and threads: each a
git worktree on its own branch with its own conversation.

  --port <n>       port (default 4870)
  --host <addr>    listen on another address, e.g. a Tailscale IP; needs the
                   token, made for you unless --token gives one
  --token <t>      the token for --host
  --agent <cmd>    an agent CLI each thread's conversation runs headless in
                   its folder, your message last, e.g. --agent "claude -p
                   --continue" (--continue keeps one conversation per
                   thread); give it more than once to pick one per message`;

export async function main(args: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    options: {
      port: { type: "string", default: "4870" },
      host: { type: "string", default: "127.0.0.1" },
      token: { type: "string" },
      agent: { type: "string", multiple: true },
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
  const token = remote ? (values.token || randomBytes(18).toString("base64url")) : values.token;
  // Split like a shell would for quoted words, so a path with spaces can be quoted.
  const agents = (values.agent ?? []).map((cmd) =>
    [...cmd.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3] ?? ""),
  );
  const server = startServer({ dir, host: values.host, port: Number(values.port), token, agents });
  const shown = values.host.includes(":") ? `[${values.host}]` : values.host;
  console.log(`Review page: http://${shown}:${server.port}/${token ? `?token=${token}` : ""}`);
  if (remote)
    console.log(
      "Anyone on that network with this link can edit the project; keep the token secret.",
    );
  await new Promise(() => {}); // serve until stopped
  return 0;
}
