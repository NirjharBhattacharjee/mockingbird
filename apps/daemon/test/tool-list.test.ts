import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CAPTION_PRESETS, captionStyle } from "@mockingbird/captions";
import { apply, type Project } from "@mockingbird/timeline";
import { INSTRUCTIONS, PLUGIN } from "../src/guide.ts";
import { mcpTools } from "../src/mcp/tools.ts";
import type { Tool } from "../src/mcp/types.ts";

/** The tools as a client lists them, in the workspace conversation `thread` or outside one. */
function listed(thread?: string): Tool[] {
  const before = process.env.MOCKINGBIRD_THREAD;
  if (thread === undefined) delete process.env.MOCKINGBIRD_THREAD;
  else process.env.MOCKINGBIRD_THREAD = thread;
  try {
    return mcpTools(
      async () => ({}),
      () => {},
    );
  } finally {
    if (before === undefined) delete process.env.MOCKINGBIRD_THREAD;
    else process.env.MOCKINGBIRD_THREAD = before;
  }
}
const named = (tools: Tool[], name: string) => tools.find((t) => t.name === name) as Tool;
const options = (tool: Tool) =>
  Object.keys((tool.inputSchema as { properties: object }).properties).sort();

/** The names a refusal lists after `lead`, so these tests ask for whatever the code takes. */
function names(refused: () => unknown, lead: string): string[] {
  try {
    refused();
  } catch (e) {
    const list = (e as Error).message.split(lead)[1];
    if (list) return (list.split(";")[0] as string).split(", ");
  }
  throw new Error(`nothing was refused with "${lead}"`);
}
const blank: Project = { version: 1, clips: [], texts: [], inserts: [], audio: [] };
const said = (text: string, name: string) => new RegExp(`\\b${name}\\b`).test(text);

// Claude Code keeps the first 4,096 characters of a description when it loads
// the tools at once, and drops the rest without a word (#973).
test("no tool's description, nor the connect instructions, is long enough to be cut", () => {
  const texts = [undefined, "/thread"].flatMap((thread) =>
    listed(thread).map((t) => [t.name, t.description] as const),
  );
  const long = [...texts, ["instructions", INSTRUCTIONS] as const]
    .filter(([, text]) => text.length > 4096)
    .map(([name, text]) => `${name}: ${text.length}`);
  expect(long).toEqual([]);
});

test("edit names every op in its first 500 characters, and every field of the project", () => {
  const { description } = named(listed(), "edit");
  const ops = names(() => apply(blank, [{ op: "nope" }]), "op must be one of ");
  expect(ops).toContain("relink");
  expect(ops.filter((op) => !said(description.slice(0, 500), op))).toEqual([]);
  const fields = names(() => apply(blank, [{ op: "set", nope: 1 }]), "it takes ");
  expect(fields).toContain("level");
  expect(fields.filter((f) => !said(description, f))).toEqual([]);
});

test("in a conversation, render lists the five options it takes there", () => {
  const five = ["captions", "draft", "out", "project", "soundOnly"];
  expect(options(named(listed("/thread"), "render"))).toEqual(five);
  expect(options(named(listed(), "render"))).toEqual(expect.arrayContaining(["clips", "path"]));
});

test("an agent in a conversation finds every caption style field, and what each does", () => {
  const { description } = named(listed("/thread"), "edit");
  const fields = names(() => captionStyle({ nope: 1 }), "there's ");
  expect(fields).toContain("maxChars");
  const all = [...fields, ...Object.keys(CAPTION_PRESETS)];
  expect(all.filter((name) => !said(description, name))).toEqual([]);
  const page = readFileSync(join(PLUGIN, "skills", "captions", "SKILL.md"), "utf8");
  expect(all.filter((name) => !page.includes(`\`${name}\``))).toEqual([]);
});
