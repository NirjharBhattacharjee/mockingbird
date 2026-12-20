import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { check } from "@mockingbird/timeline";
import { Client } from "../src/mcp/client.ts";
import { handle } from "../src/mcp/server.ts";
import { mcpTools } from "../src/mcp/tools.ts";
import type { Message } from "../src/mcp/types.ts";
import { lookCheck } from "../src/project/look.ts";
import { projectTools } from "../src/project/tools.ts";

const tools = projectTools(() => {});
let dir = "";
let project = "";
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "mb-look-confirm-"));
  project = join(dir, "edit.json");
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  delete process.env.MOCKINGBIRD_LOOK_CONFIRM;
  delete process.env.MOCKINGBIRD_THREAD;
});

type Reply = { result: { content: { text: string }[]; isError?: boolean } };
const ELICITS = { protocolVersion: "2025-06-18", capabilities: { elicitation: {} } };

/**
 * A client that connects with `init` and answers every question the server
 * asks with `answer`, as a person in their app would (#321).
 */
async function session(answer: string, init: object = ELICITS) {
  const asked: string[] = [];
  const schemas: Record<string, unknown>[] = [];
  const replies: unknown[] = [];
  const send = (m: object) => {
    const { id, method, params } = m as Message & {
      params: { message: string; requestedSchema: Record<string, unknown>; _meta?: unknown };
    };
    if (method !== "elicitation/create") return;
    asked.push(params.message);
    schemas.push({ ...params.requestedSchema, _meta: params._meta });
    const back =
      answer === "error"
        ? { jsonrpc: "2.0", id, error: { code: -32601, message: "can't" } }
        : { jsonrpc: "2.0", id, result: { action: answer } };
    queueMicrotask(() => {
      handle(back as Message, tools, [], send, client).then((r) => replies.push(r));
    });
  };
  const client = new Client(send);
  await handle(
    { jsonrpc: "2.0", id: 0, method: "initialize", params: init },
    tools,
    [],
    send,
    client,
  );
  let n = 0;
  const edit = async (ops: object[]) =>
    (await handle(
      {
        jsonrpc: "2.0",
        id: ++n,
        method: "tools/call",
        params: { name: "edit", arguments: { project, ops } },
      },
      tools,
      [],
      send,
      client,
    )) as Reply;
  return { asked, schemas, replies, edit };
}

const text = (r: Reply) => r.result.content[0]?.text ?? "";
const saved = () => JSON.parse(readFileSync(project, "utf8"));
const clip = { op: "add", type: "clip", path: "talk.mp4", from: 0, to: 3 };
const approve = (mood = "calm") => ({
  op: "set",
  look: { file: "look.ts", mood, approved: true },
});

test("approving a look asks the user, and their yes is saved as theirs", async () => {
  const s = await session("accept");
  await s.edit([clip]);
  const r = await s.edit([approve()]);
  expect(s.asked).toHaveLength(1);
  expect(s.asked[0]).toContain("look.ts (calm)");
  expect(s.asked[0]).toContain(project);
  // The look's file stem rides along unshown, so the workspace shows its board (#420).
  // Codex drops the schema's field and keeps `_meta` (#701), so it's in both.
  expect(s.schemas[0]).toEqual({
    type: "object",
    properties: {},
    "x-mockingbird-look": "look",
    _meta: { "x-mockingbird-look": "look" },
  });
  expect(saved().look).toEqual({ file: "look.ts", mood: "calm", approved: true, by: "user" });
  expect(text(r)).toContain("look look.ts (calm), approved by the user");
  // The client's answer is a reply, not a request: it gets nothing back.
  expect(s.replies).toEqual([undefined]);
});

test("in a conversation the question names the mood and the video, no path, and still asks (#405)", async () => {
  process.env.MOCKINGBIRD_THREAD = dir;
  project = join(dir, "videos", "talk-short", "project.json");
  mkdirSync(dirname(project), { recursive: true });
  const s = await session("accept");
  await s.edit([clip]);
  await s.edit([approve("bold poster")]);
  expect(s.asked).toEqual([
    `Use the Bold poster look for the video "talk-short"? Every title and graphic is drawn in it. Say yes only if you've seen its look board and want it.`,
  ]);
  expect(saved().look.by).toBe("user");
  const no = await session("decline");
  const r = await no.edit([{ op: "set", look: { skipped: true } }]);
  expect(no.asked[0]).toBe(
    `Go without a look for the video "talk-short"? Its titles and graphics won't be drawn in a look made for it.`,
  );
  expect(r.result.isError).toBe(true);
  expect(saved().look.approved).toBe(true);
  expect([...s.asked, ...no.asked].join()).not.toContain(dir);
});

test("a no, or no answer, fails the whole batch and leaves the file as it was", async () => {
  for (const [answer, why] of [
    ["decline", "said no"],
    ["cancel", "app cancelled mockingbird's question"],
    ["error", "app cancelled mockingbird's question"],
  ]) {
    const s = await session(answer as string);
    await s.edit([clip]);
    const before = readFileSync(project, "utf8");
    const r = await s.edit([{ ...clip, from: 4, to: 6 }, approve()]);
    expect(r.result.isError).toBe(true);
    expect(text(r)).toContain(why as string);
    expect(readFileSync(project, "utf8")).toBe(before);
  }
});

test("skipping the look asks too", async () => {
  const s = await session("accept");
  await s.edit([{ op: "set", look: { skipped: true } }]);
  expect(s.asked[0]).toContain("Skip the look?");
  expect(s.schemas[0]).toEqual({ type: "object", properties: {} });
  expect(saved().look).toEqual({ skipped: true, by: "user" });
});

test("a look the user confirmed asks nothing again; a changed one does", async () => {
  const s = await session("accept");
  await s.edit([approve()]);
  await s.edit([approve(), clip]);
  expect(s.asked).toHaveLength(1);
  expect(saved().look.by).toBe("user");
  await s.edit([approve("loud")]);
  expect(s.asked).toHaveLength(2);
  // Taking the approval back asks nothing and records no one.
  await s.edit([{ op: "set", look: { file: "look.ts", approved: false } }]);
  expect(s.asked).toHaveLength(2);
  expect(saved().look).toEqual({ file: "look.ts", approved: false });
});

test("with no way to ask, it's the agent's word, and every place says so", async () => {
  const older = { protocolVersion: "2025-03-26", capabilities: { elicitation: {} } };
  for (const init of [{ protocolVersion: "2025-06-18", capabilities: {} }, older]) {
    const s = await session("accept", init);
    // A `by` the agent sends is the engine's to write.
    const look = { file: "look.ts", approved: true, by: "user" };
    const r = await s.edit([{ op: "set", look }]);
    expect(s.asked).toEqual([]);
    expect(saved().look.by).toBe("agent");
    expect(text(r)).toContain("approved on the agent's word, not confirmed by the user");
  }
  process.env.MOCKINGBIRD_LOOK_CONFIRM = "off";
  const s = await session("decline");
  await s.edit([{ op: "set", look: { skipped: true } }]);
  expect(s.asked).toEqual([]);
  expect(saved().look).toEqual({ skipped: true, by: "agent" });
});

test("a look on the agent's word is asked about again once the app can ask", async () => {
  await (await session("accept", {})).edit([approve()]);
  expect(saved().look.by).toBe("agent");
  const s = await session("accept");
  await s.edit([approve()]);
  expect(s.asked).toHaveLength(1);
  expect(saved().look.by).toBe("user");
});

test("a look's `by` is only user or agent", () => {
  const base = { version: 1, clips: [], texts: [], inserts: [], audio: [] };
  expect(() => check({ ...base, look: { skipped: true, by: "me" } })).toThrow(
    'look.by must be "user" or "agent"',
  );
});

test("render notes a look the user didn't confirm, and refuses one not settled", () => {
  const graphics = check({
    version: 1,
    clips: [{ id: "c1", path: "talk.mp4", from: 0, to: 3 }],
    texts: [{ id: "t1", text: "Hi", from: 0, to: 1 }],
    inserts: [],
    audio: [],
  });
  expect(() => lookCheck(graphics, project, false)).toThrow("Only the user's own reply counts");
  expect(lookCheck(graphics, project, true)).toBeUndefined();
  const skipped = (by?: "user" | "agent") => ({ ...graphics, look: { skipped: true, by } });
  expect(lookCheck(skipped("agent"), project, false)).toBe(
    "Look skipped on the agent's word, not confirmed by the user.",
  );
  expect(lookCheck(skipped(), project, false)).toContain("agent's word");
  expect(lookCheck(skipped("user"), project, false)).toBeUndefined();
});

test("a question still open when the client closes stdin is cancelled, and the server exits", async () => {
  const server = join(import.meta.dir, "../src/mcp/server.ts");
  const script = `import { serveTools } from ${JSON.stringify(server)};
const asks = { name: "asks", description: "", inputSchema: {},
  run: async (_a, call) => \`answer: \${await call.ask("yes?")}\` };
process.exit(await serveTools([asks], []));`;
  const proc = Bun.spawn(["bun", "-e", script], { stdin: "pipe", stdout: "pipe" });
  const lines = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: ELICITS },
    { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "asks", arguments: {} } },
  ];
  proc.stdin.write(lines.map((l) => `${JSON.stringify(l)}\n`).join(""));
  await proc.stdin.flush();
  // Wait for the question, then hang up without answering it.
  const reader = proc.stdout.getReader();
  let out = "";
  while (!out.includes("elicitation/create")) {
    const { value, done } = await reader.read();
    if (done) break;
    out += new TextDecoder().decode(value);
  }
  proc.stdin.end();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    out += new TextDecoder().decode(value);
  }
  expect(await proc.exited).toBe(0);
  expect(out).toContain('"text":"answer: cancel"');
});

test("SIGTERM while a question is open cancels it and exits 143 within the grace (#729)", async () => {
  const server = join(import.meta.dir, "../src/mcp/server.ts");
  const script = `import { serveTools } from ${JSON.stringify(server)};
const asks = { name: "asks", description: "", inputSchema: {},
  run: async (_a, call) => { await call.ask("yes?"); await new Promise(() => {}); } };
process.exit(await serveTools([asks], []));`;
  const proc = Bun.spawn(["bun", "-e", script], { stdin: "pipe", stdout: "pipe" });
  const lines = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: ELICITS },
    { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "asks", arguments: {} } },
  ];
  proc.stdin.write(lines.map((l) => `${JSON.stringify(l)}\n`).join(""));
  await proc.stdin.flush();
  const reader = proc.stdout.getReader();
  let out = "";
  while (!out.includes("elicitation/create")) {
    const { value, done } = await reader.read();
    if (done) break;
    out += new TextDecoder().decode(value);
  }
  // The tool never ends, even once its question is cancelled: only the grace ends it.
  const asked = performance.now();
  proc.kill("SIGTERM");
  expect(await proc.exited).toBe(143);
  expect(performance.now() - asked).toBeLessThan(4500);
});

test("a question asked after the client closed is cancelled without being sent", async () => {
  const sent: object[] = [];
  const client = new Client((m) => sent.push(m));
  client.started(ELICITS, ELICITS.protocolVersion);
  client.close();
  expect(await client.ask?.("yes?")).toBe("cancel");
  expect(sent).toEqual([]);
});

test("a draft with graphics waits for the look too, and an approved look has to be there (#264)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mb-gate-"));
  try {
    const tool = (name: string) =>
      mcpTools(
        async () => ({}),
        () => {},
      ).find((t) => t.name === name) as { run: (a: Record<string, unknown>) => Promise<string> };
    const project = join(dir, "edit.json");
    await tool("edit").run({
      project,
      ops: [
        { op: "add", type: "clip", path: "talk.mp4", from: 0, to: 3 },
        { op: "add", type: "text", text: "Hi", clip: "c1", from: 0, to: 1 },
      ],
    });
    await expect(tool("render").run({ project, draft: true })).rejects.toThrow(
      "hasn't approved a look",
    );
    await tool("edit").run({
      project,
      ops: [{ op: "set", look: { file: "gone.ts", approved: true } }],
    });
    await expect(tool("render").run({ project })).rejects.toThrow("isn't there");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
