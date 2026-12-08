import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { basename, join, relative } from "node:path";
import type { Agent } from "@mockingbird/agents";
import type { WorkspaceThread } from "@mockingbird/store";
import { newThread } from "@mockingbird/versions";
import type {
  AgentInfo,
  AnswerQuestion,
  Effort,
  NewProject,
  NewThread,
  ProjectChange,
  Send,
  State,
  Thread,
  ThreadChange,
} from "@mockingbird/wire";
import type { Drafts } from "./draft.ts";
import { files } from "./files.ts";
import { hand } from "./hand.ts";
import { adoptProject, createProject, threadsHome, videos } from "./projects.ts";
import { type Context, Refuse, type Runs, sentence, titleOf } from "./runs.ts";
import { video } from "./video.ts";

/** The routes in `packages/wire`, each answering JSON. */

const EFFORTS: Effort[] = ["low", "medium", "high", "xhigh", "max"];

/** An agent with no choices to offer, ready when its command is installed. */
const installed = (command: string, name: string) => (): Omit<AgentInfo, "id" | "name"> => {
  const ready = Bun.which(command) !== null;
  return {
    models: [],
    efforts: [],
    ready,
    ...(!ready && { why: `${name} isn't installed on this computer.` }),
  };
};

/** What the page shows about each agent mockingbird knows. An agent it doesn't know has no choices and is ready. */
const KNOWN: Record<string, () => Omit<AgentInfo, "id" | "name">> = {
  gemini: installed("gemini", "Gemini CLI"),
  opencode: installed("opencode", "OpenCode"),
  claude: () => {
    const ready = Bun.which("claude") !== null;
    return {
      models: ["sonnet", "opus", "haiku"],
      efforts: EFFORTS,
      ready,
      ...(!ready && { why: "Claude Code isn't installed on this computer." }),
    };
  },
};

export const describe = (a: Agent): AgentInfo => ({
  id: a.id,
  name: a.name,
  ...(KNOWN[a.id]?.() ?? { models: [], efforts: [], ready: true }),
});

const str = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";

export function api(ctx: Context & { home: string }, turns: Runs, drafts: Drafts) {
  const { ws } = ctx;
  const side = video(ctx, turns, drafts);
  const byHand = hand(ctx, turns, drafts);
  const library = files(ctx);

  const thread = (t: WorkspaceThread): Thread => ({
    id: t.id,
    project: t.projectId,
    title: t.title,
    agent: t.agent,
    ...(t.model && { model: t.model }),
    ...(t.effort && { effort: t.effort as Effort }),
    running: turns.running(t.id),
    waiting: turns.waiting(t.id),
    archived: t.archivedAt !== undefined,
    updatedAt: t.updatedAt,
  });

  const state = (): State => ({
    projects: ws.projects(true).map((p) => {
      let list: ReturnType<typeof videos> = [];
      try {
        list = videos(p.dir);
      } catch {
        // A project whose folder is gone or unreadable still lists, with no videos.
      }
      return {
        id: p.id,
        name: p.name,
        dir: p.dir,
        videos: list,
        archived: p.archivedAt !== undefined,
        threads: ws.threads(p.id).map(thread),
      };
    }),
    agents: ctx.agents.map(describe),
  });

  const findProject = (id: string) => {
    const p = ws.project(decodeURIComponent(id));
    if (!p) throw new Refuse(404, "That project isn't there any more.");
    return p;
  };

  const findThread = (id: string) => {
    const t = ws.thread(id);
    if (!t) throw new Refuse(404, "That thread isn't there any more. Reload the page.");
    return t;
  };

  /** The agent, model and effort a thread is set to: checked against what the agent offers. */
  const settings = (b: NewThread, fallback?: string) => {
    const infos = ctx.agents.map(describe);
    const agent = b.agent ?? fallback ?? (infos.find((a) => a.ready) ?? infos[0])?.id;
    const info = infos.find((a) => a.id === agent);
    if (!info) throw new Refuse(400, "That agent isn't on this computer. Pick another one.");
    if (b.effort !== undefined && !info.efforts.includes(b.effort)) {
      throw new Refuse(400, `${info.name} can't work at that effort. Pick another one.`);
    }
    if (b.model !== undefined && typeof b.model !== "string") {
      throw new Refuse(400, "Pick a model from the list.");
    }
    return { agent: info.id, model: b.model, effort: b.effort };
  };

  async function change(path: string, body: unknown): Promise<unknown> {
    const b = (body ?? {}) as Record<string, unknown>;
    const projectPath = path.match(/^\/api\/projects\/([^/]+)$/);
    const threadsPath = path.match(/^\/api\/projects\/([^/]+)\/threads$/);
    const libraryPath = path.match(/^\/api\/projects\/([^/]+)\/library$/);
    const m = path.match(
      /^\/api\/threads\/([^/]+)(?:\/(send|stop|answer|back|keep|edit|render))?$/,
    );
    if (path === "/api/projects") {
      const n = b as NewProject;
      const p =
        "folder" in n && str(n.folder)
          ? adoptProject(ws, n.folder)
          : "name" in n && str(n.name)
            ? createProject(ws, n.name)
            : undefined;
      if (!p) throw new Refuse(400, "Give the project a name, or pick its folder.");
      ws.openProject(p.id);
      ctx.changed();
      return { project: p.id };
    }
    if (libraryPath) return library.add(findProject(libraryPath[1] as string), b);
    if (projectPath) {
      const { id } = findProject(projectPath[1] as string);
      const c = b as ProjectChange;
      if (c.name !== undefined) {
        if (!str(c.name)) throw new Refuse(400, "Give the project a name.");
        ws.renameProject(id, c.name.trim());
      }
      if (c.archived !== undefined) ws.archiveProject(id, c.archived === true);
      ctx.changed();
      return {};
    }
    if (threadsPath) {
      const project = findProject(threadsPath[1] as string);
      const n = b as NewThread;
      const s = settings(n);
      // Every conversation is a thread of its own; nobody talks in the project folder itself.
      const name = `t-${randomBytes(4).toString("hex")}`;
      const dir = newThread(project.dir, name, threadsHome(ctx.home));
      const title = str(n.title) ? titleOf(n.title) : "New thread";
      ws.addThread({ id: name, projectId: project.id, name, dir, title, ...s });
      ws.touchThread(name);
      ctx.changed();
      return { thread: name };
    }
    if (m) {
      const t = findThread(decodeURIComponent(m[1] as string));
      if (m[2] === "send") {
        const s = b as Send;
        if (!str(s.text)) throw new Refuse(400, "Write a message first.");
        if (s.files !== undefined && !(Array.isArray(s.files) && s.files.every(str))) {
          throw new Refuse(400, "Those attached files couldn't be read. Attach them again.");
        }
        // The agent renders in the same folder, so a draft made by hand goes first.
        await drafts.stop(t.id);
        turns.send(t, { text: s.text, ...(s.files?.length && { files: s.files }) });
        return {};
      }
      if (m[2] === "back") return side.back(t, b);
      if (m[2] === "keep") return side.keep(t);
      if (m[2] === "edit") return byHand.edit(t, b);
      if (m[2] === "render") return byHand.render(t, b);
      if (m[2] === "stop") {
        turns.stop(t.id);
        return {};
      }
      if (m[2] === "answer") {
        const a = b as AnswerQuestion;
        if (!str(a.question) || typeof a.answer?.allow !== "boolean") {
          throw new Refuse(400, "Answer yes or no.");
        }
        turns.answer(t, a.question, a.answer);
        return {};
      }
      const c = b as ThreadChange;
      if (c.agent !== undefined || c.model !== undefined || c.effort !== undefined) {
        if (turns.running(t.id)) {
          throw new Refuse(409, "Wait for the agent to finish before changing how it works.");
        }
        const s = settings(
          { agent: c.agent ?? t.agent, model: c.model ?? undefined, effort: c.effort ?? undefined },
          t.agent,
        );
        const otherAgent = s.agent !== t.agent;
        // null puts a choice back to the agent's own default. A model or an effort
        // belongs to one agent, and so does its conversation.
        const kept = otherAgent ? null : undefined;
        ws.changeThread(t.id, {
          agent: s.agent,
          model: c.model !== undefined ? c.model : kept,
          effort: c.effort !== undefined ? c.effort : kept,
          ...(otherAgent && { session: null }),
        });
        turns.forget(t.id);
      }
      if (c.title !== undefined) {
        if (!str(c.title)) throw new Refuse(400, "Give the thread a title.");
        ws.changeThread(t.id, { title: titleOf(c.title) });
      }
      if (c.archived !== undefined) ws.changeThread(t.id, { archived: c.archived === true });
      ctx.changed();
      return {};
    }
    throw new Refuse(404, "There's nothing at that address.");
  }

  /** Saves an uploaded file under `<home>/uploads/<random>/`, keeping only its name's last part. */
  async function upload(req: Request, url: URL): Promise<{ path: string }> {
    const given = url.searchParams.get("name") ?? "";
    const name = basename(given.replaceAll("\\", "/"))
      // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters can't be in a file name.
      .replace(/[\u0000-\u001f:*?"<>|]+/g, " ")
      .replace(/^[.\s]+|\s+$/g, "");
    if (!name) throw new Refuse(400, "Give the file a name.");
    const folder = join(ctx.home, "uploads", randomBytes(8).toString("hex"));
    const path = join(folder, name);
    const inside = relative(folder, path);
    if (inside !== name) throw new Refuse(400, "That file name can't be used. Rename the file.");
    mkdirSync(folder, { recursive: true });
    const out = Bun.file(path).writer();
    // Streamed to disk: a video can be bigger than memory.
    for await (const chunk of req.body ?? []) out.write(chunk);
    await out.end();
    return { path };
  }

  return {
    state,
    async handle(req: Request, url: URL): Promise<Response> {
      try {
        if (req.method === "GET" && url.pathname === "/api/state") return Response.json(state());
        const seen = url.pathname.match(/^\/api\/threads\/([^/]+)\/(video|still|output)$/);
        if (req.method === "GET" && seen) {
          return await side.get(
            findThread(decodeURIComponent(seen[1] as string)),
            seen[2] as string,
            req,
            url,
          );
        }
        const held = url.pathname.match(
          /^\/api\/projects\/([^/]+)\/library(?:\/(file|video|thumb))?$/,
        );
        if (req.method === "GET" && held) {
          return await library.get(findProject(held[1] as string), held[2] ?? "", req, url);
        }
        if (req.method !== "POST") throw new Refuse(405, "There's nothing to get at that address.");
        if (url.pathname === "/api/uploads") return Response.json(await upload(req, url));
        let body: unknown;
        try {
          body = await req.json();
        } catch {
          throw new Refuse(400, "That request couldn't be read. Reload the page and try again.");
        }
        return Response.json(await change(url.pathname, body));
      } catch (error) {
        const status = error instanceof Refuse ? error.status : 400;
        if (!(error instanceof Refuse)) console.error(`mockingbird: ${(error as Error).stack}`);
        return Response.json({ error: sentence(error) }, { status });
      }
    },
  };
}
