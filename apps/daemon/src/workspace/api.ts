import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import type { WorkspaceThread } from "@mockingbird/store";
import { newThread } from "@mockingbird/versions";
import type {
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
import { type AgentsView, describe } from "./agents.ts";
import { deleter } from "./delete.ts";
import type { Drafts } from "./draft.ts";
import type { AskEngine } from "./engine.ts";
import { files } from "./files.ts";
import { hand, type Probe } from "./hand.ts";
import { prefs } from "./prefs.ts";
import { adoptProject, createProject, FOLDER_GONE, threadsHome, videos } from "./projects.ts";
import { remove, renders } from "./renders.ts";
import { type Context, plainText, Refuse, type Runs, sentence, titleOf } from "./runs.ts";
import { sideChat } from "./side-chat.ts";
import { upload } from "./upload.ts";
import { discardUpload } from "./uploads.ts";
import { video } from "./video.ts";
import { captionWords, wordFixes } from "./words.ts";

/** The routes in `packages/wire`, each answering JSON. */

/** Words, once any control character is out of them. */
const str = (v: unknown): v is string => typeof v === "string" && plainText(v).trim() !== "";
const UNREAD = "That request couldn't be read. Reload the page and try again.";

export function api(
  ctx: Context & { home: string; probe?: Probe; ask: AskEngine; fixLimitMs?: number },
  turns: Runs,
  drafts: Drafts,
  about: AgentsView,
) {
  const { ws } = ctx;
  const side = video(ctx, turns, drafts);
  const gone = deleter(ctx, turns, drafts);
  const still = (id: string) => {
    gone.check(id);
    findThread(id);
  };
  const fixes = wordFixes(ctx, ctx.ask, still, ctx.fixLimitMs);
  const byHand = hand(ctx, turns, drafts, still, fixes, ctx.probe);
  const words = captionWords(ctx, ctx.ask);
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
    ...(t.openedAt !== undefined && { openedAt: t.openedAt }),
    ...(t.side && { side: t.side }),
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
        ...(!existsSync(p.dir) && { missing: true as const }),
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
    // An agent that lists no models takes any name; one that lists them takes only those (#428).
    const { models } = info;
    if (
      b.model !== undefined &&
      (typeof b.model !== "string" || (models.length > 0 && !models.includes(b.model)))
    ) {
      throw new Refuse(400, "Pick a model from the list.");
    }
    return { agent: info.id, model: b.model, effort: b.effort };
  };

  /** The agent, model and effort picked last on any thread, by project (#570). */
  type Pick = { agent: string; model?: string; effort?: string; at: number };
  const picks = (): Record<string, Pick> => {
    try {
      return JSON.parse(ws.setting("picks") ?? "{}");
    } catch {
      return {};
    }
  };

  /**
   * What was picked last sets a new conversation, in this project and else anywhere, then
   * what the conversation used last, while that agent is still installed. Nothing here
   * names an agent (#413).
   */
  const inherited = (projectId: string): NewThread => {
    const infos = ctx.agents.map(describe);
    const ready = (t: { agent: string } | undefined) =>
      !!t && infos.some((a) => a.id === t.agent && a.ready);
    const picked = picks();
    const all = ws.threads();
    const last = [
      picked[projectId],
      Object.values(picked).sort((a, b) => b.at - a.at)[0],
      all.find((t) => t.projectId === projectId && ready(t)),
      all.find(ready),
    ].find(ready);
    const info = infos.find((a) => a.id === last?.agent);
    if (!last || !info) return {};
    // A model or effort the agent has stopped offering is left to its own default.
    const model = last.model && (!info.models.length || info.models.includes(last.model));
    const effort = last.effort && info.efforts.includes(last.effort as Effort);
    return {
      agent: last.agent,
      ...(model && { model: last.model }),
      ...(effort && { effort: last.effort as Effort }),
    };
  };

  async function change(path: string, body: unknown): Promise<unknown> {
    const b = (body ?? {}) as Record<string, unknown>;
    const projectPath = path.match(/^\/api\/projects\/([^/]+)$/);
    const threadsPath = path.match(/^\/api\/projects\/([^/]+)\/threads$/);
    const libraryPath = path.match(/^\/api\/projects\/([^/]+)\/library(?:\/(remove|rename))?$/);
    const m = path.match(
      /^\/api\/threads\/([^/]+)(?:\/(send|stop|answer|back|keep|edit|render|delete))?$/,
    );
    if (path === "/api/projects") {
      const n = b as NewProject;
      const was = ws.projects(true);
      const p =
        "folder" in n && str(n.folder)
          ? adoptProject(ws, n.folder)
          : "name" in n && str(n.name)
            ? createProject(ws, n.name)
            : undefined;
      if (!p) throw new Refuse(400, "Give the project a name, or pick its folder.");
      // A folder that's already open in the list is gone to, and the page says so (#410).
      const already = was.some((x) => x.id === p.id && x.dir === p.dir && !x.archivedAt);
      ws.openProject(p.id);
      ctx.changed();
      return { project: p.id, ...(already && { already }) };
    }
    if (libraryPath) {
      const p = findProject(libraryPath[1] as string);
      return libraryPath[2] ? library.change(p, libraryPath[2], b) : library.add(p, b);
    }
    if (projectPath) {
      const { id } = findProject(projectPath[1] as string);
      const c = b as ProjectChange;
      if (c.name !== undefined) {
        if (!str(c.name)) throw new Refuse(400, "Give the project a name.");
        ws.renameProject(id, plainText(c.name).trim());
      }
      if (c.archived !== undefined) ws.archiveProject(id, c.archived === true);
      ctx.changed();
      return {};
    }
    if (threadsPath) {
      const project = findProject(threadsPath[1] as string);
      const n = b as NewThread;
      const side = n.side === true;
      const had = side ? sideChat(ws, project.id, ctx.changed) : undefined;
      if (had) return { thread: had };
      if (!existsSync(project.dir)) {
        // Found gone only now: the open pages are told, so the list says so without a reload.
        ctx.changed();
        throw new Refuse(404, FOLDER_GONE);
      }
      const s = settings(n.agent === undefined ? { ...inherited(project.id), ...n } : n);
      // Every conversation is a thread of its own; nobody talks in the project folder itself.
      const name = `t-${randomBytes(4).toString("hex")}`;
      const dir = newThread(project.dir, name, threadsHome(ctx.home));
      // Numbered, so two started in a row can be told apart (#410). The side chat isn't in
      // the list: it takes no number and isn't counted, so the ones listed never skip one.
      const listed = ws.threads(project.id).filter((x) => !x.side);
      const taken = new Set(listed.map((x) => x.title));
      let k = taken.size + 1;
      while (taken.has(`New thread ${k}`)) k++;
      const title = str(n.title) ? titleOf(n.title) : side ? "New thread" : `New thread ${k}`;
      ws.addThread({ id: name, projectId: project.id, name, dir, title, side, ...s });
      ws.touchThread(name);
      ctx.changed();
      return { thread: name };
    }
    if (m) {
      const t = findThread(decodeURIComponent(m[1] as string));
      if (m[2] !== "stop") gone.check(t.id);
      // What would change the video waits for a word being fixed (#408).
      if (m[2] && ["send", "back", "keep", "delete"].includes(m[2])) fixes.check(t.id);
      if (m[2] === "send") {
        const s = b as Send;
        if (!str(s.text)) throw new Refuse(400, "Write a message first.");
        if (s.files !== undefined && !(Array.isArray(s.files) && s.files.every(str))) {
          throw new Refuse(400, "Those attached files couldn't be read. Attach them again.");
        }
        // The agent renders in the same folder, so a draft made by hand goes first.
        await drafts.stop(t.id);
        // A delete, or a fixed word, that started while the draft stopped wins.
        gone.check(t.id);
        fixes.check(t.id);
        findThread(t.id);
        turns.send(t, { text: s.text, ...(s.files?.length && { files: s.files }) });
        return {};
      }
      if (m[2] === "back") return side.back(t, b);
      if (m[2] === "keep") return side.keep(t);
      if (m[2] === "edit") return byHand.edit(t, b);
      if (m[2] === "render") return byHand.render(t, b);
      if (m[2] === "delete") {
        await gone.remove(t);
        return {};
      }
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
        // What's picked on any thread, old or new, is what the next one starts with (#570).
        const now = ws.thread(t.id);
        if (now) {
          const pick = { agent: now.agent, model: now.model, effort: now.effort, at: Date.now() };
          ws.setSetting("picks", JSON.stringify({ ...picks(), [t.projectId]: pick }));
        }
        turns.forget(t.id);
      }
      if (c.title !== undefined) {
        if (!str(c.title)) throw new Refuse(400, "Give the thread a title.");
        ws.changeThread(t.id, { title: titleOf(c.title) });
      }
      if (c.archived !== undefined) ws.changeThread(t.id, { archived: c.archived === true });
      // A settled thread's previews go, and its full renders stay (#426).
      if (c.archived === true) {
        await drafts.stop(t.id);
        if (!turns.running(t.id)) remove(t.dir, renders(t.dir));
      }
      ctx.changed();
      return {};
    }
    throw new Refuse(404, "There's nothing at that address.");
  }

  return {
    state,
    async handle(req: Request, url: URL): Promise<Response> {
      try {
        if (req.method === "GET" && url.pathname === "/api/state") return Response.json(state());
        if (url.pathname === "/api/prefs") return Response.json(await prefs(ws, req));
        if (req.method === "GET" && url.pathname === "/api/agents") {
          return Response.json(await about.report());
        }
        const seen = url.pathname.match(
          /^\/api\/threads\/([^/]+)\/(video|still|output|captions|colour)$/,
        );
        if (req.method === "GET" && seen) {
          const t = findThread(decodeURIComponent(seen[1] as string));
          if (seen[2] === "captions") return Response.json(await words(t, url));
          return await side.get(t, seen[2] as string, req, url);
        }
        const held = url.pathname.match(
          /^\/api\/projects\/([^/]+)\/library(?:\/(file|video|thumb))?$/,
        );
        if (req.method === "GET" && held) {
          return await library.get(findProject(held[1] as string), held[2] ?? "", req, url);
        }
        if (req.method !== "POST") throw new Refuse(405, "There's nothing to get at that address.");
        if (url.pathname === "/api/uploads") return Response.json(await upload(ctx.home, req, url));
        const col = url.pathname.match(/^\/api\/threads\/([^/]+)\/colour\/(reference|match)$/);
        let body: unknown;
        try {
          body = await req.json();
        } catch {
          throw new Refuse(400, UNREAD);
        }
        // Every change is an object; JSON that's null, a string, a number or a list isn't one (#428).
        if (body === null || typeof body !== "object" || Array.isArray(body)) {
          throw new Refuse(400, UNREAD);
        }
        if (url.pathname === "/api/uploads/discard") {
          return Response.json({
            removed: await discardUpload(ctx.home, ws, (body as { path?: unknown }).path),
          });
        }
        if (col) {
          const t = findThread(decodeURIComponent(col[1] as string));
          gone.check(t.id);
          return await side.colour(t, col[2] as string, body);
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
