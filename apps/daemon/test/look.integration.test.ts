import { describe, expect, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mcpTools } from "../src/mcp/tools.ts";

/** The `look` tool in the pinned headless Chrome: what it says when a look is missing a piece (#420). */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("look (integration)", () => {
  test("a look without a piece the board draws is told which, by name", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mb-look-"));
    try {
      const file = join(dir, "warm.ts");
      // A style with its store left out, as an agent's own look did in #420.
      writeFileSync(
        file,
        `import { style } from "STYLES";
export default {
  id: "warm", name: "Warm", category: "Test",
  make(ctx, t, m) {
    const { store, ...rest } = style("art-deco", ctx, t, m);
    return rest;
  },
};
`,
      );
      const look = mcpTools(
        async () => ({}),
        () => {},
      ).find((t) => t.name === "look");
      await expect(look?.run({ file, board: { title: "Hi" }, duration: 1 })).rejects.toThrow(
        "The look's make() returns no store. A look returns all ten pieces the board draws",
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  test("a look with a pinned font is drawn in the throwaway home (#1038)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mb-look-"));
    try {
      const file = join(dir, "deco.ts");
      writeFileSync(
        file,
        `import { style } from "STYLES";
export default {
  id: "deco", name: "Deco", category: "Test",
  make: (ctx, t, m) => style("art-deco", ctx, t, m),
};
`,
      );
      const look = mcpTools(
        async () => ({}),
        () => {},
      ).find((t) => t.name === "look");
      const drawn = await look?.run({
        file,
        board: { title: "Hi" },
        duration: 1,
        size: "640x360",
      });
      expect(JSON.stringify(drawn)).toContain("deco");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  test("a page that imports the look as the reply says draws from a copy, the first folder gone (#866)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mb-look-"));
    try {
      const one = join(dir, "t-one");
      const two = join(dir, "t-two");
      mkdirSync(one);
      // A name a URL would cut at its "#", so the import has to be escaped.
      const file = join(one, "warm #1.ts");
      writeFileSync(
        file,
        // Plain pieces: only the import is under test.
        `const pieces = "surface title label node box link store stat mark finish".split(" ");
export default {
  id: "warm", name: "Warm", category: "Test",
  make: (ctx) => ({
    ...Object.fromEntries(pieces.map((p) => [p, () => {}])),
    surface() { ctx.fillStyle = "#c40"; ctx.fillRect(0, 0, 640, 360); },
  }),
};
`,
      );
      const tools = mcpTools(
        async () => ({}),
        () => {},
      );
      const run = (name: string, args: Record<string, unknown>) =>
        tools.find((t) => t.name === name)?.run(args);
      const said = JSON.stringify(
        await run("look", { file, board: { title: "Hi" }, duration: 1, size: "640x360" }),
      ).replaceAll('\\"', '"');
      const line = /`(import look from "[^"]+")`/.exec(said)?.[1];
      expect(line).toBe('import look from "./warm%20%231.look.js"');
      writeFileSync(
        join(one, "title.html"),
        `<!doctype html><script type="module">
import { page } from "KIT";
${line};
page((ctx, t, m) => look.make(ctx, t, m).surface());
</script>`,
      );
      cpSync(one, two, { recursive: true });
      rmSync(one, { recursive: true });
      const drawn = await run("motion", {
        script: join(two, "title.html"),
        size: "640x360",
        duration: 0.2,
      });
      expect(JSON.stringify(drawn)).toContain("640x360");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
