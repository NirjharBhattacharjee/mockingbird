/**
 * One call of a checkout's own MCP tools, for an agent that has only a shell
 * (evals/README.md): `bun evals/eyes/call.ts --engine <checkout> [--in <folder>] <tool> '<json>'`.
 * It starts that checkout's server as a client would, so the reply is what a
 * client gets, prints its text and writes its pictures to files.
 * `help [tool]` prints what a client says of the tools. The home is
 * a throwaway one in the folder: `--in`, or where the call's `project` is.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";

/** What the tools keep, and what was called, in an agent's folder. */
export const KEPT = ".engine";
export type Called = {
  tool: string;
  pictures: number;
  failed: boolean;
  /** Things it was asked to measure, how many missed what they were meant for, and how many were only near white. */
  things: number;
  doubts: number;
  white: number;
};

/** The lines of a `color_read` reply that doubt their thing. `white`: only for being near white, which is about the camera's curve and not the point. */
export function doubtsIn(text: string): { doubts: number; white: number } {
  const why = text.split("\n").flatMap((l) => l.split(". doubt: ")[1] ?? []);
  const white = why.filter((w) => w.split("; ").every((r) => r.startsWith("near white"))).length;
  return { doubts: why.length - white, white };
}

/** Every call made in `folder`, oldest first. */
export function calls(folder: string): Called[] {
  const file = join(folder, KEPT, "calls.jsonl");
  if (!existsSync(file)) return [];
  const lines = readFileSync(file, "utf8").trim().split("\n");
  return lines.filter(Boolean).map((l) => JSON.parse(l));
}

type Tool = { name: string; description?: string; inputSchema?: object };
type Block = { type: string; text?: string; data?: string };
type Reply = {
  id?: number;
  error?: { message: string };
  result?: { content?: Block[]; isError?: boolean; tools?: Tool[] };
};

/** One question to `engine`'s own server, started in `folder` and stopped after, and its answer. */
async function ask(engine: string, folder: string, method: string, params: object) {
  const real = join(homedir(), ".mockingbird");
  // Asked before anything's made there, through any link on the way.
  let there = resolve(folder);
  while (!existsSync(there)) there = dirname(there);
  if (existsSync(real) && !relative(realpathSync(real), realpathSync(there)).startsWith(".."))
    throw new Error("Not in the real ~/.mockingbird.");
  mkdirSync(folder, { recursive: true });
  const at = realpathSync(folder);
  const kept = join(at, KEPT);
  const tmp = join(kept, "tmp");
  mkdirSync(tmp, { recursive: true });
  const server = Bun.spawn(["bun", join(resolve(engine), "apps/daemon/src/cli.ts"), "mcp"], {
    cwd: at,
    env: {
      ...process.env,
      ...{ MOCKINGBIRD_HOME: join(kept, "home"), TMPDIR: tmp },
      MOCKINGBIRD_PROJECTS: join(kept, "projects"),
    },
    ...{ stdin: "pipe", stdout: "pipe", stderr: "inherit" },
  });
  const clientInfo = { name: "eval-eyes", version: "1" };
  const asks = [
    {
      ...{ id: 1, method: "initialize" },
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo },
    },
    { method: "notifications/initialized" },
    { id: 2, method, params },
  ];
  for (const a of asks) server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...a })}\n`);
  await server.stdin.flush();
  let reply: Reply | undefined;
  let text = "";
  const decoder = new TextDecoder();
  // It's left open until the answer is here: a server may stop when nobody's there.
  for await (const chunk of server.stdout) {
    text += decoder.decode(chunk, { stream: true });
    const lines = text.split("\n");
    text = lines.pop() ?? "";
    reply = lines
      .filter(Boolean)
      .map((l): Reply => JSON.parse(l))
      .find((m) => m.id === 2);
    if (reply) break;
  }
  server.stdin.end();
  await server.exited;
  if (!reply) throw new Error(`${method}: the engine stopped without an answer.`);
  return { reply, at, kept };
}

/** What a client tells an agent of the tools: a line each, or all there is on `name`. Not counted as a call. */
export async function help(engine: string, folder: string, name?: string): Promise<string> {
  const tools = (await ask(engine, folder, "tools/list", {})).reply.result?.tools ?? [];
  if (!name)
    return tools
      .map((t) => `${t.name}: ${(t.description ?? "").match(/^.*?[.!?](?=\s|$)/s)?.[0] ?? ""}`)
      .join("\n");
  const tool = tools.find((t) => t.name === name);
  if (!tool)
    throw new Error(`No tool "${name}". There are: ${tools.map((t) => t.name).join(", ")}`);
  const { description, inputSchema } = tool;
  return JSON.stringify({ name, description, inputSchema });
}

/** `tool`'s reply, its text and its pictures' files in the order they came. */
export async function call(engine: string, folder: string, tool: string, args: object) {
  const params = { name: tool, arguments: args };
  const { reply, at, kept } = await ask(engine, folder, "tools/call", params);
  const failed = !!reply.error || !!reply.result?.isError;
  const n = calls(at).length + 1;
  const out: string[] = reply.error ? [reply.error.message] : [];
  let pictures = 0;
  for (const b of reply.result?.content ?? []) {
    if (b.type !== "image") {
      out.push(b.text ?? "");
      continue;
    }
    const file = join(kept, `reply-${n}-${++pictures}.jpg`);
    await Bun.write(file, Buffer.from(b.data ?? "", "base64"));
    out.push(`[picture] ${file}`);
  }
  const said = out.join("\n");
  // Today's engine names its pictures in the text and sends none; one that does both has each once.
  const named = new Set(said.match(/\/[^"\n]+\.(jpe?g|png)/g));
  const asked = (args as { things?: unknown }).things;
  const things = Array.isArray(asked) && !failed ? asked.length : 0;
  const line: Called = {
    ...{ tool, failed, things, ...doubtsIn(said) },
    pictures: Math.max(pictures, named.size - pictures),
  };
  appendFileSync(join(kept, "calls.jsonl"), `${JSON.stringify(line)}\n`);
  await Bun.write(join(kept, `reply-${n}.txt`), said);
  return { text: said, failed };
}

if (import.meta.main) {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { engine: { type: "string" }, in: { type: "string" } },
  });
  const [tool, json = "{}"] = positionals;
  if (!tool || !values.engine) {
    console.error("bun evals/eyes/call.ts --engine <checkout> [--in <folder>] <tool> '<json>'");
    process.exit(2);
  }
  if (tool === "help") {
    console.log(await help(values.engine, resolve(values.in ?? "."), positionals[1]));
    process.exit();
  }
  const args = JSON.parse(json);
  const folder = values.in ?? (args.project ? dirname(resolve(args.project)) : ".");
  const { text, failed } = await call(values.engine, resolve(folder), tool, args);
  console.log(text);
  process.exitCode = failed ? 1 : 0;
}
