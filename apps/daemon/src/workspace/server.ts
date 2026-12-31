import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { type Agent, claude, gemini, opencode, scripted } from "@mockingbird/agents";
import { type Pace, watchGit } from "@mockingbird/versions";
import type { ClientMessage, ServerMessage } from "@mockingbird/wire";
import { clearLeftoversSoon } from "../leftovers.ts";
import { mockingbirdHome } from "../runtime.ts";
import { agentsView } from "./agents.ts";
import { api } from "./api.ts";
import { admit, changeType, harden, hostsFor, ownOrigin, plain } from "./auth.ts";
import { noteCopies } from "./copied.ts";
import { drafts, type StartDraft } from "./draft.ts";
import { type AskEngine, engineCalls } from "./engine.ts";
import type { Probe } from "./hand.ts";
import { sweep } from "./library.ts";
import { needs, type OpenInstaller } from "./needs.ts";
import { PAGE, page as servePage } from "./page.ts";
import { workspaceDb } from "./projects.ts";
import { tidied, tidyAll } from "./room.ts";
import { type Context, runs } from "./runs.ts";
import { sweepUploads } from "./uploads.ts";

/**
 * The workspace's server (#376): the page, its API and one WebSocket, on
 * 127.0.0.1 only, behind a token made new each start. It makes no call out;
 * it serves, and starts the agents the user picked.
 */

export type ServerOptions = {
  home?: string;
  port?: number;
  agents?: Agent[];
  page?: string;
  /** What renders a draft for the page, when not the engine: a test's stand-in. */
  draft?: StartDraft;
  /** What measures a clip's footage, when not ffprobe: a test's stand-in. */
  probe?: Probe;
  /** What asks the engine for a video's words and fixes one, when not the engine: a test's stand-in. */
  ask?: AskEngine;
  /** How long a word fix may take before it's stopped, when not a minute: a test's short one. */
  fixLimitMs?: number;
  /** The desktop app started this, so its page is on this computer (`needs.ts`). */
  ownWindow?: boolean;
  /** What opens Apple's installer, when not `xcode-select`: a test's stand-in. */
  openInstaller?: OpenInstaller;
  /** How often a missing git is looked for, and how long one has to answer: a test's short ones. */
  gitPace?: Pace;
};
export type Running = { url: string; port: number; token: string; stop(): Promise<void> };

/** The agents on offer: Claude, Gemini, OpenCode, and the scripted one for trying the workspace without an agent. */
const defaultAgents = (): Agent[] => [
  claude(),
  gemini(),
  opencode(),
  ...(process.env.MOCKINGBIRD_SCRIPTED === "1" ? [scripted()] : []),
];

/** The engine's own command, which an agent starts for mockingbird's editing tools. */
const CLI = join(import.meta.dir, "..", "cli.ts");

const STATE = "state";
const topic = (thread: string) => `thread:${thread}`;

export async function startServer(o: ServerOptions = {}): Promise<Running> {
  const home = o.home ?? mockingbirdHome();
  const dir = o.page ?? PAGE;
  const token = randomBytes(32).toString("hex");
  // Before anything here needs git, and before it listens: from then on no request waits for a missing one (#1361).
  const unwatch = await watchGit(() => ctx.changed(), o.gitPace);
  const ws = workspaceDb(home);
  for (const p of ws.projects()) sweep(p.dir);
  noteCopies(ws);
  let server: ReturnType<typeof Bun.serve<undefined>> | undefined;
  const send = (to: string, m: ServerMessage) => server?.publish(to, JSON.stringify(m));

  const agents = o.agents ?? defaultAgents();
  const about = agentsView(ws, agents);
  about.warm();
  const calls = engineCalls();
  const ctx: Context & { home: string; probe?: Probe; ask: AskEngine; fixLimitMs?: number } = {
    home,
    fixLimitMs: o.fixLimitMs,
    ...(o.probe && { probe: o.probe }),
    ask: o.ask ?? calls.ask,
    ws,
    agents,
    heard: about.heard,
    servers: {
      mockingbird: {
        command: process.execPath,
        args: [CLI, "mcp"],
        env: { MOCKINGBIRD_HOME: home },
      },
    },
    publish: (thread, m) => send(topic(thread), m),
    changed: () => send(STATE, { type: "state", state: routes.state() }),
    tell: (m) => send(STATE, m),
  };
  const turns = runs(ctx);
  const making = drafts(
    { ...ctx, running: turns.running, projectDir: (id) => ws.project(id)?.dir },
    o.draft,
  );
  const routes = api(ctx, turns, making, about, needs(o.ownWindow === true, o.openInstaller));
  turns.recover();

  server = Bun.serve<undefined>({
    hostname: "127.0.0.1",
    port: o.port ?? 0,
    // ponytail: no cap on a request's size, for uploads of whole videos; the token is the gate.
    maxRequestBodySize: Number.MAX_SAFE_INTEGER,
    async fetch(req, srv) {
      const url = new URL(req.url);
      const host = req.headers.get("host") ?? "";
      if (!hostsFor(srv.port ?? 0).has(host)) {
        return harden(
          plain(403, "Open the workspace at 127.0.0.1, from mockingbird's link."),
          host,
        );
      }
      try {
        const res = await route(req, url, srv, host);
        return res && harden(res, host);
      } catch (error) {
        // Without this Bun answers itself, with a stack trace and none of the headers.
        console.error(`mockingbird: ${(error as Error).stack}`);
        return harden(plain(500, "Something went wrong in mockingbird. Try again."), host);
      }
    },
    websocket: {
      open(socket) {
        socket.subscribe(STATE);
        socket.send(
          JSON.stringify({ type: "state", state: routes.state() } satisfies ServerMessage),
        );
      },
      message(socket, raw) {
        let m: ClientMessage;
        try {
          m = JSON.parse(String(raw));
        } catch {
          return;
        }
        if (typeof m?.thread !== "string") return;
        if (m.type === "unwatch") socket.unsubscribe(topic(m.thread));
        if (m.type !== "watch") return;
        // A page watches the conversation the user opened in it; one reconnecting opened nothing.
        // The side chat is watched beside the open one, so it's never what a new window opens (#536).
        if (m.again !== true && !ctx.ws.thread(m.thread)?.side) ctx.ws.openThread(m.thread);
        // The snapshot and the subscription in one step, so no message falls between them.
        const items = turns.items(m.thread);
        socket.send(
          JSON.stringify({ type: "thread", thread: m.thread, items } satisfies ServerMessage),
        );
        socket.subscribe(topic(m.thread));
      },
    },
  });

  async function route(
    req: Request,
    url: URL,
    srv: NonNullable<typeof server>,
    host: string,
  ): Promise<Response | undefined> {
    // A page on another site can open a WebSocket here with the cookie; its Origin gives it away.
    const refused = ownOrigin(req, host) ?? admit(req, url, token, srv.port ?? 0);
    if (refused) return refused;
    // A frame drawn in Chrome can take over Bun's default 10 s on a loaded Windows runner (#750); 255 s is its most.
    // Only here, after the token check: a client that hasn't sent one mustn't hold a socket that long.
    // So can making PNGs of the photos in a drop, a library or an edit that has none yet (#898),
    // hearing words that aren't kept yet, which can wait for another video first (#1360),
    // hearing a long recording for its wave, and looking through a thread, or deleting one or a whole project's, on a slow disk (#1362).
    const slow = /\/(captions|delete|file|frame|library|size|stays|still|thumb|wave)$/.test(
      url.pathname,
    );
    if (slow || req.method === "DELETE") srv.timeout(req, 255);
    if (url.pathname === "/api/ws") {
      return srv.upgrade(req) ? undefined : plain(400, "Connect with a WebSocket.");
    }
    if (url.pathname.startsWith("/api/")) {
      if (req.method === "POST" || req.method === "PATCH") {
        const wrongType = changeType(req, url);
        if (wrongType) return wrongType;
      }
      return routes.handle(req, url);
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      return plain(405, "The page can only be read.");
    }
    return servePage(dir, url.pathname);
  }

  const port = server.port ?? 0;
  clearLeftoversSoon();
  // Off the start: tidying and reading every project's versions can take a while. In this order,
  // so an upload only a deleted thread's versions named goes too (#1362).
  let stopping = false;
  const swept = tidyAll(ws, () => stopping).then(async () => {
    if (!stopping) await sweepUploads(home, ws);
  });
  return {
    url: `http://127.0.0.1:${port}/?token=${token}`,
    port,
    token,
    async stop() {
      unwatch();
      await turns.close();
      await making.close();
      await calls.close();
      server?.stop(true);
      stopping = true;
      // One that takes longer is ended with the engine, or goes on without it: neither loses anything.
      await Promise.race([Promise.all([swept, tidied()]), Bun.sleep(2000)]);
      ws.close();
    },
  };
}
