import { expect, test } from "bun:test";
import { spawn } from "@mockingbird/motion/children";
import { Client } from "../src/mcp/client.ts";
import { handle, PROMPTS } from "../src/mcp/server.ts";
import type { Message } from "../src/mcp/types.ts";

const echo = {
  name: "echo",
  description: "says it back",
  inputSchema: { type: "object" },
  run: async (a: Record<string, unknown>) => {
    if (a.fail) throw new Error("it failed");
    return String(a.text);
  },
};
const call = (id: number, method: string, params?: object) =>
  handle({ jsonrpc: "2.0", id, method, ...(params && { params }) }, [echo]);

test("offers its newest protocol version when the client's isn't one it speaks", async () => {
  expect(await call(9, "initialize", { protocolVersion: "1999-01-01" })).toMatchObject({
    result: { protocolVersion: "2025-06-18" },
  });
});

test("answers initialize with the client's protocol version, and tools and prompts", async () => {
  expect(await call(1, "initialize", { protocolVersion: "2025-03-26" })).toEqual({
    jsonrpc: "2.0",
    id: 1,
    result: {
      protocolVersion: "2025-03-26",
      capabilities: { tools: {}, prompts: {} },
      serverInfo: { name: "mockingbird", version: "1" },
      instructions: expect.stringContaining("guide"),
    },
  });
});

test("lists tools without their code, and calls them", async () => {
  expect(await call(2, "tools/list")).toEqual({
    jsonrpc: "2.0",
    id: 2,
    result: {
      tools: [{ name: "echo", description: "says it back", inputSchema: { type: "object" } }],
    },
  });
  expect(await call(3, "tools/call", { name: "echo", arguments: { text: "hi" } })).toEqual({
    jsonrpc: "2.0",
    id: 3,
    result: { content: [{ type: "text", text: "hi" }] },
  });
});

test("a tool's failure is a result marked isError; an unknown tool or method is an error", async () => {
  expect(await call(4, "tools/call", { name: "echo", arguments: { fail: true } })).toMatchObject({
    result: { content: [{ text: "it failed" }], isError: true },
  });
  expect(await call(5, "tools/call", { name: "nope" })).toMatchObject({ error: { code: -32602 } });
  expect(await call(6, "resources/list")).toMatchObject({ error: { code: -32601 } });
});

test("notifications get no reply", async () => {
  expect(
    await handle({ jsonrpc: "2.0", method: "notifications/initialized" }, [echo]),
  ).toBeUndefined();
});

test("lists prompts without their text, and fills one in with its arguments", async () => {
  const ask = (id: number, method: string, params?: object) =>
    handle({ jsonrpc: "2.0", id, method, ...(params && { params }) }, [], PROMPTS);
  expect(await ask(1, "prompts/list")).toMatchObject({
    result: { prompts: [{ name: "make_short", arguments: [{ name: "path", required: true }] }] },
  });
  const got = await ask(2, "prompts/get", {
    name: "make_short",
    arguments: { path: "/a/talk.mp4" },
  });
  expect(got).toMatchObject({
    result: { messages: [{ role: "user", content: { type: "text" } }] },
  });
  expect(JSON.stringify(got)).toContain("/a/talk.mp4");
  expect(await ask(3, "prompts/get", { name: "make_short" })).toMatchObject({
    error: { code: -32602, message: "make_short needs path" },
  });
  expect(await ask(4, "prompts/get", { name: "nope" })).toMatchObject({ error: { code: -32602 } });
});

test("a cancelled call kills what it started and gets no reply; another call still answers (#729)", async () => {
  const pids: number[] = [];
  const sleepy = {
    ...echo,
    name: "sleepy",
    run: async () => {
      const proc = spawn(["sleep", "30"], { stdout: "ignore" });
      pids.push(proc.pid);
      await proc.exited;
      throw new Error("sleep stopped");
    },
  };
  const client = new Client(() => {});
  const send = (message: object) =>
    handle(message as Message, [echo, sleepy], [], () => {}, client);
  const cancelled = send({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: "sleepy" },
  });
  const other = send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "sleepy" } });
  await Bun.sleep(100);
  // Both started: a pid of 0 would mean this test run itself.
  const [first = 0, second = 0] = pids;
  expect(Math.min(first, second)).toBeGreaterThan(0);
  const asked = performance.now();
  await send({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 1 } });
  expect(await cancelled).toBeUndefined();
  // The program sleeps 30 s, so this proves the kill without being timing-
  // sensitive: a slow taskkill on a busy Windows runner fits well inside it.
  expect(performance.now() - asked).toBeLessThan(10_000);
  const alive = (pid: number) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  // On Windows a cancel doesn't wait for taskkill, so give the process time to go.
  for (let i = 0; i < 100 && alive(first); i++) await Bun.sleep(100);
  expect(alive(first)).toBe(false);
  expect(alive(second)).toBe(true);
  // An id that isn't running is ignored, and a call after it still answers.
  await send({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 9 } });
  expect(
    await send({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "echo", arguments: { text: "hi" } },
    }),
  ).toMatchObject({ result: { content: [{ text: "hi" }] } });
  process.kill(second, "SIGKILL");
  expect(await other).toMatchObject({ result: { isError: true } });
});
