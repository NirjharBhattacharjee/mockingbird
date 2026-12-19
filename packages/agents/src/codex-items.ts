import { obj, str } from "./jsonrpc.ts";
import { type AgentEvent, clip } from "./types.ts";

type ToolState = "running" | "done" | "failed";
const STATES: Record<string, ToolState> = {
  inProgress: "running",
  completed: "done",
  failed: "failed",
  declined: "failed",
  interrupted: "failed",
};

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/**
 * A thread item that is a tool, as the tool event it stands for. Messages,
 * thoughts and plans are none, and so is what mockingbird never starts (a
 * review) or what says nothing new (a subagent's comings and goings, a hook's
 * prompt). An item with no status of its own is done once it's `completed`.
 */
export function codexTool(
  item: unknown,
  completed = false,
): Extract<AgentEvent, { type: "tool" }> | undefined {
  const i = obj(item);
  const id = str(i.id);
  if (!id) return undefined;
  const state = STATES[str(i.status) ?? ""] ?? (completed ? "done" : "running");
  const ended = state !== "running";
  const text = (t: string | undefined) => (ended && t ? { output: clip(t) } : {});
  const base = { type: "tool" as const, id, state };
  switch (i.type) {
    case "commandExecution":
      return {
        ...base,
        name: "command",
        input: { command: i.command, cwd: i.cwd },
        ...text(str(i.aggregatedOutput)),
      };
    case "fileChange": {
      const changes = list(i.changes).map(obj);
      return {
        ...base,
        name: "edit",
        input: { files: changes.map((c) => c.path) },
        ...text(changes.map((c) => str(c.diff) ?? "").join("\n")),
      };
    }
    case "mcpToolCall": {
      // Named as Claude names them, so the conversation labels mockingbird's tools the same way.
      const out = list(obj(i.result).content)
        .map((c) => (obj(c).type === "text" ? (str(obj(c).text) ?? "") : ""))
        .join("");
      return {
        ...base,
        name: `mcp__${str(i.server)}__${str(i.tool)}`,
        input: i.arguments,
        ...text(str(obj(i.error).message) ?? out),
      };
    }
    case "dynamicToolCall":
      return { ...base, name: str(i.tool) ?? "tool", input: i.arguments };
    case "webSearch":
      return { ...base, name: "web search", input: { query: i.query } };
    case "imageView":
      return { ...base, name: "view image", input: { path: i.path } };
    case "imageGeneration":
      return {
        ...base,
        name: "make an image",
        input: { prompt: i.revisedPrompt },
        ...text(str(i.savedPath)),
      };
    // A subagent: named as Claude's are, so the conversation calls it a hand-off.
    case "collabAgentToolCall":
      return {
        ...base,
        name: "Agent",
        input: { action: i.tool, prompt: i.prompt, model: i.model },
      };
    case "contextCompaction":
      return { ...base, name: "compact the conversation" };
    default:
      return undefined;
  }
}
