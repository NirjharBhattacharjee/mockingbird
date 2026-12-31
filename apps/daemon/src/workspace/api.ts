import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import type { WorkspaceThread } from "@mockingbird/store";
import { newThread } from "@mockingbird/versions";
import type {
  AnswerQuestion,
  DeleteThread,
  Effort,
  NewProject,
  NewThread,
  ProjectChange,
  Send,
  State,
  Thread,
  ThreadChange,
} from "@mockingbird/wire";
import { adoptProjectAsync } from "./adopt.ts";
import { type AgentsView, describe } from "./agents.ts";
import { choices } from "./choices.ts";
import { colourNotes } from "./colour-notes.ts";
import { frame } from "./composed.ts";
import { deleter, folderDeleted, stopFirst } from "./delete.ts";
import type { Drafts } from "./draft.ts";
import type { AskEngine } from "./engine.ts";
import { files } from "./files.ts";
import { lutOf } from "./grade.ts";
import { hand, type Probe } from "./hand.ts";
import type { needs } from "./needs.ts";
import { prefs } from "./prefs.ts";
import { createProjectAsync, FOLDER_GONE, threadsHome, videos } from "./projects.ts";
import { rooms } from "./room.ts";
import { type Context, plainText, Refuse, type Runs, sentence, titleOf } from "./runs.ts";
import { onlySafe, staying } from "./stays.ts";
import { upload } from "./upload.ts";
import { discardUpload } from "./uploads.ts";
import { video } from "./video.ts";
import { captionWords, wordFixes } from "./words.ts";

/** The routes in `packages/wire`, each answering JSON. */

/** Words, once any control character is out of them. */
const str = (v: unknown): v is string => typeof v === "string" && plainText(v).trim() !== "";
const UNREAD = "That request couldn't be read. Reload the page and try again.";
const SETTLED = "This thread is settled, so your message wasn't sent. Bring the thread back first.";
const ARCHIVED =
  "This project is archived, so your message wasn't sent. Bring the project back first.";

export function api(
  ctx: Context & { home: string; probe?: Probe; ask: AskEngine; fixLimitMs?: number },
  turns: Runs,
  drafts: Drafts,
  about: AgentsView,
  needed: ReturnType<typeof needs>,
) {
  const { ws } = ctx;
  const side = video(ctx, turns, drafts);
  const gone = deleter(ctx, turns, drafts);
  const room = rooms(ctx, turns, drafts);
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

  const state = (): State => {
    const missing = needed.now();
    return { ...lists(), ...(missing && { needs: missing }) };
  };
  const lists = (): State => ({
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
        ...(!existsSync(p.dir) && {
          missing: true as const,
          ...(folderDeleted(p.dir) && { removable: true as const }),
        }),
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

  const { settings, inherited, picked } = choices(ctx);

  async function change(path: string, body: unknown): Promise<unknown> {
    const b = (body ?? {}) as Record<string, unknown>;
    const projectPath = path.match(/^\/api\/projects\/([^/]+)$/);
    const threadsPath = path.match(/^\/api\/projects\/([^/]+)\/threads$/);
    const libraryPath = path.match(/^\/api\/projects\/([^/]+)\/library(?:\/(remove|rename))?$/);
    const m = path.match(
      /^\/api\/threads\/([^/]+)(?:\/(send|stop|answer|back|keep|edit|render|stop-render|delete))?$/,
    );
    if (path === "/api/projects") {
      const n = b as NewProject;
      const was = ws.projects(true);
      const p =
        "folder" in n && str(n.folder)
          ? await adoptProjectAsync(ws, n.folder, str(n.project) ? n.project : undefined)
          : "name" in n && str(n.name)
            ? await createProjectAsync(ws, n.name)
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
      // Its threads leave the list with it, side chats too, and nothing would show an agent in one (#913).
      if (c.archived === true) {
        for (const t of ws.threads(id)) stopFirst(turns, t.id, "archiving this project");
      }
      if (c.name !== undefined) {
        if (!str(c.name)) throw new Refuse(400, "Give the project a name.");
        ws.renameProject(id, plainText(c.name).trim());
      }
      if (c.archived !== undefined) ws.archiveProject(id, c.archived === true);
      ctx.changed();
      // Its threads are put away with it, so what can be made again goes as when one is settled (#1362).
      if (c.archived === true) for (const t of ws.threads(id)) await room.clear(t);
      return {};
    }
    if (threadsPath) {
      const project = findProject(threadsPath[1] as string);
      const n = b as NewThread;
      // A side chat is a new one each time (#664), named by its first message as a thread is.
      const side = n.side === true;
      if (!existsSync(project.dir)) {
        // Found gone only now: the open pages are told, so the list says so without a reload.
        ctx.changed();
        throw new Refuse(404, FOLDER_GONE);
      }
      const s = settings(n.agent === undefined ? { ...inherited(project.id), ...n } : n);
      // Every conversation is a thread of its own; nobody talks in the project folder itself.
      const name = `t-${randomBytes(4).toString("hex")}`;
      const dir = newThread(project.dir, name, threadsHome(ctx.home));
      // Numbered, so two started in a row can be told apart (#410). Side chats aren't in
      // the list: they take no number and aren't counted, so the ones listed never skip one.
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
        // The agent renders in the same folder, so a draft made by hand goes first, and so does
        // that of a change made meanwhile.
        do await drafts.stop(t.id);
        while (drafts.rendering(t.id));
        // A delete, a settle or a fixed word that started while the draft stopped wins: no agent
        // starts in a thread that has left the list (#913).
        gone.check(t.id);
        fixes.check(t.id);
        const now = findThread(t.id);
        if (now.archivedAt !== undefined) throw new Refuse(409, SETTLED);
        if (ws.project(now.projectId)?.archivedAt !== undefined) throw new Refuse(409, ARCHIVED);
        turns.send(now, { text: s.text, ...(s.files?.length && { files: s.files }) });
        return {};
      }
      if (m[2] === "back") return side.back(t, b);
      if (m[2] === "keep") {
        return await side.keep(t, b, () => {
          gone.check(t.id);
          fixes.check(t.id);
          findThread(t.id);
        });
      }
      if (m[2] === "edit") return byHand.edit(t, b);
      if (m[2] === "render") return byHand.render(t, b);
      if (m[2] === "stop-render") {
        // Cleared like a killed draft, then any preview a change made by hand waits for starts (#567).
        await drafts.stop(t.id, true);
        return {};
      }
      if (m[2] === "delete") {
        const { safe } = b as DeleteThread;
        await gone.remove(t, safe ? () => onlySafe(ctx, t.id) : undefined);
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
      if (c.archived === true) stopFirst(turns, t.id, "settling this thread");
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
        picked(t.id);
        turns.forget(t.id);
      }
      if (c.title !== undefined) {
        if (!str(c.title)) throw new Refuse(400, "Give the thread a title.");
        ws.changeThread(t.id, { title: titleOf(c.title) });
      }
      if (c.archived !== undefined) ws.changeThread(t.id, { archived: c.archived === true });
      ctx.changed();
      if (c.archived === true) await room.clear(t);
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
        const noted = url.pathname.match(/^\/api\/colour-notes(?:\/(yes|forget))?$/);
        if (noted) return Response.json(await colourNotes(ctx.home, req, noted[1]));
        if (req.method === "GET" && url.pathname === "/api/lut") return await lutOf(url);
        const seen = url.pathname.match(
          /^\/api\/threads\/([^/]+)\/(video|still|wave|source|tags|output|captions|colour|frame|stays|size)$/,
        );
        if (req.method === "GET" && seen) {
          const t = findThread(decodeURIComponent(seen[1] as string));
          if (seen[2] === "captions") return Response.json(await words(t, url));
          if (seen[2] === "stays") {
            const what = url.searchParams.get("for") === "delete" ? "delete" : "keep";
            return Response.json(staying(ctx, t, what));
          }
          if (seen[2] === "size") return Response.json({ bytes: await room.size(t) });
          if (seen[2] === "frame")
            return await frame(ctx, t, ctx.servers.mockingbird, url, req.signal);
          return await side.get(t, seen[2] as string, req, url);
        }
        const held = url.pathname.match(
          /^\/api\/projects\/([^/]+)\/library(?:\/(file|video|thumb))?$/,
        );
        if (req.method === "GET" && held) {
          return await library.get(findProject(held[1] as string), held[2] ?? "", req, url);
        }
        const listed = url.pathname.match(/^\/api\/projects\/([^/]+)$/);
        if (req.method === "DELETE" && listed) {
          await gone.removeProject(findProject(listed[1] as string), fixes.check);
          return Response.json({});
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
        if (url.pathname === "/api/needs/install") return Response.json(await needed.install());
        if (col) {
          const t = findThread(decodeURIComponent(col[1] as string));
          gone.check(t.id);
          return await side.colour(t, col[2] as string, body);
        }
        return Response.json(await change(url.pathname, body));
      } catch (error) {
        const status = error instanceof Refuse ? error.status : 400;
        return Response.json({ error: sentence(error) }, { status });
      }
    },
  };
}
