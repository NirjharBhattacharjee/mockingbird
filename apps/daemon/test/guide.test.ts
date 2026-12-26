import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { guide, INSTRUCTIONS, PLUGIN, playbooks } from "../src/guide.ts";
import { handle } from "../src/mcp/server.ts";
import { mcpTools } from "../src/mcp/tools.ts";
import { INSTRUCTIONS as IN_WORKSPACE } from "../src/workspace/instructions.ts";

test("every skill in plugin/ and the reviewer are playbooks", () => {
  expect(playbooks().map((p) => p.topic)).toEqual([
    "brief",
    "captions",
    "cocktail",
    "color-grade",
    "faceless-tutorial",
    "hooks",
    "long-form",
    "look",
    "motion-graphics",
    "music",
    "product-demo",
    "retention-editing",
    "style-match",
    "talking-tutorial",
    "viral-short",
    "reviewer",
  ]);
});

test("a playbook comes with its folder, without its front matter", () => {
  const text = guide("motion-graphics");
  expect(text).toStartWith(`Playbook: motion-graphics. Its folder,`);
  expect(text).toContain(join(PLUGIN, "skills", "motion-graphics"));
  expect(text).toContain("# Motion graphics");
  expect(text).not.toContain("description:");
});

test("a section is only that heading's part of the playbook (#356)", () => {
  const whole = guide("look");
  const part = guide("look", PLUGIN, "find the MOOD");
  expect(part).toStartWith("Playbook: look. Its folder,");
  expect(part).toContain("## Find the mood");
  // It stops at the next heading at its level, and takes its subheadings with it.
  expect(part).not.toContain("## What models fall into");
  expect(guide("motion-graphics", PLUGIN, "Writing your own")).toContain("### Place highlights");
  expect(part.length).toBeLessThan(whole.length / 4);
  expect(() => guide("look", PLUGIN, "nothing like this")).toThrow(
    'No section "nothing like this" in look. Headings: # Look; ## Find the mood;',
  );
});

test("a heading inside a code block isn't a section", () => {
  const dir = mkdtempSync(join(tmpdir(), "guide-"));
  mkdirSync(join(dir, "skills", "demo"), { recursive: true });
  writeFileSync(
    join(dir, "skills", "demo", "SKILL.md"),
    "---\nname: demo\n---\n# Demo\n## One\n```sh\n# a comment\n```\nstill one\n## Two\nlast\n",
  );
  expect(guide("demo", dir, "one")).toEndWith("## One\n```sh\n# a comment\n```\nstill one");
  expect(() => guide("demo", dir, "a comment")).toThrow("Headings: # Demo; ## One; ## Two.");
  rmSync(dir, { recursive: true, force: true });
});

test("a heading ending in # keeps it, and a ``` line inside ~~~ stays fenced", () => {
  const dir = mkdtempSync(join(tmpdir(), "guide-"));
  mkdirSync(join(dir, "skills", "demo"), { recursive: true });
  writeFileSync(
    join(dir, "skills", "demo", "SKILL.md"),
    "---\nname: demo\n---\n# Demo ##\n## Using C#\n~~~\n```\n# not a heading\n~~~\n## Two\n",
  );
  expect(() => guide("demo", dir, "nothing")).toThrow("Headings: # Demo; ## Using C#; ## Two.");
  rmSync(dir, { recursive: true, force: true });
});

test("an unknown topic names the ones there are", () => {
  expect(() => guide("color")).toThrow(
    'No playbook "color". Topics: brief, captions, cocktail, color-grade, faceless-tutorial, hooks,',
  );
});

test("the server tells every client about the playbooks on connect", async () => {
  const reply = (await handle({ jsonrpc: "2.0", id: 1, method: "initialize" }, [])) as {
    result: { instructions: string };
  };
  expect(reply.result.instructions).toBe(INSTRUCTIONS);
});

test("MCP clients can discover and read the product-demo playbook without media engines", async () => {
  const tools = mcpTools(
    async () => {
      throw new Error("a guide must not start media engines");
    },
    () => {},
  );
  const listing = await handle({ jsonrpc: "2.0", id: 2, method: "tools/list" }, tools);
  expect(listing).toMatchObject({
    result: {
      tools: expect.arrayContaining([
        expect.objectContaining({
          name: "guide",
          inputSchema: expect.objectContaining({
            properties: {
              topic: { type: "string", enum: expect.arrayContaining(["product-demo"]) },
              section: expect.objectContaining({ type: "string" }),
            },
          }),
        }),
      ]),
    },
  });
  const reply = await handle(
    {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "guide", arguments: { topic: "product-demo" } },
    },
    tools,
  );
  expect(reply).toMatchObject({
    result: {
      content: [{ type: "text", text: expect.stringContaining("# Product demo") }],
    },
  });
  expect(reply).not.toHaveProperty("result.isError");
  const part = await handle(
    {
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "guide", arguments: { topic: "look", section: "models fall" } },
    },
    tools,
  );
  expect(part).toMatchObject({
    result: {
      content: [{ type: "text", text: expect.stringContaining("## What models fall into") }],
    },
  });
  const whole = await handle(
    {
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "guide", arguments: { topic: "look", section: null } },
    },
    tools,
  );
  expect(whole).toMatchObject({
    result: { content: [{ type: "text", text: expect.stringContaining("# Look") }] },
  });
  expect(whole).not.toHaveProperty("result.isError");
});

test("what every client is told on connect stays short, and gives no order of work (#965)", () => {
  expect(INSTRUCTIONS.split(/\s+/).length).toBeLessThanOrEqual(150);
  expect(INSTRUCTIONS).toContain("If they haven't said what feel they want, ask them.");
  expect(INSTRUCTIONS).toContain("Look at a draft before you call the video done.");
  expect(INSTRUCTIONS).toContain("needs the user's own yes");
  // The pages it names exist.
  const topics = playbooks().map((p) => p.topic);
  const named = [...INSTRUCTIONS.matchAll(/"([a-z-]+)"/g)].map((m) => m[1] as string);
  expect(named.filter((t) => !topics.includes(t))).toEqual([]);
  expect(named.length).toBeGreaterThan(0);
});

test("the look page is short, and sets no cards, bans or number of looks (#966)", () => {
  const text = guide("look");
  expect(text.split(/\s+/).length).toBeLessThan(1200);
  expect(text).not.toMatch(/constraint card|mod 24|### Never|three looks|every user/i);
  // Nor does any page send every edit through a look, or ask for a sound on everything.
  const rule =
    /three\s+vibes|\*\*look\*\*\s+(first|before)|only\s+(once|after)\s+they\s+approve|approval\s+first|sound\s+on\s+(every|each)\s+beat|without\s+a\s+sound/i;
  for (const { topic } of playbooks()) expect(`${topic}: ${guide(topic)}`).not.toMatch(rule);
});

test("every page cuts in a project, the only thing a workspace conversation renders (#1005)", () => {
  // `render`'s own names for what a project holds: clips, captions and their height.
  const own =
    /captionsY|vertical: true|same clips|clips you'll pass|`render`'s `(clips|texts|captions)`/;
  for (const { topic } of playbooks()) expect(`${topic}: ${guide(topic)}`).not.toMatch(own);
  expect(IN_WORKSPACE).toContain("Where a playbook says something else, follow this list.");
});

test("no page says a quiet recording comes out quiet (#1000)", () => {
  for (const { topic } of playbooks()) expect(`${topic}: ${guide(topic)}`).not.toMatch(/#127\b/);
});

test("no page or tool says every graphic is a motion page (#986)", () => {
  const tools = mcpTools(
    async () => ({}),
    () => {},
  );
  const said = [
    ...playbooks().map(({ topic }) => `${topic}: ${guide(topic)}`),
    ...tools.map((t) => `${t.name}: ${t.description}`),
  ];
  const rule = /\b(every|each|all|any)\s+(the\s+)?graphics?\s+(is|are|must|has\s+to|goes)\b/i;
  for (const text of said) expect(text).not.toMatch(rule);
  const insert = tools.find((t) => t.name === "edit")?.description;
  expect(insert).toContain("a picture, a video or an .html page");
});
