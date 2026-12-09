import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
});
