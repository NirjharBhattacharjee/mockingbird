import type { Effort, NewThread } from "@mockingbird/wire";
import { describe } from "./agents.ts";
import { type Context, Refuse } from "./runs.ts";

/** The agent, model and effort a thread works with: checked, inherited and remembered. */

/** What was picked on a thread in a project, and when. */
type Picked = { agent: string; model?: string; effort?: string; at: number };

export function choices(ctx: Pick<Context, "ws" | "agents">) {
  const { ws } = ctx;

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

  /** What was picked last on any thread, by project (#570). */
  const picks = (): Record<string, Picked> => {
    try {
      return JSON.parse(ws.setting("picks") ?? "{}");
    } catch {
      return {};
    }
  };

  /** Remembers what the thread `id` is set to now, as what its project's next thread starts with. */
  const picked = (id: string) => {
    const t = ws.thread(id);
    if (!t) return;
    const pick = { agent: t.agent, model: t.model, effort: t.effort, at: Date.now() };
    ws.setSetting("picks", JSON.stringify({ ...picks(), [t.projectId]: pick }));
  };

  /**
   * What was picked last sets a new conversation, in this project and else anywhere, then
   * what the conversations used last, while that agent is still installed. Nothing here
   * names an agent (#413).
   */
  const inherited = (projectId: string): NewThread => {
    const infos = ctx.agents.map(describe);
    const ready = (t: { agent: string } | undefined) =>
      !!t && infos.some((a) => a.id === t.agent && a.ready);
    const saved = picks();
    const threads = ws.threads();
    const last = [
      saved[projectId],
      Object.values(saved).sort((a, b) => b.at - a.at)[0],
      threads.find((t) => t.projectId === projectId && ready(t)),
      threads.find(ready),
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

  return { settings, picked, inherited };
}
