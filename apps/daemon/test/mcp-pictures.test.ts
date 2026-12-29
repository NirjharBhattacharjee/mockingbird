import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PICTURES } from "../src/mcp/call.ts";
import { handle } from "../src/mcp/server.ts";
import type { Tool } from "../src/mcp/types.ts";

/** What a reply holds when its tool shows files of `sizes` bytes, each with its number as a label, and what `show` said of each. */
async function shown(...sizes: number[]) {
  const dir = mkdtempSync(join(tmpdir(), "mb-pictures-"));
  const said: (boolean | undefined)[] = [];
  const tool: Tool = {
    name: "show",
    description: "",
    inputSchema: {},
    run: async (_, call) => {
      for (const [i, size] of sizes.entries()) {
        const file = join(dir, `${i}.jpg`);
        writeFileSync(file, new Uint8Array(size).fill(i + 1));
        said.push(call?.show?.(file, `picture ${i + 1}`));
      }
      return "text";
    },
  };
  try {
    const ask = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "show" } } as const;
    type Block = { type: string; text?: string; data?: string };
    const reply = (await handle(ask, [tool])) as { result: { content: Block[] } };
    const [text, ...rest] = reply.result.content;
    expect(text).toEqual({ type: "text", text: "text" });
    const pictures = rest.filter((b) => b.type === "image");
    return {
      said,
      order: rest.map((b) => b.text ?? b.type),
      bytes: pictures.map((p) => Buffer.from(p.data ?? "", "base64")),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a reply holds only as many pictures as clients take, and `show` says which were left out", async () => {
  const part = Math.round(PICTURES * 0.6);
  const { said, order, bytes } = await shown(part, part, 1000);
  expect(said).toEqual([true, false, true]);
  // Each under its own words, and none for the one that isn't there.
  expect(order).toEqual(["picture 1", "image", "picture 3", "image"]);
  expect(bytes.map((b) => [b[0], b.length])).toEqual([
    [1, part],
    [3, 1000],
  ]);
});

test("the first picture goes in whatever its size", async () => {
  const { said, bytes } = await shown(PICTURES + 1, 1);
  expect(said).toEqual([true, false]);
  expect(bytes.map((b) => b.length)).toEqual([PICTURES + 1]);
});
